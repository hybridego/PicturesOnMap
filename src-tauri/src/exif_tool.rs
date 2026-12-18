//! ExifTool wrapper — batched reads/writes (one process per chunk, not per file).

use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::HashMap;
use std::io::{BufRead, BufReader, Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::OnceLock;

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

/// GUI apps launched from Finder don't inherit the shell PATH, so probe common install dirs too.
/// Caches `(binary_path, version)` so `exiftool -ver` is only spawned once per process.
fn exiftool_info() -> Option<&'static (PathBuf, String)> {
    static INFO: OnceLock<Option<(PathBuf, String)>> = OnceLock::new();
    INFO.get_or_init(|| {
        let mut candidates: Vec<PathBuf> = Vec::new();
        if let Ok(custom) = std::env::var("EXIFTOOL_PATH") {
            candidates.push(PathBuf::from(custom));
        }
        candidates.push(PathBuf::from("exiftool"));
        #[cfg(windows)]
        {
            candidates.push(PathBuf::from("exiftool.exe"));
            candidates.push(PathBuf::from(r"C:\Windows\exiftool.exe"));
        }
        #[cfg(not(windows))]
        for p in [
            "/opt/homebrew/bin/exiftool",
            "/usr/local/bin/exiftool",
            "/opt/local/bin/exiftool",
            "/usr/bin/exiftool",
        ] {
            candidates.push(PathBuf::from(p));
        }
        candidates.into_iter().find_map(|bin| {
            let out = base_command(&bin)
                .arg("-ver")
                .stdin(Stdio::null())
                .output()
                .ok()?;
            if out.status.success() {
                let ver = String::from_utf8_lossy(&out.stdout).trim().to_string();
                Some((bin, ver))
            } else {
                None
            }
        })
    })
    .as_ref()
}

pub fn exiftool_bin() -> Option<&'static Path> {
    exiftool_info().map(|(bin, _)| bin.as_path())
}

fn base_command(bin: &Path) -> Command {
    #[allow(unused_mut)]
    let mut cmd = Command::new(bin);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    cmd
}

pub fn exiftool_available() -> bool {
    exiftool_info().is_some()
}

pub fn exiftool_version() -> Option<String> {
    exiftool_info().map(|(_, ver)| ver.clone())
}

fn parse_marker(line: &str) -> Option<usize> {
    let t = line.trim();
    let rest = t.strip_prefix("##POM-END-")?;
    let num = rest.strip_suffix("##")?;
    num.parse::<usize>().ok()
}

/// Run exiftool with an argfile fed through stdin (`-@ -`): no command-line length limits, UTF-8 paths.
/// Streams stdout line-by-line while concurrently writing stdin and draining stderr to avoid pipe deadlocks.
fn run_with_argfile_streaming<F>(args: &[String], mut on_marker: F) -> Result<(String, String), String>
where
    F: FnMut(usize),
{
    let bin = exiftool_bin().ok_or_else(|| {
        "exiftool을 찾을 수 없습니다 (brew install exiftool)".to_string()
    })?;
    let mut child = base_command(bin)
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
                    if let Some(idx) = parse_marker(&line) {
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
    p.replace('\\', "/")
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
fn usable_datetime(s: &str) -> bool {
    s.len() >= 19 && !s.starts_with("0000") && s.as_bytes()[4] == b':'
}

/// Split "2024:05:12 14:30:00+09:00" into ("2024:05:12 14:30:00", Some("+09:00")).
fn split_offset(s: &str) -> (String, Option<String>) {
    let base: String = s.chars().take(19).collect();
    let rest = s.get(19..).unwrap_or("");
    // Skip sub-seconds like ".123"
    let rest = rest.trim_start_matches(|c: char| c == '.' || c.is_ascii_digit());
    let off = if rest == "Z" {
        Some("+00:00".to_string())
    } else if rest.len() >= 6 && (rest.starts_with('+') || rest.starts_with('-')) {
        rest.get(..6).map(str::to_owned)
    } else {
        None
    };
    (base, off)
}

fn meta_from_row(row: &serde_json::Map<String, Value>) -> ExifMeta {
    let mut lat = as_f64(row.get("GPSLatitude"));
    let mut lon = as_f64(row.get("GPSLongitude"));
    // EXIF stores unsigned values + Ref; Composite/XMP may already be signed.
    if let (Some(v), Some(r)) = (lat, as_text(row.get("GPSLatitudeRef"))) {
        if r.starts_with('S') && v > 0.0 {
            lat = Some(-v);
        }
    }
    if let (Some(v), Some(r)) = (lon, as_text(row.get("GPSLongitudeRef"))) {
        if r.starts_with('W') && v > 0.0 {
            lon = Some(-v);
        }
    }
    let gps = match (lat, lon) {
        (Some(lat), Some(lon))
            if lat.abs() <= 90.0 && lon.abs() <= 180.0 && !(lat == 0.0 && lon == 0.0) =>
        {
            Some(GpsPoint { lat, lon })
        }
        _ => None,
    };

    let direction = as_f64(row.get("GPSImgDirection")).filter(|d| (0.0..=360.0).contains(d));
    let direction = direction.map(|d| if d >= 360.0 { 0.0 } else { d });

    let mut taken_at = None;
    let mut taken_offset = None;
    for key in ["DateTimeOriginal", "CreateDate", "FileModifyDate"] {
        if let Some(s) = as_text(row.get(key)) {
            if usable_datetime(&s) {
                let (base, off) = split_offset(&s);
                taken_at = Some(base);
                taken_offset = off;
                if key == "DateTimeOriginal" && taken_offset.is_none() {
                    taken_offset = as_text(row.get("OffsetTimeOriginal"))
                        .filter(|o| o.len() >= 6 && (o.starts_with('+') || o.starts_with('-')))
                        .and_then(|o| o.get(..6).map(str::to_owned));
                }
                break;
            }
        }
    }

    let orientation = as_f64(row.get("Orientation"))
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

/// Read metadata for many files with a single exiftool process.
/// Returns a map keyed by the (slash-normalized) input path.
pub fn read_meta_batch(paths: &[PathBuf]) -> Result<HashMap<String, ExifMeta>, String> {
    let mut out = HashMap::new();
    if paths.is_empty() {
        return Ok(out);
    }
    let mut args: Vec<String> = [
        "-json",
        "-n",
        "-api",
        "largefilesupport=1",
        "-GPSLatitude",
        "-GPSLatitudeRef",
        "-GPSLongitude",
        "-GPSLongitudeRef",
        "-GPSImgDirection",
        "-DateTimeOriginal",
        "-OffsetTimeOriginal",
        "-CreateDate",
        "-FileModifyDate",
        "-Orientation",
    ]
    .iter()
    .map(|s| s.to_string())
    .collect();
    for p in paths {
        args.push(argfile_path(p)?);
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
    Ok(out)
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

fn op_args(op: &WriteOp) -> Vec<String> {
    let (mut args, direction) = match op {
        WriteOp::Clear => return vec!["-GPS:all=".into(), "-XMP-exif:GPS*=".into()],
        // Keep the original coordinates (including their precision) and altitude intact.
        WriteOp::Direction(direction) => (Vec::new(), direction),
        WriteOp::Set {
            lat,
            lon,
            direction,
        } => (
            vec![
                format!("-GPSLatitude={:.7}", lat.abs()),
                format!("-GPSLatitudeRef={}", if *lat >= 0.0 { "N" } else { "S" }),
                format!("-GPSLongitude={:.7}", lon.abs()),
                format!("-GPSLongitudeRef={}", if *lon >= 0.0 { "E" } else { "W" }),
                "-GPSAltitude=".into(),
                "-GPSAltitudeRef=".into(),
            ],
            direction,
        ),
    };
    if let Some(d) = direction {
        args.push(format!(
            "-GPSImgDirection={:.2}",
            (d * 100.0).round() % 36000.0 / 100.0
        ));
        args.push("-GPSImgDirectionRef=T".into());
    } else {
        args.push("-GPSImgDirection=".into());
        args.push("-GPSImgDirectionRef=".into());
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
        if let Some(i) = parse_marker(line) {
            map.insert(i, std::mem::take(&mut cur));
            continue;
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
        let text =
            "output 0 line 1\noutput 0 line 2\n##POM-END-0##\noutput 1 line 1\n##POM-END-1##\n";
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

        let meta_map = read_meta_batch(std::slice::from_ref(&test_file)).unwrap();
        let key = meta_key(&test_file);
        let meta = meta_map.get(&key).expect("meta must exist for test file");
        let gps = meta.gps.as_ref().expect("gps must be present after Set");
        assert!((gps.lat - 37.5665).abs() < 1e-6, "lat mismatch: {}", gps.lat);
        assert!((gps.lon - (-126.978)).abs() < 1e-6, "lon mismatch: {}", gps.lon);
        assert_eq!(meta.direction, Some(90.0));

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
        let Some(bin) = exiftool_bin() else { return };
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
            base_command(bin)
                .args(["-s3", "-n", "-GPSAltitude"])
                .arg(&file)
                .output()
                .unwrap()
                .stdout
        };
        write(set);
        assert!(base_command(bin)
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
}
