//! ExifTool wrapper — batched reads/writes (one process per chunk, not per file),
//! with bundled pure-Perl / standalone Windows ExifTool discovery, Adobe Lightroom
//! EXIF + XMP + `.xmp` sidecar synchronization, and pure-Rust native fallback.

use crate::native_meta;
use rayon::prelude::*;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::HashMap;
use std::io::{BufRead, BufReader, Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::{Mutex, OnceLock};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GpsPoint {
    pub lat: f64,
    pub lon: f64,
}

#[derive(Debug, Clone, Default)]
pub struct ExifMeta {
    pub gps: Option<GpsPoint>,
    /// Local wall-clock capture time "YYYY:MM:DD HH:MM:SS" (DateTimeOriginal → CreateDate → FileModifyDate).
    pub taken_at: Option<String>,
    /// Explicit UTC offset for `taken_at` when the file records one (e.g. "+09:00").
    pub taken_offset: Option<String>,
    pub direction: Option<f64>,
    /// EXIF Orientation 1–8 (used to rotate thumbnails).
    pub orientation: Option<u32>,
}

#[derive(Debug, Clone)]
enum ExifToolInvoker {
    /// Direct binary (`exiftool.exe` on Windows or system `exiftool`).
    Direct(PathBuf),
    /// Bundled pure-Perl `Image::ExifTool` invoked via system `perl -I <lib_dir> <script>`.
    Perl {
        perl_bin: PathBuf,
        lib_dir: PathBuf,
        script_path: PathBuf,
    },
}

impl ExifToolInvoker {
    fn command(&self) -> Command {
        #[allow(unused_mut)]
        let mut cmd = match self {
            ExifToolInvoker::Direct(bin) => Command::new(bin),
            ExifToolInvoker::Perl {
                perl_bin,
                lib_dir,
                script_path,
            } => {
                let mut c = Command::new(perl_bin);
                // Isolate the bundled pure-Perl ExifTool from incompatible user PERL5LIB/PERL5OPT
                // (e.g. Homebrew/Conda XS modules compiled against another Perl ABI).
                c.env_remove("PERL5OPT")
                    .env_remove("PERL5LIB")
                    .env_remove("PERLLIB")
                    .arg("-I")
                    .arg(lib_dir)
                    .arg(script_path);
                c
            }
        };
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            const CREATE_NO_WINDOW: u32 = 0x0800_0000;
            cmd.creation_flags(CREATE_NO_WINDOW);
        }
        cmd
    }

    #[cfg(test)]
    fn display_path(&self) -> &Path {
        match self {
            ExifToolInvoker::Direct(bin) => bin.as_path(),
            ExifToolInvoker::Perl { script_path, .. } => script_path.as_path(),
        }
    }
}

#[derive(Debug, Clone)]
struct ExifToolRuntime {
    invoker: ExifToolInvoker,
    version: String,
}

static REGISTERED_RESOURCE_DIR: OnceLock<PathBuf> = OnceLock::new();
static CACHED_RUNTIME: OnceLock<ExifToolRuntime> = OnceLock::new();
static PROBE_LOCK: Mutex<()> = Mutex::new(());

/// Called from `tauri::Builder::setup` so packaged builds on macOS, Windows, and Linux
/// resolve `bundle.resources` (`exiftool/`) deterministically.
pub fn register_resource_dir(dir: PathBuf) {
    let _ = REGISTERED_RESOURCE_DIR.set(dir);
}

fn perl_candidates() -> Vec<PathBuf> {
    #[cfg(windows)]
    {
        vec![PathBuf::from("perl.exe"), PathBuf::from("perl")]
    }
    #[cfg(not(windows))]
    {
        vec![
            PathBuf::from("/usr/bin/perl"),
            PathBuf::from("perl"),
            PathBuf::from("/opt/homebrew/bin/perl"),
            PathBuf::from("/usr/local/bin/perl"),
        ]
    }
}

fn invokers_for_dir(dir: &Path, out: &mut Vec<ExifToolInvoker>) {
    #[cfg(windows)]
    {
        let exe = dir.join("exiftool.exe");
        if exe.is_file() {
            out.push(ExifToolInvoker::Direct(exe));
        }
    }
    let script = dir.join("exiftool");
    let lib_dir = dir.join("lib");
    if script.is_file() && lib_dir.join("Image").join("ExifTool.pm").is_file() {
        for perl_bin in perl_candidates() {
            out.push(ExifToolInvoker::Perl {
                perl_bin,
                lib_dir: lib_dir.clone(),
                script_path: script.clone(),
            });
        }
    }
    if script.is_file() {
        out.push(ExifToolInvoker::Direct(script));
    }
}

fn collect_candidate_invokers() -> Vec<ExifToolInvoker> {
    let mut invokers = Vec::new();

    // 1. Explicit environment override (`EXIFTOOL_PATH`)
    if let Ok(custom) = std::env::var("EXIFTOOL_PATH") {
        let trimmed = custom.trim();
        if !trimmed.is_empty() {
            let custom_path = PathBuf::from(trimmed);
            if custom_path.is_dir() {
                invokers_for_dir(&custom_path, &mut invokers);
            } else {
                if let Some(parent) = custom_path.parent() {
                    let lib_dir = parent.join("lib");
                    if custom_path.is_file() && lib_dir.join("Image").join("ExifTool.pm").is_file()
                    {
                        for perl_bin in perl_candidates() {
                            invokers.push(ExifToolInvoker::Perl {
                                perl_bin,
                                lib_dir: lib_dir.clone(),
                                script_path: custom_path.clone(),
                            });
                        }
                    }
                }
                invokers.push(ExifToolInvoker::Direct(custom_path));
            }
        }
    }

    // 2. Bundled ExifTool inside Tauri app resources (macOS .app, Windows NSIS, Linux .deb/.AppImage)
    let mut resource_dirs = Vec::new();
    if let Some(res) = REGISTERED_RESOURCE_DIR.get() {
        resource_dirs.push(res.join("exiftool"));
    }
    if let Ok(exe) = std::env::current_exe() {
        if let Some(exe_dir) = exe.parent() {
            resource_dirs.push(exe_dir.join("exiftool"));
            resource_dirs.push(exe_dir.join("resources").join("exiftool"));
            if let Some(parent) = exe_dir.parent() {
                // macOS: Contents/MacOS/../Resources/exiftool
                resource_dirs.push(parent.join("Resources").join("exiftool"));
                // Linux .deb / AppImage: usr/bin/../lib/PicturesOnMap/exiftool
                resource_dirs.push(parent.join("lib").join("PicturesOnMap").join("exiftool"));
                resource_dirs.push(parent.join("lib").join("pictures-on-map").join("exiftool"));
            }
        }
    }
    let dev_vendor = PathBuf::from(concat!(env!("CARGO_MANIFEST_DIR"), "/vendor/exiftool"));
    if dev_vendor.is_dir() {
        resource_dirs.push(dev_vendor);
    }
    for dir in resource_dirs {
        invokers_for_dir(&dir, &mut invokers);
    }

    // 3. System ExifTool fallback (PATH + common package-manager paths)
    invokers.push(ExifToolInvoker::Direct(PathBuf::from("exiftool")));
    #[cfg(windows)]
    {
        invokers.push(ExifToolInvoker::Direct(PathBuf::from("exiftool.exe")));
        invokers.push(ExifToolInvoker::Direct(PathBuf::from(
            r"C:\Windows\exiftool.exe",
        )));
    }
    #[cfg(not(windows))]
    for p in [
        "/opt/homebrew/bin/exiftool",
        "/usr/local/bin/exiftool",
        "/opt/local/bin/exiftool",
        "/usr/bin/exiftool",
    ] {
        invokers.push(ExifToolInvoker::Direct(PathBuf::from(p)));
    }

    invokers
}

/// Probe and cache the working ExifTool runtime.
/// Only caches a successful probe so a transient early check never permanently locks in `None`.
fn exiftool_runtime() -> Option<&'static ExifToolRuntime> {
    if let Some(rt) = CACHED_RUNTIME.get() {
        return Some(rt);
    }
    let _guard = PROBE_LOCK.lock().ok()?;
    if let Some(rt) = CACHED_RUNTIME.get() {
        return Some(rt);
    }
    let found = collect_candidate_invokers().into_iter().find_map(|invoker| {
        let out = invoker
            .command()
            .arg("-ver")
            .stdin(Stdio::null())
            .output()
            .ok()?;
        if out.status.success() {
            let ver = String::from_utf8_lossy(&out.stdout).trim().to_string();
            if !ver.is_empty() {
                return Some(ExifToolRuntime { invoker, version: ver });
            }
        }
        None
    })?;
    let _ = CACHED_RUNTIME.set(found);
    CACHED_RUNTIME.get()
}

#[cfg(test)]
pub fn exiftool_bin() -> Option<&'static Path> {
    exiftool_runtime().map(|rt| rt.invoker.display_path())
}

#[cfg(test)]
fn exiftool_command() -> Option<Command> {
    exiftool_runtime().map(|rt| rt.invoker.command())
}

pub fn exiftool_available() -> bool {
    exiftool_runtime().is_some()
}

pub fn exiftool_version() -> Option<String> {
    exiftool_runtime().map(|rt| rt.version.clone())
}

enum BatchMarker {
    FileEnd(usize),
    SidecarEnd,
}

fn parse_marker(line: &str) -> Option<BatchMarker> {
    let t = line.trim();
    if let Some(rest) = t.strip_prefix("##POM-END-") {
        let num = rest.strip_suffix("##")?;
        return num.parse::<usize>().ok().map(BatchMarker::FileEnd);
    }
    if t.starts_with("##POM-SIDE-") && t.ends_with("##") {
        return Some(BatchMarker::SidecarEnd);
    }
    None
}

/// Run exiftool with an argfile fed through stdin (`-@ -`): no command-line length limits, UTF-8 paths.
/// Streams stdout line-by-line while concurrently writing stdin and draining stderr to avoid pipe deadlocks.
fn run_with_argfile_streaming<F>(args: &[String], mut on_marker: F) -> Result<(String, String), String>
where
    F: FnMut(usize),
{
    let rt = exiftool_runtime().ok_or_else(|| {
        "내장 ExifTool 런타임을 실행할 수 없습니다".to_string()
    })?;
    let mut child = rt
        .invoker
        .command()
        .args(["-charset", "filename=utf8", "-@", "-"])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| format!("exiftool 실행 실패: {e}"))?;

    let mut stdin = child
        .stdin
        .take()
        .ok_or_else(|| "exiftool stdin 열기 실패".to_string())?;
    let stdout = child
        .stdout
        .take()
        .ok_or_else(|| "exiftool stdout 열기 실패".to_string())?;
    let mut stderr = child
        .stderr
        .take()
        .ok_or_else(|| "exiftool stderr 열기 실패".to_string())?;

    let mut buf = String::new();
    for a in args {
        // Argfile is line-based; paths with newlines are not supported.
        // ExifTool ignores lines starting with '#' as comments, but strips leading whitespace.
        // Prefixing with a space ensures args starting with '#' are not treated as comments.
        if a.starts_with('#') {
            buf.push(' ');
        }
        buf.push_str(a);
        buf.push('\n');
    }

    let (write_res, err_res, out_res) = std::thread::scope(|s| {
        let writer = s.spawn(move || {
            let res = stdin.write_all(buf.as_bytes());
            drop(stdin);
            res
        });

        let err_reader = s.spawn(move || {
            let mut bytes = Vec::new();
            stderr.read_to_end(&mut bytes).map(|_| bytes)
        });

        let mut out_text = String::new();
        let mut reader = BufReader::new(stdout);
        let mut line = String::new();
        let mut read_err: Option<std::io::Error> = None;
        loop {
            line.clear();
            match reader.read_line(&mut line) {
                Ok(0) => break,
                Ok(_) => {
                    if let Some(BatchMarker::FileEnd(idx)) = parse_marker(&line) {
                        on_marker(idx);
                    }
                    out_text.push_str(&line);
                }
                Err(e) => {
                    read_err = Some(e);
                    break;
                }
            }
        }

        let w = writer.join().unwrap_or_else(|_| {
            Err(std::io::Error::other("exiftool stdin 스레드 패닉"))
        });
        let er = err_reader.join().unwrap_or_else(|_| {
            Err(std::io::Error::other("exiftool stderr 스레드 패닉"))
        });
        (w, er, read_err.map(Err).unwrap_or(Ok(out_text)))
    });

    let _ = child.wait().map_err(|e| format!("exiftool 대기 실패: {e}"))?;
    write_res.map_err(|e| format!("exiftool 인자 전달 실패: {e}"))?;
    let stdout_str = out_res.map_err(|e| format!("exiftool 출력 읽기 실패: {e}"))?;
    let stderr_bytes = err_res.map_err(|e| format!("exiftool 오류 출력 읽기 실패: {e}"))?;
    Ok((
        stdout_str,
        String::from_utf8_lossy(&stderr_bytes).to_string(),
    ))
}

fn run_with_argfile(args: &[String]) -> Result<(String, String), String> {
    run_with_argfile_streaming(args, |_| {})
}

// ExifTool reads one argument per line. Never split or silently rewrite a file name.
fn argfile_path(path: &Path) -> Result<String, String> {
    let name = path
        .to_str()
        .ok_or("파일 이름을 UTF-8로 읽을 수 없습니다")?;
    if name.contains(['\r', '\n']) {
        return Err("줄바꿈이 포함된 파일 이름은 지원하지 않습니다".into());
    }
    if name.starts_with(['-', '#']) || name.starts_with(char::is_whitespace) {
        return Ok(format!("./{name}"));
    }
    Ok(name.to_owned())
}

fn norm_key(p: &str) -> String {
    let mut s = p.replace('\\', "/");
    while let Some(rest) = s.strip_prefix("./") {
        if rest.is_empty() {
            break;
        }
        s = rest.to_string();
    }
    s
}

fn as_f64(v: Option<&Value>) -> Option<f64> {
    match v? {
        Value::Number(n) => n.as_f64(),
        Value::String(s) => s.trim().parse::<f64>().ok(),
        _ => None,
    }
}

fn as_text(v: Option<&Value>) -> Option<String> {
    match v? {
        Value::String(s) if !s.trim().is_empty() => Some(s.trim().to_string()),
        Value::Number(n) => Some(n.to_string()),
        _ => None,
    }
}

/// Valid "YYYY:MM:DD HH:MM:SS…" and not the all-zero placeholder some cameras write.
pub(crate) fn usable_datetime(s: &str) -> bool {
    s.len() >= 19 && !s.starts_with("0000") && s.as_bytes()[4] == b':'
}

/// Validate and normalize an EXIF/ISO UTC offset string into "±HH:MM".
pub(crate) fn normalize_offset_str(raw: &str) -> Option<String> {
    let sec = crate::gpx_match::parse_offset_seconds(raw)?;
    let sign = if sec < 0 { '-' } else { '+' };
    let abs = sec.abs();
    let h = abs / 3600;
    let m = (abs % 3600) / 60;
    Some(format!("{sign}{h:02}:{m:02}"))
}

/// Split "2024:05:12 14:30:00+09:00" into ("2024:05:12 14:30:00", Some("+09:00")).
pub(crate) fn split_offset(s: &str) -> (String, Option<String>) {
    let base: String = s.chars().take(19).collect();
    let rest = s.get(19..).unwrap_or("");
    // Skip sub-seconds like ".123"
    let rest = rest
        .trim_start_matches(|c: char| c == '.' || c.is_ascii_digit())
        .trim();
    let off = if rest.is_empty() {
        None
    } else {
        normalize_offset_str(rest)
    };
    (base, off)
}

fn first_f64(row: &serde_json::Map<String, Value>, keys: &[&str]) -> Option<f64> {
    keys.iter().find_map(|k| as_f64(row.get(*k)))
}

fn first_text(row: &serde_json::Map<String, Value>, keys: &[&str]) -> Option<String> {
    keys.iter().find_map(|k| as_text(row.get(*k)))
}

pub(crate) fn apply_hemisphere_ref(val: f64, ref_str: Option<&str>, neg_char: char) -> f64 {
    let Some(r) = ref_str else {
        return val;
    };
    if r.trim().to_ascii_uppercase().starts_with(neg_char) && val > 0.0 {
        -val
    } else {
        val
    }
}

pub(crate) fn valid_gps(lat: f64, lon: f64) -> Option<GpsPoint> {
    if lat.is_finite()
        && lon.is_finite()
        && lat.abs() <= 90.0
        && lon.abs() <= 180.0
        && !(lat == 0.0 && lon == 0.0)
    {
        Some(GpsPoint {
            lat: if lat == 0.0 { 0.0 } else { lat },
            lon: if lon == 0.0 { 0.0 } else { lon },
        })
    } else {
        None
    }
}

fn gps_from_row(row: &serde_json::Map<String, Value>) -> Option<GpsPoint> {
    // Resolve GPS with strict same-group priority so EXIF coordinates are never
    // paired with a Composite/XMP hemisphere Ref from another metadata group.
    if let (Some(lat), Some(lon)) = (
        as_f64(row.get("EXIF:GPSLatitude")),
        as_f64(row.get("EXIF:GPSLongitude")),
    ) {
        let lat = apply_hemisphere_ref(lat, as_text(row.get("EXIF:GPSLatitudeRef")).as_deref(), 'S');
        let lon = apply_hemisphere_ref(lon, as_text(row.get("EXIF:GPSLongitudeRef")).as_deref(), 'W');
        if let Some(pt) = valid_gps(lat, lon) {
            return Some(pt);
        }
    }
    // XMP and Composite coordinates from `exiftool -n` are already signed.
    if let (Some(lat), Some(lon)) = (
        as_f64(row.get("XMP:GPSLatitude")),
        as_f64(row.get("XMP:GPSLongitude")),
    ) {
        if let Some(pt) = valid_gps(lat, lon) {
            return Some(pt);
        }
    }
    if let (Some(lat), Some(lon)) = (
        as_f64(row.get("Composite:GPSLatitude")),
        as_f64(row.get("Composite:GPSLongitude")),
    ) {
        if let Some(pt) = valid_gps(lat, lon) {
            return Some(pt);
        }
    }
    // Ungrouped fallback (compatibility with fixtures/tools omitting -G0).
    if let (Some(lat), Some(lon)) = (
        as_f64(row.get("GPSLatitude")),
        as_f64(row.get("GPSLongitude")),
    ) {
        let lat = apply_hemisphere_ref(lat, as_text(row.get("GPSLatitudeRef")).as_deref(), 'S');
        let lon = apply_hemisphere_ref(lon, as_text(row.get("GPSLongitudeRef")).as_deref(), 'W');
        return valid_gps(lat, lon);
    }
    None
}

fn meta_from_row(row: &serde_json::Map<String, Value>) -> ExifMeta {
    let gps = gps_from_row(row);

    let direction = first_f64(
        row,
        &[
            "EXIF:GPSImgDirection",
            "XMP:GPSImgDirection",
            "Composite:GPSImgDirection",
            "GPSImgDirection",
        ],
    )
    .filter(|d| d.is_finite() && (0.0..=360.0).contains(d))
    .map(|d| if d >= 360.0 || d == 0.0 { 0.0 } else { d });

    let mut taken_at = None;
    let mut taken_offset = None;
    // Include `XMP:DateCreated` (`photoshop:DateCreated`), which Adobe Lightroom Classic
    // writes into XMP on JPEG/PNG export.
    let dt_candidates: [(&[&str], &[&str]); 3] = [
        (
            &[
                "EXIF:DateTimeOriginal",
                "XMP:DateTimeOriginal",
                "XMP:DateCreated",
                "DateTimeOriginal",
            ],
            &["EXIF:OffsetTimeOriginal", "OffsetTimeOriginal"],
        ),
        (
            &["EXIF:CreateDate", "XMP:CreateDate", "CreateDate"],
            &["EXIF:OffsetTimeDigitized", "OffsetTimeDigitized"],
        ),
        (&["File:FileModifyDate", "FileModifyDate"], &[]),
    ];
    for (dt_keys, off_keys) in dt_candidates {
        if let Some(s) = dt_keys
            .iter()
            .filter_map(|k| as_text(row.get(*k)))
            .find(|s| usable_datetime(s))
        {
            let (base, inline_off) = split_offset(&s);
            taken_at = Some(base);
            taken_offset = inline_off.or_else(|| {
                first_text(row, off_keys).and_then(|o| normalize_offset_str(&o))
            });
            break;
        }
    }

    let orientation = first_f64(row, &["EXIF:Orientation", "XMP:Orientation", "Orientation"])
        .map(|o| o as u32)
        .filter(|o| (1..=8).contains(o));

    ExifMeta {
        gps,
        taken_at,
        taken_offset,
        direction,
        orientation,
    }
}

/// Read metadata for many files with a single exiftool process, merging any adjacent
/// Adobe Lightroom `.xmp` sidecar files (`<filename>.xmp` / `<stem>.xmp`).
/// Returns a map keyed by the (slash-normalized) input path.
pub fn read_meta_batch(paths: &[PathBuf]) -> Result<HashMap<String, ExifMeta>, String> {
    let mut out = HashMap::new();
    if paths.is_empty() {
        return Ok(out);
    }
    let mut args: Vec<String> = [
        "-json",
        "-n",
        "-G0",
        "-api",
        "largefilesupport=1",
        "-EXIF:GPSLatitude",
        "-EXIF:GPSLatitudeRef",
        "-EXIF:GPSLongitude",
        "-EXIF:GPSLongitudeRef",
        "-XMP:GPSLatitude",
        "-XMP:GPSLongitude",
        "-Composite:GPSLatitude",
        "-Composite:GPSLongitude",
        "-EXIF:GPSImgDirection",
        "-XMP:GPSImgDirection",
        "-EXIF:DateTimeOriginal",
        "-XMP:DateTimeOriginal",
        "-XMP:DateCreated",
        "-EXIF:OffsetTimeOriginal",
        "-EXIF:CreateDate",
        "-XMP:CreateDate",
        "-EXIF:OffsetTimeDigitized",
        "-File:FileModifyDate",
        "-IFD0:Orientation",
        "-XMP:Orientation",
        "-Orientation",
    ]
    .iter()
    .map(|s| s.to_string())
    .collect();

    let mut sidecars: Vec<(PathBuf, PathBuf)> = Vec::new();
    for p in paths {
        args.push(argfile_path(p)?);
        if let Some(sc) = native_meta::find_existing_xmp_sidecar(p) {
            if let Ok(sc_arg) = argfile_path(&sc) {
                args.push(sc_arg);
                sidecars.push((p.clone(), sc));
            }
        }
    }
    let (stdout, stderr) = run_with_argfile(&args)?;
    let trimmed = stdout.trim();
    if trimmed.is_empty() {
        if stderr.trim().is_empty() {
            return Ok(out);
        }
        return Err(format!("exiftool 읽기 실패: {}", stderr.trim()));
    }
    let rows: Vec<serde_json::Map<String, Value>> = serde_json::from_str(trimmed)
        .map_err(|e| format!("exiftool JSON 파싱 실패: {e}"))?;
    for row in rows {
        let Some(src) = as_text(row.get("SourceFile")) else {
            continue;
        };
        out.insert(norm_key(&src), meta_from_row(&row));
    }

    for (img_path, sc_path) in sidecars {
        let img_key = meta_key(&img_path);
        let sc_key = meta_key(&sc_path);
        if let Some(sc_meta) = out.get(&sc_key).cloned() {
            let primary = out.remove(&img_key).unwrap_or_default();
            let prefer_sc = native_meta::should_prefer_sidecar(&img_path, &sc_path);
            out.insert(
                img_key,
                native_meta::merge_sidecar_meta(primary, sc_meta, prefer_sc),
            );
        }
    }

    Ok(out)
}

/// Read metadata via bundled/system ExifTool, falling back to the pure-Rust
/// EXIF + XMP + `.xmp` sidecar parser only if ExifTool is completely unavailable.
pub fn read_meta_batch_or_fallback(paths: &[PathBuf]) -> Result<HashMap<String, ExifMeta>, String> {
    if paths.is_empty() {
        return Ok(HashMap::new());
    }
    if exiftool_available() {
        return read_meta_batch(paths);
    }
    let entries: Vec<(String, ExifMeta)> = paths
        .par_iter()
        .map(|p| (meta_key(p), native_meta::read_file_meta_native(p)))
        .collect();
    Ok(entries.into_iter().collect())
}

pub fn meta_key(path: &Path) -> String {
    norm_key(&path.to_string_lossy())
}

#[derive(Debug, Clone)]
pub enum WriteOp {
    Set {
        lat: f64,
        lon: f64,
        direction: Option<f64>,
    },
    Direction(Option<f64>),
    Clear,
}

fn validate(op: &WriteOp) -> Result<(), String> {
    let direction = match op {
        WriteOp::Set {
            lat,
            lon,
            direction,
        } => {
            if !(lat.is_finite() && lon.is_finite() && lat.abs() <= 90.0 && lon.abs() <= 180.0) {
                return Err("위도/경도 범위가 올바르지 않습니다".into());
            }
            direction
        }
        WriteOp::Direction(direction) => direction,
        WriteOp::Clear => return Ok(()),
    };
    if direction.is_some_and(|d| !(0.0..360.0).contains(&d)) {
        return Err("촬영 방향은 0–360° 범위여야 합니다".into());
    }
    Ok(())
}

fn normalize_direction(d: f64) -> f64 {
    let rounded = ((d * 100.0).round() % 36000.0) / 100.0;
    if rounded == 0.0 { 0.0 } else { rounded }
}

fn op_args(op: &WriteOp) -> Vec<String> {
    let (mut args, direction) = match op {
        WriteOp::Clear => return vec!["-GPS:all=".into(), "-XMP-exif:GPS*=".into()],
        // Keep the original coordinates (including their precision) and altitude intact.
        WriteOp::Direction(direction) => (Vec::new(), direction),
        WriteOp::Set {
            lat,
            lon,
            direction,
        } => {
            // Write both EXIF:GPS* (unsigned magnitude + N/S/E/W Ref, WGS-84 datum)
            // and XMP-exif:GPS* (Adobe XMP `DDD,MM.MMMMMMk` format via signed value)
            // while clearing any stale camera `GPSStatus=V` ("Measurement Void"),
            // altitude, and horizontal positioning error so Adobe Lightroom Classic,
            // Camera Raw, Bridge, and Apple Photos always recognize the coordinates.
            let lat = if *lat == 0.0 { 0.0 } else { *lat };
            let lon = if *lon == 0.0 { 0.0 } else { *lon };
            let abs_lat = lat.abs();
            let abs_lon = lon.abs();
            let lat_ref = if lat >= 0.0 { "N" } else { "S" };
            let lon_ref = if lon >= 0.0 { "E" } else { "W" };
            (
                vec![
                    format!("-EXIF:GPSLatitude={abs_lat:.7}"),
                    format!("-EXIF:GPSLatitudeRef={lat_ref}"),
                    format!("-EXIF:GPSLongitude={abs_lon:.7}"),
                    format!("-EXIF:GPSLongitudeRef={lon_ref}"),
                    "-EXIF:GPSMapDatum=WGS-84".into(),
                    "-EXIF:GPSStatus=".into(),
                    format!("-XMP-exif:GPSLatitude={lat:.7}"),
                    format!("-XMP-exif:GPSLongitude={lon:.7}"),
                    "-XMP-exif:GPSMapDatum=WGS-84".into(),
                    "-XMP-exif:GPSStatus=".into(),
                    "-GPSAltitude=".into(),
                    "-GPSAltitudeRef=".into(),
                    "-XMP-exif:GPSAltitude=".into(),
                    "-XMP-exif:GPSAltitudeRef=".into(),
                    "-GPSHPositioningError=".into(),
                    "-XMP-exif:GPSHPositioningError=".into(),
                ],
                direction,
            )
        }
    };
    if let Some(d) = direction {
        let normalized = normalize_direction(*d);
        args.push(format!("-EXIF:GPSImgDirection={normalized:.2}"));
        args.push("-EXIF:GPSImgDirectionRef=T".into());
        args.push(format!("-XMP-exif:GPSImgDirection={normalized:.2}"));
        args.push("-XMP-exif:GPSImgDirectionRef=T".into());
    } else {
        args.push("-GPSImgDirection=".into());
        args.push("-GPSImgDirectionRef=".into());
        args.push("-XMP-exif:GPSImgDirection=".into());
        args.push("-XMP-exif:GPSImgDirectionRef=".into());
    }
    args
}

fn xmp_sidecar_op_args(op: &WriteOp) -> Vec<String> {
    let (mut args, direction) = match op {
        WriteOp::Clear => return vec!["-XMP-exif:GPS*=".into()],
        WriteOp::Direction(direction) => (Vec::new(), direction),
        WriteOp::Set {
            lat,
            lon,
            direction,
        } => {
            let lat = if *lat == 0.0 { 0.0 } else { *lat };
            let lon = if *lon == 0.0 { 0.0 } else { *lon };
            (
                vec![
                    format!("-XMP-exif:GPSLatitude={lat:.7}"),
                    format!("-XMP-exif:GPSLongitude={lon:.7}"),
                    "-XMP-exif:GPSMapDatum=WGS-84".into(),
                    "-XMP-exif:GPSStatus=".into(),
                    "-XMP-exif:GPSAltitude=".into(),
                    "-XMP-exif:GPSAltitudeRef=".into(),
                    "-XMP-exif:GPSHPositioningError=".into(),
                ],
                direction,
            )
        }
    };
    if let Some(d) = direction {
        let normalized = normalize_direction(*d);
        args.push(format!("-XMP-exif:GPSImgDirection={normalized:.2}"));
        args.push("-XMP-exif:GPSImgDirectionRef=T".into());
    } else {
        args.push("-XMP-exif:GPSImgDirection=".into());
        args.push("-XMP-exif:GPSImgDirectionRef=".into());
    }
    args
}

/// Write many files in one exiftool process using `-execute` blocks.
/// Each block echoes a marker to stdout/stderr so results can be attributed per file.
#[allow(dead_code)]
pub fn write_batch(jobs: &[(PathBuf, WriteOp)], preserve_mtime: bool) -> Vec<Result<(), String>> {
    write_batch_with_progress(jobs, preserve_mtime, |_, _| {})
}

/// Write many files in one exiftool process and invoke `on_progress(done, runnable_total)`
/// as each file's completion marker arrives from stdout.
pub fn write_batch_with_progress<F>(
    jobs: &[(PathBuf, WriteOp)],
    preserve_mtime: bool,
    mut on_progress: F,
) -> Vec<Result<(), String>>
where
    F: FnMut(usize, usize),
{
    let mut results: Vec<Option<Result<(), String>>> = vec![None; jobs.len()];
    let mut args: Vec<String> = Vec::new();
    let mut runnable: Vec<usize> = Vec::new();

    for (i, (path, op)) in jobs.iter().enumerate() {
        if let Err(e) = validate(op) {
            results[i] = Some(Err(e));
            continue;
        }
        if !path.is_file() {
            results[i] = Some(Err("파일을 찾을 수 없습니다".into()));
            continue;
        }
        let filename = match argfile_path(path) {
            Ok(name) => name,
            Err(e) => {
                results[i] = Some(Err(e));
                continue;
            }
        };
        runnable.push(i);
        args.push("-overwrite_original".into());
        if preserve_mtime {
            args.push("-P".into());
        }
        args.extend(op_args(op));
        args.push("-echo3".into());
        args.push(format!("##POM-END-{i}##"));
        args.push("-echo4".into());
        args.push(format!("##POM-END-{i}##"));
        args.push(filename);
        args.push("-execute".into());

        // If an Adobe Lightroom `.xmp` sidecar already exists next to the file, keep its
        // XMP GPS tags in sync (never creates a new `.xmp` file).
        if let Some(sidecar) = native_meta::find_existing_xmp_sidecar(path) {
            if let Ok(sc_name) = argfile_path(&sidecar) {
                args.push("-overwrite_original".into());
                if preserve_mtime {
                    args.push("-P".into());
                }
                args.extend(xmp_sidecar_op_args(op));
                args.push("-echo3".into());
                args.push(format!("##POM-SIDE-{i}##"));
                args.push("-echo4".into());
                args.push(format!("##POM-SIDE-{i}##"));
                args.push(sc_name);
                args.push("-execute".into());
            }
        }
    }

    let runnable_total = runnable.len();
    if !runnable.is_empty() {
        let mut done_count = 0usize;
        let run_res = run_with_argfile_streaming(&args, |_idx| {
            done_count += 1;
            on_progress(done_count.min(runnable_total), runnable_total);
        });
        match run_res {
            Ok((stdout, stderr)) => {
                let out_chunks = split_by_markers(&stdout);
                let err_chunks = split_by_markers(&stderr);
                for i in runnable {
                    let out = out_chunks.get(&i);
                    let err = err_chunks.get(&i).map(|s| s.as_str()).unwrap_or("");
                    let error_lines: Vec<&str> = err
                        .lines()
                        .filter(|l| l.trim_start().starts_with("Error"))
                        .collect();
                    let res = match out {
                        None => Err("exiftool 결과가 없습니다".to_string()),
                        Some(_) if !error_lines.is_empty() => Err(error_lines.join("\n")),
                        Some(o)
                            if o.contains("1 image files updated")
                                || o.contains("1 image files unchanged") =>
                        {
                            Ok(())
                        }
                        Some(o) => Err(format!(
                            "EXIF 쓰기 실패: {}",
                            if err.trim().is_empty() { o.trim() } else { err.trim() }
                        )),
                    };
                    results[i] = Some(res);
                }
            }
            Err(e) => {
                for i in runnable {
                    results[i] = Some(Err(e.clone()));
                }
            }
        }
    }

    results
        .into_iter()
        .map(|r| r.unwrap_or_else(|| Err("처리되지 않음".into())))
        .collect()
}

fn split_by_markers(text: &str) -> HashMap<usize, String> {
    let mut map = HashMap::new();
    let mut cur = String::new();
    for line in text.lines() {
        match parse_marker(line) {
            Some(BatchMarker::FileEnd(i)) => {
                map.insert(i, std::mem::take(&mut cur));
                continue;
            }
            Some(BatchMarker::SidecarEnd) => {
                cur.clear();
                continue;
            }
            None => {}
        }
        cur.push_str(line);
        cur.push('\n');
    }
    map
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn test_split_offset() {
        // sub-seconds
        let (base, off) = split_offset("2024:05:12 14:30:00.123+09:00");
        assert_eq!(base, "2024:05:12 14:30:00");
        assert_eq!(off, Some("+09:00".to_string()));

        // Z
        let (base, off) = split_offset("2024:05:12 14:30:00Z");
        assert_eq!(base, "2024:05:12 14:30:00");
        assert_eq!(off, Some("+00:00".to_string()));

        // +09:00
        let (base, off) = split_offset("2024:05:12 14:30:00+09:00");
        assert_eq!(base, "2024:05:12 14:30:00");
        assert_eq!(off, Some("+09:00".to_string()));

        // none
        let (base, off) = split_offset("2024:05:12 14:30:00");
        assert_eq!(base, "2024:05:12 14:30:00");
        assert_eq!(off, None);
    }

    #[test]
    fn test_usable_datetime() {
        assert!(usable_datetime("2024:05:12 14:30:00"));
        assert!(!usable_datetime("0000:00:00 00:00:00"));
        assert!(!usable_datetime("short"));
        assert!(!usable_datetime("2024-05-12 14:30:00"));
    }

    #[test]
    fn test_split_by_markers() {
        let text = "output 0 line 1\noutput 0 line 2\n##POM-END-0##\nsidecar out\n##POM-SIDE-0##\noutput 1 line 1\n##POM-END-1##\n";
        let chunks = split_by_markers(text);
        assert_eq!(chunks.get(&0).unwrap(), "output 0 line 1\noutput 0 line 2\n");
        assert_eq!(chunks.get(&1).unwrap(), "output 1 line 1\n");
        assert_eq!(chunks.get(&2), None);
    }

    #[test]
    fn test_meta_from_row() {
        // S/W refs negate
        let row_sw = json!({
            "GPSLatitude": 37.5665,
            "GPSLatitudeRef": "S",
            "GPSLongitude": 126.978,
            "GPSLongitudeRef": "W"
        })
        .as_object()
        .unwrap()
        .clone();
        let meta_sw = meta_from_row(&row_sw);
        let gps_sw = meta_sw.gps.expect("gps should exist");
        assert!((gps_sw.lat - (-37.5665)).abs() < 1e-6);
        assert!((gps_sw.lon - (-126.978)).abs() < 1e-6);

        // 0,0 rejected
        let row_zero = json!({
            "GPSLatitude": 0.0,
            "GPSLongitude": 0.0
        })
        .as_object()
        .unwrap()
        .clone();
        let meta_zero = meta_from_row(&row_zero);
        assert!(meta_zero.gps.is_none());

        // direction 360 -> 0
        let row_dir360 = json!({
            "GPSImgDirection": 360.0
        })
        .as_object()
        .unwrap()
        .clone();
        let meta_dir360 = meta_from_row(&row_dir360);
        assert_eq!(meta_dir360.direction, Some(0.0));

        let row_dir90 = json!({
            "GPSImgDirection": 90.0
        })
        .as_object()
        .unwrap()
        .clone();
        let meta_dir90 = meta_from_row(&row_dir90);
        assert_eq!(meta_dir90.direction, Some(90.0));

        // DateTimeOriginal + OffsetTimeOriginal
        let row_dt = json!({
            "DateTimeOriginal": "2024:05:12 14:30:00",
            "OffsetTimeOriginal": "+09:00"
        })
        .as_object()
        .unwrap()
        .clone();
        let meta_dt = meta_from_row(&row_dt);
        assert_eq!(meta_dt.taken_at, Some("2024:05:12 14:30:00".to_string()));
        assert_eq!(meta_dt.taken_offset, Some("+09:00".to_string()));

        // Lightroom XMP photoshop:DateCreated
        let row_lr_dt = json!({
            "XMP:DateCreated": "2026:12:25 11:12:36.240+09:00"
        })
        .as_object()
        .unwrap()
        .clone();
        let meta_lr_dt = meta_from_row(&row_lr_dt);
        assert_eq!(meta_lr_dt.taken_at.as_deref(), Some("2026:12:25 11:12:36"));
        assert_eq!(meta_lr_dt.taken_offset.as_deref(), Some("+09:00"));
    }

    #[test]
    fn test_integration_write_and_read() {
        if exiftool_bin().is_none() {
            eprintln!("exiftool is not installed, skipping integration test");
            return;
        }

        let manifest_dir = PathBuf::from(env!("CARGO_MANIFEST_DIR"));
        let src = manifest_dir.join("../samples/bridge.jpg");
        assert!(src.exists(), "samples/bridge.jpg must exist");

        let temp_dir = std::env::temp_dir().join(format!("pom_test_{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&temp_dir).unwrap();
        let test_file = temp_dir.join("bridge.jpg");
        std::fs::copy(&src, &test_file).unwrap();

        let orig_mtime = std::fs::metadata(&test_file).unwrap().modified().unwrap();

        let orig_secs = orig_mtime
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_secs();

        // Small pause to guarantee mtime would differ if not preserved
        std::thread::sleep(std::time::Duration::from_millis(1100));

        // write_batch Set { lat: 37.5665, lon: -126.978, direction: Some(90.0) } with preserve_mtime=true
        let set_op = WriteOp::Set {
            lat: 37.5665,
            lon: -126.978,
            direction: Some(90.0),
        };
        let write_results = write_batch(&[(test_file.clone(), set_op)], true);
        assert_eq!(write_results.len(), 1);
        assert!(
            write_results[0].is_ok(),
            "write_batch Set failed: {:?}",
            write_results[0]
        );

        let new_mtime = std::fs::metadata(&test_file).unwrap().modified().unwrap();
        let new_secs = new_mtime
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_secs();
        assert_eq!(
            orig_secs, new_secs,
            "mtime (seconds) must remain unchanged with preserve_mtime=true"
        );

        // Verify both EXIF and native Rust reader agree on the written coordinates
        let meta_map = read_meta_batch(std::slice::from_ref(&test_file)).unwrap();
        let key = meta_key(&test_file);
        let meta = meta_map.get(&key).expect("meta must exist for test file");
        let gps = meta.gps.as_ref().expect("gps must be present after Set");
        assert!((gps.lat - 37.5665).abs() < 1e-6, "lat mismatch: {}", gps.lat);
        assert!((gps.lon - (-126.978)).abs() < 1e-6, "lon mismatch: {}", gps.lon);
        assert_eq!(meta.direction, Some(90.0));

        let native = native_meta::read_file_meta_native(&test_file);
        let native_gps = native.gps.expect("native reader must also read written GPS");
        assert!((native_gps.lat - 37.5665).abs() < 1e-6);
        assert!((native_gps.lon - (-126.978)).abs() < 1e-6);
        assert_eq!(native.direction, Some(90.0));

        // Clear and assert gps None
        let clear_results = write_batch(&[(test_file.clone(), WriteOp::Clear)], true);
        assert_eq!(clear_results.len(), 1);
        assert!(
            clear_results[0].is_ok(),
            "write_batch Clear failed: {:?}",
            clear_results[0]
        );

        let meta_map_after = read_meta_batch(std::slice::from_ref(&test_file)).unwrap();
        let meta_after = meta_map_after
            .get(&key)
            .expect("meta must exist for test file");
        assert!(meta_after.gps.is_none(), "gps must be None after Clear");
        assert!(native_meta::read_file_meta_native(&test_file).gps.is_none());

        let _ = std::fs::remove_dir_all(&temp_dir);
    }

    #[test]
    fn argfile_rejects_multiline_paths() {
        assert!(argfile_path(Path::new("first\nsecond.jpg")).is_err());
        assert!(argfile_path(Path::new("first\rsecond.jpg")).is_err());
        assert_eq!(
            argfile_path(Path::new("-photo.jpg")).unwrap(),
            "./-photo.jpg"
        );
    }

    #[test]
    fn direction_edits_preserve_altitude_until_the_pin_moves() {
        if exiftool_bin().is_none() {
            return;
        }
        let src = Path::new(env!("CARGO_MANIFEST_DIR")).join("../samples/bridge.jpg");
        let file = std::env::temp_dir().join(format!("pom-{}.jpg", uuid::Uuid::new_v4()));
        std::fs::copy(src, &file).unwrap();
        let set = WriteOp::Set {
            lat: 37.5,
            lon: 127.0,
            direction: None,
        };
        let write = |op| {
            write_batch(&[(file.clone(), op)], true)
                .pop()
                .unwrap()
                .unwrap()
        };
        let altitude = || {
            exiftool_command()
                .unwrap()
                .args(["-s3", "-n", "-GPSAltitude"])
                .arg(&file)
                .output()
                .unwrap()
                .stdout
        };
        write(set);
        assert!(exiftool_command()
            .unwrap()
            .args([
                "-overwrite_original",
                "-GPSAltitude=123",
                "-GPSAltitudeRef=0"
            ])
            .arg(&file)
            .output()
            .unwrap()
            .status
            .success());

        for bearing in [Some(123.45), None] {
            write(WriteOp::Direction(bearing));
            let meta = read_meta_batch(std::slice::from_ref(&file)).unwrap();
            let photo = &meta[&meta_key(&file)];
            assert_eq!(photo.direction, bearing);
            assert_eq!(photo.gps.as_ref().unwrap().lat, 37.5);
            assert_eq!(String::from_utf8(altitude()).unwrap().trim(), "123");
        }
        write(WriteOp::Set {
            lat: 37.6,
            lon: 127.1,
            direction: None,
        });
        assert!(altitude().is_empty());
        std::fs::remove_file(file).unwrap();
    }

    #[test]
    fn test_exiftool_info_cache_consistency() {
        let avail = exiftool_available();
        let bin = exiftool_bin();
        let ver = exiftool_version();
        assert_eq!(avail, bin.is_some());
        assert_eq!(avail, ver.is_some());
        if let Some(v) = &ver {
            assert!(!v.is_empty(), "cached exiftool version must be non-empty");
            assert_eq!(exiftool_version().as_deref(), Some(v.as_str()));
        }
    }

    #[test]
    fn test_write_batch_with_progress() {
        if exiftool_bin().is_none() {
            eprintln!("exiftool is not installed, skipping progress integration test");
            return;
        }
        let manifest_dir = PathBuf::from(env!("CARGO_MANIFEST_DIR"));
        let src = manifest_dir.join("../samples/bridge.jpg");
        let temp_dir = std::env::temp_dir().join(format!("pom_prog_{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&temp_dir).unwrap();

        let f1 = temp_dir.join("a.jpg");
        let f2 = temp_dir.join("b.jpg");
        std::fs::copy(&src, &f1).unwrap();
        std::fs::copy(&src, &f2).unwrap();

        let jobs = vec![
            (
                f1,
                WriteOp::Set {
                    lat: 37.5,
                    lon: 127.0,
                    direction: None,
                },
            ),
            (
                f2,
                WriteOp::Set {
                    lat: 37.6,
                    lon: 127.1,
                    direction: Some(45.0),
                },
            ),
        ];
        let mut updates = Vec::new();
        let res = write_batch_with_progress(&jobs, true, |done, total| {
            updates.push((done, total));
        });
        assert_eq!(res.len(), 2);
        assert!(res.iter().all(|r| r.is_ok()));
        assert_eq!(updates, vec![(1, 2), (2, 2)]);

        let _ = std::fs::remove_dir_all(&temp_dir);
    }

    #[test]
    fn test_meta_from_row_group_priority_and_offsets() {
        // Conflicting EXIF (Seoul N/E) and XMP (Buenos Aires S/W) must not mix
        // EXIF magnitude with XMP hemisphere Refs.
        let conflict = json!({
            "EXIF:GPSLatitude": 37.5665,
            "EXIF:GPSLatitudeRef": "N",
            "EXIF:GPSLongitude": 126.978,
            "EXIF:GPSLongitudeRef": "E",
            "XMP:GPSLatitude": -34.603722,
            "XMP:GPSLongitude": -58.381592,
            "Composite:GPSLatitude": 37.5665,
            "Composite:GPSLongitude": 126.978
        })
        .as_object()
        .unwrap()
        .clone();
        let meta = meta_from_row(&conflict);
        let gps = meta.gps.expect("EXIF gps should resolve cleanly");
        assert!((gps.lat - 37.5665).abs() < 1e-6);
        assert!((gps.lon - 126.978).abs() < 1e-6);

        // XMP-only signed coordinates are preserved as-is.
        let xmp_only = json!({
            "XMP:GPSLatitude": -34.603722,
            "XMP:GPSLongitude": -58.381592,
            "XMP:GPSImgDirection": 245.5
        })
        .as_object()
        .unwrap()
        .clone();
        let meta_xmp = meta_from_row(&xmp_only);
        let gps_xmp = meta_xmp.gps.expect("XMP gps should resolve");
        assert!((gps_xmp.lat - (-34.603722)).abs() < 1e-6);
        assert!((gps_xmp.lon - (-58.381592)).abs() < 1e-6);
        assert_eq!(meta_xmp.direction, Some(245.5));

        // CreateDate uses OffsetTimeDigitized; blank camera placeholders are ignored.
        let digitized = json!({
            "EXIF:DateTimeOriginal": "0000:00:00 00:00:00",
            "EXIF:OffsetTimeOriginal": "+  :  ",
            "EXIF:CreateDate": "2024:06:01 10:15:30",
            "EXIF:OffsetTimeDigitized": "+0900"
        })
        .as_object()
        .unwrap()
        .clone();
        let meta_dig = meta_from_row(&digitized);
        assert_eq!(meta_dig.taken_at.as_deref(), Some("2024:06:01 10:15:30"));
        assert_eq!(meta_dig.taken_offset.as_deref(), Some("+09:00"));

        // Leading ./ normalization matches argfile_path prefixing.
        assert_eq!(norm_key("./-photo.jpg"), meta_key(Path::new("-photo.jpg")));
    }

    #[test]
    fn test_xmp_and_exif_hemisphere_stay_consistent_on_write_and_read() {
        if exiftool_bin().is_none() {
            return;
        }
        let src = Path::new(env!("CARGO_MANIFEST_DIR")).join("../samples/pavilion.jpg");
        let temp_dir =
            std::env::temp_dir().join(format!("pom_xmp_hemi_{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&temp_dir).unwrap();

        // 1. Pre-existing XMP + EXIF + stale GPSStatus=V JPEG moved to Southern/Western hemisphere (Buenos Aires)
        let f_both = temp_dir.join("both.jpg");
        std::fs::copy(&src, &f_both).unwrap();
        assert!(exiftool_command()
            .unwrap()
            .args([
                "-overwrite_original",
                "-EXIF:GPSLatitude=37.5665",
                "-EXIF:GPSLatitudeRef=N",
                "-EXIF:GPSLongitude=126.978",
                "-EXIF:GPSLongitudeRef=E",
                "-EXIF:GPSStatus=V",
                "-XMP-exif:GPSLatitude=37.5665",
                "-XMP-exif:GPSLongitude=126.978",
                "-XMP-exif:GPSAltitude=150",
                "-XMP-exif:GPSAltitudeRef=0",
            ])
            .arg(&f_both)
            .output()
            .unwrap()
            .status
            .success());

        let res = write_batch(
            &[(
                f_both.clone(),
                WriteOp::Set {
                    lat: -34.603722,
                    lon: -58.381592,
                    direction: Some(359.999),
                },
            )],
            true,
        );
        assert!(res[0].is_ok(), "write failed: {:?}", res[0]);

        let raw_out = exiftool_command()
            .unwrap()
            .args([
                "-json",
                "-n",
                "-G0",
                "-EXIF:GPSLatitude",
                "-EXIF:GPSLatitudeRef",
                "-EXIF:GPSLongitude",
                "-EXIF:GPSLongitudeRef",
                "-EXIF:GPSStatus",
                "-XMP:GPSLatitude",
                "-XMP:GPSLongitude",
                "-XMP:GPSAltitude",
                "-EXIF:GPSImgDirection",
                "-XMP:GPSImgDirection",
            ])
            .arg(&f_both)
            .output()
            .unwrap();
        let rows: Vec<serde_json::Map<String, Value>> =
            serde_json::from_slice(&raw_out.stdout).unwrap();
        let row = &rows[0];
        assert!((as_f64(row.get("EXIF:GPSLatitude")).unwrap() - 34.603722).abs() < 1e-6);
        assert_eq!(as_text(row.get("EXIF:GPSLatitudeRef")).as_deref(), Some("S"));
        assert!((as_f64(row.get("EXIF:GPSLongitude")).unwrap() - 58.381592).abs() < 1e-6);
        assert_eq!(as_text(row.get("EXIF:GPSLongitudeRef")).as_deref(), Some("W"));
        assert!(row.get("EXIF:GPSStatus").is_none(), "stale GPSStatus=V must be cleared");
        // XMP must carry negative signed coordinates (Adobe DMS `S`/`W`), NOT flipped positive!
        assert!((as_f64(row.get("XMP:GPSLatitude")).unwrap() - (-34.603722)).abs() < 1e-6);
        assert!((as_f64(row.get("XMP:GPSLongitude")).unwrap() - (-58.381592)).abs() < 1e-6);
        assert!(row.get("XMP:GPSAltitude").is_none(), "stale XMP altitude must be cleared");
        assert_eq!(as_f64(row.get("EXIF:GPSImgDirection")), Some(0.0));
        assert_eq!(as_f64(row.get("XMP:GPSImgDirection")), Some(0.0));

        // 2. Conflicting EXIF (Seoul) vs XMP (Buenos Aires) read must never mix hemispheres
        let f_conflict = temp_dir.join("conflict.jpg");
        std::fs::copy(&src, &f_conflict).unwrap();
        assert!(exiftool_command()
            .unwrap()
            .args([
                "-overwrite_original",
                "-EXIF:GPSLatitude=37.5665",
                "-EXIF:GPSLatitudeRef=N",
                "-EXIF:GPSLongitude=126.978",
                "-EXIF:GPSLongitudeRef=E",
                "-XMP-exif:GPSLatitude=-34.603722",
                "-XMP-exif:GPSLongitude=-58.381592",
            ])
            .arg(&f_conflict)
            .output()
            .unwrap()
            .status
            .success());

        let meta_map = read_meta_batch(&[f_both.clone(), f_conflict.clone()]).unwrap();
        let m_both = &meta_map[&meta_key(&f_both)];
        assert!((m_both.gps.as_ref().unwrap().lat - (-34.603722)).abs() < 1e-6);
        assert!((m_both.gps.as_ref().unwrap().lon - (-58.381592)).abs() < 1e-6);
        assert_eq!(m_both.direction, Some(0.0));

        let m_conflict = &meta_map[&meta_key(&f_conflict)];
        let g_conflict = m_conflict.gps.as_ref().unwrap();
        assert!((g_conflict.lat - 37.5665).abs() < 1e-6, "got lat {}", g_conflict.lat);
        assert!((g_conflict.lon - 126.978).abs() < 1e-6, "got lon {}", g_conflict.lon);

        // 3. PNG round-trip including XMP-exif for Lightroom + Equator/Prime Meridian & Clear
        let png_src = Path::new(env!("CARGO_MANIFEST_DIR")).join("../samples/street.png");
        let f_png = temp_dir.join("street.png");
        std::fs::copy(&png_src, &f_png).unwrap();
        let png_set = write_batch(
            &[(
                f_png.clone(),
                WriteOp::Set {
                    lat: -0.0,
                    lon: -78.455833,
                    direction: Some(-0.0),
                },
            )],
            true,
        );
        assert!(png_set[0].is_ok(), "PNG write failed: {:?}", png_set[0]);
        let png_meta = read_meta_batch(std::slice::from_ref(&f_png)).unwrap();
        let g_png = png_meta[&meta_key(&f_png)].gps.as_ref().unwrap();
        assert!((g_png.lat - 0.0).abs() < 1e-6);
        assert!((g_png.lon - (-78.455833)).abs() < 1e-6);
        assert_eq!(png_meta[&meta_key(&f_png)].direction, Some(0.0));

        let png_native = native_meta::read_file_meta_native(&f_png);
        assert!(png_native.gps.is_some(), "native PNG reader must read written EXIF+XMP");

        let png_clear = write_batch(&[(f_png.clone(), WriteOp::Clear)], true);
        assert!(png_clear[0].is_ok());
        let png_after = read_meta_batch(std::slice::from_ref(&f_png)).unwrap();
        assert!(png_after[&meta_key(&f_png)].gps.is_none());

        // 4. Adobe Lightroom `.xmp` sidecar read + sync on Set & Clear (without creating new sidecars)
        let f_sidecar_img = temp_dir.join("DSC4668.jpg");
        std::fs::copy(&src, &f_sidecar_img).unwrap();
        assert!(write_batch(&[(f_sidecar_img.clone(), WriteOp::Clear)], true)[0].is_ok());
        let f_sidecar_xmp = temp_dir.join("DSC4668.xmp");
        std::fs::write(
            &f_sidecar_xmp,
            r#"<?xpacket begin="" id="W5M0MpCehiHzreSzNTczkc9d"?>
<x:xmpmeta xmlns:x="adobe:ns:meta/">
 <rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">
  <rdf:Description rdf:about=""
    xmlns:exif="http://ns.adobe.com/exif/1.0/"
    exif:GPSVersionID="2.2.0.0"
    exif:GPSLatitude="37,42.276787N"
    exif:GPSLongitude="126,53.735648E"/>
 </rdf:RDF>
</x:xmpmeta>
<?xpacket end="w"?>"#,
        )
        .unwrap();

        let sc_read = read_meta_batch(std::slice::from_ref(&f_sidecar_img)).unwrap();
        let sc_gps = sc_read[&meta_key(&f_sidecar_img)]
            .gps
            .as_ref()
            .expect("must read Lightroom .xmp sidecar GPS");
        assert!((sc_gps.lat - 37.7046131).abs() < 1e-6);
        assert!((sc_gps.lon - 126.8955941).abs() < 1e-6);

        assert!(write_batch(
            &[(
                f_sidecar_img.clone(),
                WriteOp::Set {
                    lat: 35.179554,
                    lon: 129.075642,
                    direction: Some(135.0),
                },
            )],
            true,
        )[0]
        .is_ok());
        let sc_updated = native_meta::read_xmp_sidecar_file(&f_sidecar_xmp)
            .unwrap()
            .gps
            .expect("existing .xmp sidecar must stay synced on Set");
        assert!((sc_updated.lat - 35.179554).abs() < 1e-5);
        assert!((sc_updated.lon - 129.075642).abs() < 1e-5);

        assert!(write_batch(&[(f_sidecar_img.clone(), WriteOp::Clear)], true)[0].is_ok());
        assert!(
            read_meta_batch(std::slice::from_ref(&f_sidecar_img)).unwrap()[&meta_key(&f_sidecar_img)]
                .gps
                .is_none(),
            "Clear must clear both image and existing .xmp sidecar"
        );

        // 5. macOS HEIC round-trip (Set, Direction, Clear) when sips is available
        #[cfg(target_os = "macos")]
        {
            let f_heic = temp_dir.join("pavilion.heic");
            let sips_ok = Command::new("/usr/bin/sips")
                .args(["-s", "format", "heic"])
                .arg(&src)
                .arg("--out")
                .arg(&f_heic)
                .output()
                .map(|o| o.status.success())
                .unwrap_or(false);
            if sips_ok {
                let heic_set = write_batch(
                    &[(
                        f_heic.clone(),
                        WriteOp::Set {
                            lat: -33.86882,
                            lon: 151.209295,
                            direction: Some(180.5),
                        },
                    )],
                    true,
                );
                assert!(heic_set[0].is_ok(), "HEIC write failed: {:?}", heic_set[0]);
                let heic_meta = read_meta_batch(std::slice::from_ref(&f_heic)).unwrap();
                let m_heic = &heic_meta[&meta_key(&f_heic)];
                let g_heic = m_heic.gps.as_ref().expect("HEIC gps must exist");
                assert!((g_heic.lat - (-33.86882)).abs() < 1e-6);
                assert!((g_heic.lon - 151.209295).abs() < 1e-6);
                assert_eq!(m_heic.direction, Some(180.5));

                let heic_native = native_meta::read_file_meta_native(&f_heic);
                assert!(heic_native.gps.is_some(), "native HEIC reader must parse GPS");

                let heic_clear = write_batch(&[(f_heic.clone(), WriteOp::Clear)], true);
                assert!(heic_clear[0].is_ok());
                let heic_after = read_meta_batch(std::slice::from_ref(&f_heic)).unwrap();
                assert!(heic_after[&meta_key(&f_heic)].gps.is_none());
            }
        }

        let _ = std::fs::remove_dir_all(&temp_dir);
    }
}
