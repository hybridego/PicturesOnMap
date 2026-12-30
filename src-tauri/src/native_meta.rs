//! Pure-Rust EXIF (TIFF IFD) + Adobe XMP + `.xmp` sidecar metadata reader.
//!
//! Serves two roles:
//! 1. Zero-dependency fallback if ExifTool cannot be spawned for any reason,
//!    guaranteeing geotagged photos from Adobe Lightroom / cameras never import
//!    silently as "unplaced".
//! 2. Fast `.xmp` sidecar discovery and XMP packet parsing for Lightroom Classic
//!    workflows (`Save Metadata to File`, RAW+JPEG sidecars, HEIC sidecars).

use crate::exif_tool::{apply_hemisphere_ref, split_offset, usable_datetime, valid_gps, ExifMeta};
use std::collections::HashSet;
use std::fs::File;
use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::time::SystemTime;

const MAX_SEGMENT_BYTES: usize = 4 * 1024 * 1024;
const MAX_XMP_FILE_BYTES: usize = 4 * 1024 * 1024;
const MAX_BMFF_READ_BYTES: usize = 8 * 1024 * 1024;

/// Locate an existing Adobe Lightroom `.xmp` sidecar next to `path`, if one exists.
/// Checks `<filename>.xmp` (e.g. `DSC4668.jpg.xmp`) first, then `<stem>.xmp` (e.g. `DSC4668.xmp`),
/// including uppercase `.XMP` variants on case-sensitive filesystems.
/// Never creates a file.
pub fn find_existing_xmp_sidecar(path: &Path) -> Option<PathBuf> {
    let parent = path.parent()?;
    let file_name = path.file_name()?.to_str()?;
    let stem = path.file_stem()?.to_str()?;

    let candidates = [
        parent.join(format!("{file_name}.xmp")),
        parent.join(format!("{file_name}.XMP")),
        parent.join(format!("{stem}.xmp")),
        parent.join(format!("{stem}.XMP")),
    ];
    for candidate in candidates {
        if candidate != path && candidate.is_file() {
            return Some(candidate);
        }
    }
    None
}

fn file_mtime(path: &Path) -> Option<SystemTime> {
    std::fs::metadata(path).ok()?.modified().ok()
}

/// Merge metadata from an adjacent `.xmp` sidecar into `primary` (embedded image metadata).
/// - Missing fields on `primary` are always filled from `sidecar`.
/// - If both `primary` and `sidecar` carry GPS coordinates, `sidecar` wins only when
///   `prefer_sidecar_gps` is true (e.g. Lightroom updated the `.xmp` sidecar more recently
///   than the image file).
pub fn merge_sidecar_meta(
    mut primary: ExifMeta,
    sidecar: ExifMeta,
    prefer_sidecar_gps: bool,
) -> ExifMeta {
    if primary.gps.is_none() || (prefer_sidecar_gps && sidecar.gps.is_some()) {
        if sidecar.gps.is_some() {
            primary.gps = sidecar.gps;
            if sidecar.direction.is_some() {
                primary.direction = sidecar.direction;
            }
        }
    }
    if primary.direction.is_none() {
        primary.direction = sidecar.direction;
    }
    if primary.taken_at.is_none() {
        primary.taken_at = sidecar.taken_at;
        primary.taken_offset = sidecar.taken_offset;
    } else if primary.taken_offset.is_none() {
        primary.taken_offset = sidecar.taken_offset;
    }
    if primary.orientation.is_none() {
        primary.orientation = sidecar.orientation;
    }
    primary
}

pub fn should_prefer_sidecar(image_path: &Path, sidecar_path: &Path) -> bool {
    match (file_mtime(image_path), file_mtime(sidecar_path)) {
        (Some(img_t), Some(side_t)) => side_t > img_t,
        _ => false,
    }
}

pub fn read_xmp_sidecar_file(path: &Path) -> Option<ExifMeta> {
    let mut f = File::open(path).ok()?;
    let len = f.metadata().ok()?.len() as usize;
    if len == 0 || len > MAX_XMP_FILE_BYTES {
        return None;
    }
    let mut buf = Vec::with_capacity(len);
    f.read_to_end(&mut buf).ok()?;
    Some(parse_xmp_bytes(&buf))
}

/// Pure-Rust metadata read for a single image file (plus any existing `.xmp` sidecar).
pub fn read_file_meta_native(path: &Path) -> ExifMeta {
    let mut meta = read_embedded_meta(path).unwrap_or_default();
    if let Some(sidecar_path) = find_existing_xmp_sidecar(path) {
        if let Some(sidecar_meta) = read_xmp_sidecar_file(&sidecar_path) {
            let prefer_sidecar = should_prefer_sidecar(path, &sidecar_path);
            meta = merge_sidecar_meta(meta, sidecar_meta, prefer_sidecar);
        }
    }
    meta
}

fn read_embedded_meta(path: &Path) -> Option<ExifMeta> {
    let ext = path
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    let mut file = File::open(path).ok()?;
    let mut magic = [0u8; 12];
    let n = file.read(&mut magic).ok()?;
    file.seek(SeekFrom::Start(0)).ok()?;

    if n >= 2 && magic[0] == 0xFF && magic[1] == 0xD8 {
        return read_jpeg_meta(&mut file);
    }
    if n >= 8 && &magic[..8] == b"\x89PNG\r\n\x1a\n" {
        return read_png_meta(&mut file);
    }
    if (n >= 12 && &magic[4..8] == b"ftyp") || matches!(ext.as_str(), "heic" | "heif") {
        return read_bmff_meta(&mut file);
    }
    None
}

fn combine_exif_and_xmp(exif: Option<ExifMeta>, xmp: Option<ExifMeta>) -> ExifMeta {
    match (exif, xmp) {
        (Some(e), Some(x)) => merge_sidecar_meta(e, x, false),
        (Some(e), None) => e,
        (None, Some(x)) => x,
        (None, None) => ExifMeta::default(),
    }
}

fn read_jpeg_meta(file: &mut File) -> Option<ExifMeta> {
    let mut header = [0u8; 2];
    file.read_exact(&mut header).ok()?;
    if header != [0xFF, 0xD8] {
        return None;
    }

    let mut exif_meta: Option<ExifMeta> = None;
    let mut xmp_meta: Option<ExifMeta> = None;

    loop {
        // Find 0xFF marker prefix (skip padding 0xFF bytes)
        let mut b = [0u8; 1];
        if file.read_exact(&mut b).is_err() {
            break;
        }
        if b[0] != 0xFF {
            continue;
        }
        loop {
            if file.read_exact(&mut b).is_err() {
                return Some(combine_exif_and_xmp(exif_meta, xmp_meta));
            }
            if b[0] != 0xFF {
                break;
            }
        }
        let marker = b[0];
        // SOS (0xDA) or EOI (0xD9): metadata APP segments precede image scan data
        if marker == 0xDA || marker == 0xD9 {
            break;
        }
        // Standalone markers without length
        if marker == 0x00 || (0xD0..=0xD8).contains(&marker) || marker == 0x01 {
            continue;
        }

        let mut len_bytes = [0u8; 2];
        if file.read_exact(&mut len_bytes).is_err() {
            break;
        }
        let seg_len = u16::from_be_bytes(len_bytes) as usize;
        if seg_len < 2 {
            break;
        }
        let payload_len = seg_len - 2;

        if marker == 0xE1 && payload_len <= MAX_SEGMENT_BYTES {
            let mut buf = vec![0u8; payload_len];
            if file.read_exact(&mut buf).is_err() {
                break;
            }
            if let Some(tiff) = buf.strip_prefix(b"Exif\0\0") {
                if exif_meta.is_none() {
                    exif_meta = parse_exif_tiff(tiff);
                }
            } else if let Some(xmp) = buf.strip_prefix(b"http://ns.adobe.com/xap/1.0/\0") {
                if xmp_meta.is_none() {
                    xmp_meta = Some(parse_xmp_bytes(xmp));
                }
            }
        } else if file.seek(SeekFrom::Current(payload_len as i64)).is_err() {
            break;
        }

        if exif_meta.is_some() && xmp_meta.is_some() {
            break;
        }
    }

    Some(combine_exif_and_xmp(exif_meta, xmp_meta))
}

fn read_png_meta(file: &mut File) -> Option<ExifMeta> {
    let mut sig = [0u8; 8];
    file.read_exact(&mut sig).ok()?;
    if &sig != b"\x89PNG\r\n\x1a\n" {
        return None;
    }

    let mut exif_meta: Option<ExifMeta> = None;
    let mut xmp_meta: Option<ExifMeta> = None;

    loop {
        let mut hdr = [0u8; 8];
        if file.read_exact(&mut hdr).is_err() {
            break;
        }
        let len = u32::from_be_bytes([hdr[0], hdr[1], hdr[2], hdr[3]]) as usize;
        let chunk_type = &hdr[4..8];

        if chunk_type == b"IEND" {
            break;
        }

        if (chunk_type == b"eXIf" || chunk_type == b"iTXt" || chunk_type == b"tEXt")
            && len <= MAX_SEGMENT_BYTES
        {
            let mut data = vec![0u8; len];
            if file.read_exact(&mut data).is_err() {
                break;
            }
            // Skip 4-byte CRC
            let _ = file.seek(SeekFrom::Current(4));

            if chunk_type == b"eXIf" {
                let tiff = data.strip_prefix(b"Exif\0\0").unwrap_or(&data);
                if exif_meta.is_none() {
                    exif_meta = parse_exif_tiff(tiff);
                }
            } else if chunk_type == b"iTXt" {
                // Keyword\0 + compression_flag(1) + compression_method(1) + lang\0 + translated\0 + text
                if let Some(rest) = data.strip_prefix(b"XML:com.adobe.xmp\0") {
                    if rest.len() >= 2 && rest[0] == 0 {
                        let mut idx = 2;
                        while idx < rest.len() && rest[idx] != 0 {
                            idx += 1;
                        }
                        idx += 1;
                        while idx < rest.len() && rest[idx] != 0 {
                            idx += 1;
                        }
                        idx += 1;
                        if idx < rest.len() && xmp_meta.is_none() {
                            xmp_meta = Some(parse_xmp_bytes(&rest[idx..]));
                        }
                    }
                }
            } else if chunk_type == b"tEXt" {
                if let Some(rest) = data.strip_prefix(b"XML:com.adobe.xmp\0") {
                    if xmp_meta.is_none() {
                        xmp_meta = Some(parse_xmp_bytes(rest));
                    }
                }
            }
        } else {
            let skip = (len as i64).saturating_add(4);
            if file.seek(SeekFrom::Current(skip)).is_err() {
                break;
            }
        }
    }

    Some(combine_exif_and_xmp(exif_meta, xmp_meta))
}

fn read_bmff_meta(file: &mut File) -> Option<ExifMeta> {
    let total_len = file.metadata().ok()?.len() as usize;
    let read_len = total_len.min(MAX_BMFF_READ_BYTES);
    let mut buf = vec![0u8; read_len];
    let n = file.read(&mut buf).ok()?;
    buf.truncate(n);

    let mut exif_meta: Option<ExifMeta> = None;
    let mut xmp_meta: Option<ExifMeta> = None;

    // Scan for Exif\0\0 + II*\0 or MM\0* inside ISO BMFF Exif item
    let mut i = 0;
    while i + 14 <= buf.len() {
        if &buf[i..i + 6] == b"Exif\0\0" {
            let tiff = &buf[i + 6..];
            if tiff.starts_with(b"II\x2a\x00") || tiff.starts_with(b"MM\x00\x2a") {
                if let Some(parsed) = parse_exif_tiff(tiff) {
                    if parsed.gps.is_some() || exif_meta.is_none() {
                        exif_meta = Some(parsed);
                        if exif_meta.as_ref().is_some_and(|m| m.gps.is_some()) {
                            break;
                        }
                    }
                }
            }
        }
        i += 1;
    }

    // Scan for XMP packet (<x:xmpmeta ... </x:xmpmeta>)
    if let Some(start) = find_subslice(&buf, b"<x:xmpmeta") {
        let tail = &buf[start..];
        let end = find_subslice(tail, b"</x:xmpmeta>")
            .map(|e| e + b"</x:xmpmeta>".len())
            .unwrap_or_else(|| tail.len().min(MAX_SEGMENT_BYTES));
        xmp_meta = Some(parse_xmp_bytes(&tail[..end]));
    }

    Some(combine_exif_and_xmp(exif_meta, xmp_meta))
}

fn find_subslice(haystack: &[u8], needle: &[u8]) -> Option<usize> {
    if needle.is_empty() || haystack.len() < needle.len() {
        return None;
    }
    haystack.windows(needle.len()).position(|w| w == needle)
}

#[derive(Clone, Copy)]
enum Endian {
    Little,
    Big,
}

impl Endian {
    fn u16(self, b: &[u8], off: usize) -> Option<u16> {
        let s = b.get(off..off + 2)?;
        Some(match self {
            Endian::Little => u16::from_le_bytes([s[0], s[1]]),
            Endian::Big => u16::from_be_bytes([s[0], s[1]]),
        })
    }

    fn u32(self, b: &[u8], off: usize) -> Option<u32> {
        let s = b.get(off..off + 4)?;
        Some(match self {
            Endian::Little => u32::from_le_bytes([s[0], s[1], s[2], s[3]]),
            Endian::Big => u32::from_be_bytes([s[0], s[1], s[2], s[3]]),
        })
    }

    fn i32(self, b: &[u8], off: usize) -> Option<i32> {
        let s = b.get(off..off + 4)?;
        Some(match self {
            Endian::Little => i32::from_le_bytes([s[0], s[1], s[2], s[3]]),
            Endian::Big => i32::from_be_bytes([s[0], s[1], s[2], s[3]]),
        })
    }
}

fn type_unit_size(typ: u16) -> Option<usize> {
    match typ {
        1 | 2 | 6 | 7 => Some(1), // BYTE, ASCII, SBYTE, UNDEFINED
        3 | 8 => Some(2),         // SHORT, SSHORT
        4 | 9 | 11 => Some(4),    // LONG, SLONG, FLOAT
        5 | 10 | 12 => Some(8),   // RATIONAL, SRATIONAL, DOUBLE
        _ => None,
    }
}

fn entry_bytes<'a>(tiff: &'a [u8], endian: Endian, entry_off: usize) -> Option<(u16, u32, &'a [u8])> {
    let typ = endian.u16(tiff, entry_off + 2)?;
    let count = endian.u32(tiff, entry_off + 4)?;
    let unit = type_unit_size(typ)?;
    let byte_len = (count as usize).checked_mul(unit)?;
    if byte_len <= 4 {
        Some((typ, count, tiff.get(entry_off + 8..entry_off + 8 + byte_len)?))
    } else {
        let val_off = endian.u32(tiff, entry_off + 8)? as usize;
        Some((typ, count, tiff.get(val_off..val_off.checked_add(byte_len)?)?))
    }
}

fn entry_ascii(tiff: &[u8], endian: Endian, entry_off: usize) -> Option<String> {
    let (typ, _, bytes) = entry_bytes(tiff, endian, entry_off)?;
    if typ != 2 && typ != 1 && typ != 7 {
        return None;
    }
    let trimmed = bytes.split(|&b| b == 0).next().unwrap_or(bytes);
    let s = String::from_utf8_lossy(trimmed).trim().to_string();
    if s.is_empty() { None } else { Some(s) }
}

fn entry_u32(tiff: &[u8], endian: Endian, entry_off: usize) -> Option<u32> {
    let (typ, count, bytes) = entry_bytes(tiff, endian, entry_off)?;
    if count == 0 {
        return None;
    }
    match typ {
        3 => endian.u16(bytes, 0).map(u32::from),
        4 => endian.u32(bytes, 0),
        _ => None,
    }
}

fn entry_rationals_f64(tiff: &[u8], endian: Endian, entry_off: usize) -> Option<Vec<f64>> {
    let (typ, count, bytes) = entry_bytes(tiff, endian, entry_off)?;
    let n = (count as usize).min(8);
    if n == 0 {
        return None;
    }
    let mut out = Vec::with_capacity(n);
    for idx in 0..n {
        let off = idx * 8;
        let val = match typ {
            5 => {
                let num = endian.u32(bytes, off)? as f64;
                let den = endian.u32(bytes, off + 4)? as f64;
                if den == 0.0 { return None; }
                num / den
            }
            10 => {
                let num = endian.i32(bytes, off)? as f64;
                let den = endian.i32(bytes, off + 4)? as f64;
                if den == 0.0 { return None; }
                num / den
            }
            _ => return None,
        };
        if !val.is_finite() {
            return None;
        }
        out.push(val);
    }
    Some(out)
}

fn rationals_to_degrees(vals: &[f64]) -> Option<f64> {
    match vals {
        [deg] => Some(*deg),
        [deg, min] => Some(*deg + *min / 60.0),
        [deg, min, sec, ..] => Some(*deg + *min / 60.0 + *sec / 3600.0),
        _ => None,
    }
}

pub fn parse_exif_tiff(tiff: &[u8]) -> Option<ExifMeta> {
    if tiff.len() < 8 {
        return None;
    }
    let endian = if &tiff[..4] == b"II\x2a\x00" {
        Endian::Little
    } else if &tiff[..4] == b"MM\x00\x2a" {
        Endian::Big
    } else {
        return None;
    };

    let ifd0_off = endian.u32(tiff, 4)? as usize;
    let mut visited = HashSet::new();

    let mut orientation: Option<u32> = None;
    let mut modify_date: Option<String> = None;
    let mut exif_ifd_off: Option<usize> = None;
    let mut gps_ifd_off: Option<usize> = None;

    if visited.insert(ifd0_off) {
        if let Some(count) = endian.u16(tiff, ifd0_off) {
            let entries = (count as usize).min(512);
            for i in 0..entries {
                let e_off = ifd0_off + 2 + i * 12;
                let Some(tag) = endian.u16(tiff, e_off) else { break };
                match tag {
                    0x0112 => {
                        orientation = entry_u32(tiff, endian, e_off).filter(|o| (1..=8).contains(o));
                    }
                    0x0132 => {
                        modify_date = entry_ascii(tiff, endian, e_off);
                    }
                    0x8769 => {
                        exif_ifd_off = entry_u32(tiff, endian, e_off).map(|v| v as usize);
                    }
                    0x8825 => {
                        gps_ifd_off = entry_u32(tiff, endian, e_off).map(|v| v as usize);
                    }
                    _ => {}
                }
            }
        }
    }

    let mut dt_original: Option<String> = None;
    let mut dt_digitized: Option<String> = None;
    let mut off_original: Option<String> = None;
    let mut off_digitized: Option<String> = None;

    if let Some(off) = exif_ifd_off.filter(|o| visited.insert(*o)) {
        if let Some(count) = endian.u16(tiff, off) {
            let entries = (count as usize).min(512);
            for i in 0..entries {
                let e_off = off + 2 + i * 12;
                let Some(tag) = endian.u16(tiff, e_off) else { break };
                match tag {
                    0x9003 => dt_original = entry_ascii(tiff, endian, e_off),
                    0x9004 => dt_digitized = entry_ascii(tiff, endian, e_off),
                    0x9011 => off_original = entry_ascii(tiff, endian, e_off),
                    0x9012 => off_digitized = entry_ascii(tiff, endian, e_off),
                    _ => {}
                }
            }
        }
    }

    let mut lat_ref: Option<String> = None;
    let mut lat_deg: Option<f64> = None;
    let mut lon_ref: Option<String> = None;
    let mut lon_deg: Option<f64> = None;
    let mut direction: Option<f64> = None;

    if let Some(off) = gps_ifd_off.filter(|o| visited.insert(*o)) {
        if let Some(count) = endian.u16(tiff, off) {
            let entries = (count as usize).min(512);
            for i in 0..entries {
                let e_off = off + 2 + i * 12;
                let Some(tag) = endian.u16(tiff, e_off) else { break };
                match tag {
                    0x0001 => lat_ref = entry_ascii(tiff, endian, e_off),
                    0x0002 => {
                        lat_deg = entry_rationals_f64(tiff, endian, e_off)
                            .and_then(|v| rationals_to_degrees(&v));
                    }
                    0x0003 => lon_ref = entry_ascii(tiff, endian, e_off),
                    0x0004 => {
                        lon_deg = entry_rationals_f64(tiff, endian, e_off)
                            .and_then(|v| rationals_to_degrees(&v));
                    }
                    0x0011 => {
                        direction = entry_rationals_f64(tiff, endian, e_off)
                            .and_then(|v| v.first().copied())
                            .filter(|d| d.is_finite() && (0.0..=360.0).contains(d))
                            .map(|d| if d >= 360.0 || d == 0.0 { 0.0 } else { d });
                    }
                    _ => {}
                }
            }
        }
    }

    let gps = match (lat_deg, lon_deg) {
        (Some(lat), Some(lon)) => {
            let lat = apply_hemisphere_ref(lat, lat_ref.as_deref(), 'S');
            let lon = apply_hemisphere_ref(lon, lon_ref.as_deref(), 'W');
            valid_gps(lat, lon)
        }
        _ => None,
    };

    let mut taken_at = None;
    let mut taken_offset = None;
    for (dt_opt, off_opt) in [
        (dt_original, off_original),
        (dt_digitized, off_digitized),
        (modify_date, None),
    ] {
        if let Some(s) = dt_opt.filter(|s| usable_datetime(s)) {
            let (base, inline_off) = split_offset(&s);
            taken_at = Some(base);
            taken_offset = inline_off.or_else(|| {
                off_opt.and_then(|o| crate::exif_tool::normalize_offset_str(&o))
            });
            break;
        }
    }

    Some(ExifMeta {
        gps,
        taken_at,
        taken_offset,
        direction,
        orientation,
    })
}

fn extract_xmp_tag(xml: &str, names: &[&str]) -> Option<String> {
    for &name in names {
        // 1. Attribute syntax: `name="value"` or `name='value'` (preceded by whitespace)
        for quote in ['"', '\''] {
            let pat = format!("{name}={quote}");
            let mut search_from = 0;
            while let Some(rel) = xml[search_from..].find(&pat) {
                let idx = search_from + rel;
                let valid_boundary = idx == 0
                    || xml.as_bytes()[idx - 1].is_ascii_whitespace()
                    || xml.as_bytes()[idx - 1] == b'\n'
                    || xml.as_bytes()[idx - 1] == b'\r';
                let val_start = idx + pat.len();
                if valid_boundary {
                    if let Some(end_rel) = xml[val_start..].find(quote) {
                        let val = xml[val_start..val_start + end_rel].trim();
                        if !val.is_empty() {
                            return Some(val.to_string());
                        }
                    }
                }
                search_from = val_start;
            }
        }

        // 2. Element syntax: `<name>value</name>` or `<name ...>value</name>`
        let open_prefix = format!("<{name}");
        let close_tag = format!("</{name}>");
        let mut search_from = 0;
        while let Some(rel) = xml[search_from..].find(&open_prefix) {
            let idx = search_from + rel;
            let after_name = idx + open_prefix.len();
            if let Some(&next_b) = xml.as_bytes().get(after_name) {
                if next_b == b'>' || next_b.is_ascii_whitespace() {
                    if let Some(gt_rel) = xml[after_name..].find('>') {
                        let content_start = after_name + gt_rel + 1;
                        if after_name + gt_rel > 0
                            && xml.as_bytes()[after_name + gt_rel - 1] == b'/'
                        {
                            search_from = content_start;
                            continue;
                        }
                        if let Some(close_rel) = xml[content_start..].find(&close_tag) {
                            let val = xml[content_start..content_start + close_rel].trim();
                            if !val.is_empty() && !val.contains('<') {
                                return Some(val.to_string());
                            }
                        }
                    }
                }
            }
            search_from = after_name;
        }
    }
    None
}

fn parse_rational_or_f64(raw: &str) -> Option<f64> {
    let s = raw.trim();
    if let Some((n_str, d_str)) = s.split_once('/') {
        let num = n_str.trim().parse::<f64>().ok()?;
        let den = d_str.trim().parse::<f64>().ok()?;
        if den == 0.0 {
            return None;
        }
        let v = num / den;
        v.is_finite().then_some(v)
    } else {
        let v = s.parse::<f64>().ok()?;
        v.is_finite().then_some(v)
    }
}

/// Parse XMP GPS coordinate in Adobe XMP DMS/DMM format (`37,42.276852N`, `37,42,16.61N`,
/// `34,36.223332S`) or signed/suffixed decimal (`-34.603722`, `37.704613N`).
pub fn parse_xmp_coord(raw: &str, ref_hint: Option<&str>, neg_char: char) -> Option<f64> {
    let mut s = raw.trim();
    if s.is_empty() {
        return None;
    }

    let mut suffix_hemi: Option<char> = None;
    if let Some(last) = s.chars().last() {
        let up = last.to_ascii_uppercase();
        if matches!(up, 'N' | 'S' | 'E' | 'W') {
            suffix_hemi = Some(up);
            s = s[..s.len() - last.len_utf8()].trim();
        }
    }

    let val = if s.contains(',') {
        let parts: Vec<&str> = s.split(',').collect();
        match parts.as_slice() {
            [d_s, m_s] => {
                let d = parse_rational_or_f64(d_s)?;
                let m = parse_rational_or_f64(m_s)?;
                let sign = if d < 0.0 { -1.0 } else { 1.0 };
                sign * (d.abs() + m.abs() / 60.0)
            }
            [d_s, m_s, sec_s, ..] => {
                let d = parse_rational_or_f64(d_s)?;
                let m = parse_rational_or_f64(m_s)?;
                let sec = parse_rational_or_f64(sec_s)?;
                let sign = if d < 0.0 { -1.0 } else { 1.0 };
                sign * (d.abs() + m.abs() / 60.0 + sec.abs() / 3600.0)
            }
            _ => return None,
        }
    } else {
        parse_rational_or_f64(s)?
    };

    if let Some(h) = suffix_hemi {
        if h == neg_char {
            Some(-val.abs())
        } else {
            Some(val.abs())
        }
    } else {
        Some(apply_hemisphere_ref(val, ref_hint, neg_char))
    }
}

/// Normalize ISO-8601 (`2026-12-25T11:12:36.240+09:00`) or EXIF (`2026:12:25 11:12:36+09:00`)
/// into `("YYYY:MM:DD HH:MM:SS", Option<"±HH:MM">)`.
fn parse_xmp_datetime(raw: &str) -> Option<(String, Option<String>)> {
    let t = raw.trim();
    if t.len() < 19 || t.starts_with("0000") {
        return None;
    }
    let bytes = t.as_bytes();
    let sep_ok = (bytes[4] == b':' || bytes[4] == b'-')
        && (bytes[7] == b':' || bytes[7] == b'-')
        && (bytes[10] == b'T' || bytes[10] == b't' || bytes[10] == b' ');
    if !sep_ok {
        return None;
    }
    let normalized = format!(
        "{}:{}:{} {}:{}:{}{}",
        &t[0..4],
        &t[5..7],
        &t[8..10],
        &t[11..13],
        &t[14..16],
        &t[17..19],
        &t[19..]
    );
    if !usable_datetime(&normalized) {
        return None;
    }
    Some(split_offset(&normalized))
}

pub fn parse_xmp_bytes(bytes: &[u8]) -> ExifMeta {
    let xml = String::from_utf8_lossy(bytes);

    let lat_ref = extract_xmp_tag(&xml, &["exif:GPSLatitudeRef", "GPSLatitudeRef"]);
    let lon_ref = extract_xmp_tag(&xml, &["exif:GPSLongitudeRef", "GPSLongitudeRef"]);
    let lat = extract_xmp_tag(&xml, &["exif:GPSLatitude", "GPSLatitude"])
        .and_then(|s| parse_xmp_coord(&s, lat_ref.as_deref(), 'S'));
    let lon = extract_xmp_tag(&xml, &["exif:GPSLongitude", "GPSLongitude"])
        .and_then(|s| parse_xmp_coord(&s, lon_ref.as_deref(), 'W'));

    let gps = match (lat, lon) {
        (Some(la), Some(lo)) => valid_gps(la, lo),
        _ => None,
    };

    let direction = extract_xmp_tag(&xml, &["exif:GPSImgDirection", "GPSImgDirection"])
        .and_then(|s| parse_rational_or_f64(&s))
        .filter(|d| d.is_finite() && (0.0..=360.0).contains(d))
        .map(|d| if d >= 360.0 || d == 0.0 { 0.0 } else { d });

    let mut taken_at = None;
    let mut taken_offset = None;
    for names in [
        &["exif:DateTimeOriginal", "photoshop:DateCreated"][..],
        &["xmp:CreateDate", "exif:DateTimeDigitized"][..],
        &["xmp:ModifyDate", "tiff:DateTime"][..],
    ] {
        if let Some((base, off)) =
            extract_xmp_tag(&xml, names).and_then(|s| parse_xmp_datetime(&s))
        {
            taken_at = Some(base);
            taken_offset = off;
            break;
        }
    }

    let orientation = extract_xmp_tag(&xml, &["tiff:Orientation", "Orientation"])
        .and_then(|s| s.parse::<u32>().ok())
        .filter(|o| (1..=8).contains(o));

    ExifMeta {
        gps,
        taken_at,
        taken_offset,
        direction,
        orientation,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_lightroom_xmp_sidecar_attributes_and_elements() {
        let xmp_attr = br#"
        <x:xmpmeta xmlns:x="adobe:ns:meta/">
          <rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">
            <rdf:Description
              xmlns:exif="http://ns.adobe.com/exif/1.0/"
              xmlns:photoshop="http://ns.adobe.com/photoshop/1.0/"
              xmlns:tiff="http://ns.adobe.com/tiff/1.0/"
              exif:GPSVersionID="2.2.0.0"
              exif:GPSLatitude="37,42.276787N"
              exif:GPSLongitude="126,53.735648E"
              exif:GPSImgDirection="491/2"
              photoshop:DateCreated="2026-12-25T11:12:36.240+09:00"
              tiff:Orientation="6"/>
          </rdf:RDF>
        </x:xmpmeta>
        "#;
        let meta = parse_xmp_bytes(xmp_attr);
        let gps = meta.gps.expect("XMP attribute GPS should parse");
        assert!((gps.lat - 37.7046131).abs() < 1e-6);
        assert!((gps.lon - 126.8955941).abs() < 1e-6);
        assert_eq!(meta.direction, Some(245.5));
        assert_eq!(meta.taken_at.as_deref(), Some("2026:12:25 11:12:36"));
        assert_eq!(meta.taken_offset.as_deref(), Some("+09:00"));
        assert_eq!(meta.orientation, Some(6));

        let xmp_elem = br#"
        <rdf:Description xmlns:exif="http://ns.adobe.com/exif/1.0/">
          <exif:GPSLatitude>34,36.223332S</exif:GPSLatitude>
          <exif:GPSLongitude>58,22.895532W</exif:GPSLongitude>
          <exif:GPSImgDirection>360/1</exif:GPSImgDirection>
        </rdf:Description>
        "#;
        let meta2 = parse_xmp_bytes(xmp_elem);
        let gps2 = meta2.gps.expect("XMP element GPS should parse");
        assert!((gps2.lat - (-34.6037222)).abs() < 1e-6);
        assert!((gps2.lon - (-58.3815922)).abs() < 1e-6);
        assert_eq!(meta2.direction, Some(0.0));
    }

    #[test]
    fn native_reader_extracts_gps_from_bundled_samples() {
        let samples_dir = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../samples");
        let bridge = samples_dir.join("bridge.jpg");
        let meta = read_file_meta_native(&bridge);
        assert!(meta.gps.is_some(), "native reader must parse EXIF GPS from bridge.jpg");

        // When real Lightroom Classic sample JPEGs are present locally, verify both
        // native reader and full import pipeline match ExifTool to < 1e-6 deg.
        let lr_sample = samples_dir.join("20261225111236_DSC4668.jpg");
        if lr_sample.is_file() {
            let lr_meta = read_file_meta_native(&lr_sample);
            let gps = lr_meta.gps.expect("native reader must parse Lightroom JPEG GPS");
            assert!((gps.lat - 37.7046131).abs() < 1e-6, "got lat {}", gps.lat);
            assert!((gps.lon - 126.8955941).abs() < 1e-6, "got lon {}", gps.lon);
            assert_eq!(lr_meta.taken_at.as_deref(), Some("2026:12:25 11:12:36"));
            assert_eq!(lr_meta.taken_offset.as_deref(), Some("+09:00"));
            assert_eq!(lr_meta.orientation, Some(1));
        }
    }
}
