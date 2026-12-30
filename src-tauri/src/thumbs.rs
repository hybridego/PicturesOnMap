use sha2::{Digest, Sha256};
use std::fs;
use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime};

const THUMB_MAX: u32 = 320;
const PREVIEW_MAX: u32 = 2048;

fn hash_file_state(prefix: &[u8], path: &Path) -> String {
    let meta = fs::metadata(path).ok();
    let len = meta.as_ref().map(|m| m.len()).unwrap_or(0);
    let modified = meta
        .and_then(|m| m.modified().ok())
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|d| d.as_secs())
        .unwrap_or(0);
    let mut hasher = Sha256::new();
    hasher.update(prefix);
    hasher.update(path.to_string_lossy().as_bytes());
    hasher.update(len.to_le_bytes());
    hasher.update(modified.to_le_bytes());
    hex::encode(hasher.finalize())
}

pub fn cache_key(path: &Path) -> String {
    hash_file_state(b"v2", path)
}

pub fn preview_cache_key(path: &Path) -> String {
    hash_file_state(b"preview-v1", path)
}

/// Remove stale `.tmp.` leftovers (> 1h), expired `.jpg` entries (> `max_age`),
/// and oldest `.jpg` files beyond `max_files`.
pub fn prune_cache_dir(cache_dir: &Path, max_files: usize, max_age: Duration) {
    let Ok(entries) = fs::read_dir(cache_dir) else {
        return;
    };
    let now = SystemTime::now();
    let tmp_ttl = Duration::from_secs(3600);
    let mut kept: Vec<(SystemTime, PathBuf)> = Vec::new();

    for entry in entries.filter_map(|e| e.ok()) {
        let path = entry.path();
        let Ok(meta) = entry.metadata() else {
            continue;
        };
        if !meta.is_file() {
            continue;
        }
        let name = entry.file_name();
        let name_str = name.to_string_lossy();
        let modified = meta.modified().unwrap_or(SystemTime::UNIX_EPOCH);
        let age = now.duration_since(modified).unwrap_or(Duration::ZERO);

        if name_str.contains(".tmp.") {
            if age >= tmp_ttl {
                let _ = fs::remove_file(&path);
            }
            continue;
        }

        if path
            .extension()
            .and_then(|s| s.to_str())
            .is_some_and(|ext| ext.eq_ignore_ascii_case("jpg"))
        {
            if age > max_age {
                let _ = fs::remove_file(&path);
            } else {
                kept.push((modified, path));
            }
        }
    }

    if kept.len() > max_files {
        kept.sort_by_key(|entry| entry.0);
        let excess = kept.len() - max_files;
        for (_, path) in kept.into_iter().take(excess) {
            let _ = fs::remove_file(path);
        }
    }
}

#[cfg(target_os = "macos")]
fn sips_to_jpeg_atomic(
    src_path: &Path,
    cache_dir: &Path,
    key: &str,
    max_dim: u32,
    cache_path: &Path,
    err_prefix: &str,
) -> Result<String, String> {
    use std::sync::atomic::{AtomicU64, Ordering};

    static TMP_COUNTER: AtomicU64 = AtomicU64::new(0);
    let seq = TMP_COUNTER.fetch_add(1, Ordering::Relaxed);
    let pid = std::process::id();
    let tmp_path = cache_dir.join(format!("{key}.tmp.{pid}.{seq}.jpg"));

    let output = std::process::Command::new("/usr/bin/sips")
        .args(["-s", "format", "jpeg", "-Z", &max_dim.to_string()])
        .arg(src_path)
        .arg("--out")
        .arg(&tmp_path)
        .stdin(std::process::Stdio::null())
        .output()
        .map_err(|e| {
            let _ = fs::remove_file(&tmp_path);
            format!("sips 실행 실패: {e}")
        })?;

    let valid_tmp = output.status.success()
        && fs::metadata(&tmp_path)
            .map(|m| m.is_file() && m.len() > 0)
            .unwrap_or(false);
    if !valid_tmp {
        let _ = fs::remove_file(&tmp_path);
        return Err(format!("{err_prefix}: sips 변환 오류"));
    }

    fs::rename(&tmp_path, cache_path).map_err(|e| {
        let _ = fs::remove_file(&tmp_path);
        format!("캐시 저장 실패: {e}")
    })?;

    Ok(cache_path.to_string_lossy().to_string())
}

pub fn thumbnail_path(
    path: &Path,
    orientation: Option<u32>,
    cache_dir: &Path,
) -> Result<String, String> {
    let key = cache_key(path);
    let cache_path = cache_dir.join(format!("{key}.jpg"));

    if cache_path.is_file() {
        return Ok(cache_path.to_string_lossy().to_string());
    }

    let ext = path
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();

    if matches!(ext.as_str(), "heic" | "heif") {
        #[cfg(target_os = "macos")]
        {
            return sips_to_jpeg_atomic(
                path,
                cache_dir,
                &key,
                THUMB_MAX,
                &cache_path,
                "HEIC 썸네일 생성 실패",
            );
        }
        #[cfg(not(target_os = "macos"))]
        {
            return Err("HEIC 썸네일은 macOS 환경에서만 지원됩니다".into());
        }
    }

    let img = match image::open(path) {
        Ok(decoded) => decoded,
        Err(_e) => {
            #[cfg(target_os = "macos")]
            {
                return sips_to_jpeg_atomic(
                    path,
                    cache_dir,
                    &key,
                    THUMB_MAX,
                    &cache_path,
                    "썸네일 생성 실패",
                );
            }
            #[cfg(not(target_os = "macos"))]
            {
                return Err(format!("이미지 열기 실패: {_e}"));
            }
        }
    };
    let mut thumb = img.thumbnail(THUMB_MAX, THUMB_MAX);
    if let Some(o) = orientation
        .and_then(|o| u8::try_from(o).ok())
        .and_then(image::metadata::Orientation::from_exif)
    {
        thumb.apply_orientation(o);
    }

    let tmp_path = cache_dir.join(format!("{key}.tmp.{}", uuid::Uuid::new_v4()));
    let file = fs::File::create(&tmp_path).map_err(|e| format!("임시 파일 생성 실패: {e}"))?;
    let mut writer = std::io::BufWriter::new(file);
    let mut encoder = image::codecs::jpeg::JpegEncoder::new_with_quality(&mut writer, 82);
    encoder
        .encode_image(&thumb.to_rgb8())
        .map_err(|e| {
            let _ = fs::remove_file(&tmp_path);
            format!("썸네일 인코딩 실패: {e}")
        })?;
    drop(writer);

    fs::rename(&tmp_path, &cache_path).map_err(|e| {
        let _ = fs::remove_file(&tmp_path);
        format!("캐시 저장 실패: {e}")
    })?;

    Ok(cache_path.to_string_lossy().to_string())
}

pub fn preview_path(path: &Path, cache_dir: &Path) -> Result<String, String> {
    let ext = path
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();

    if !matches!(ext.as_str(), "heic" | "heif") {
        return Ok(path.to_string_lossy().to_string());
    }

    let key = preview_cache_key(path);
    let cache_path = cache_dir.join(format!("{key}.jpg"));

    if cache_path.is_file() {
        return Ok(cache_path.to_string_lossy().to_string());
    }

    #[cfg(target_os = "macos")]
    {
        sips_to_jpeg_atomic(
            path,
            cache_dir,
            &key,
            PREVIEW_MAX,
            &cache_path,
            "HEIC 미리보기 생성 실패",
        )
    }
    #[cfg(not(target_os = "macos"))]
    {
        Err("HEIC 미리보기는 macOS 환경에서만 지원됩니다".into())
    }
}

#[cfg(test)]
mod prune_tests {
    use super::*;

    #[test]
    fn test_prune_cache_dir_removes_stale_tmp_and_excess_files() {
        let temp_dir =
            std::env::temp_dir().join(format!("pom_prune_{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&temp_dir).unwrap();

        let keep1 = temp_dir.join("a.jpg");
        let keep2 = temp_dir.join("b.jpg");
        let keep3 = temp_dir.join("c.jpg");
        fs::write(&keep1, b"1").unwrap();
        std::thread::sleep(Duration::from_millis(20));
        fs::write(&keep2, b"2").unwrap();
        std::thread::sleep(Duration::from_millis(20));
        fs::write(&keep3, b"3").unwrap();

        // Fresh .tmp. file should survive (age < 1h), only excess .jpg should be pruned
        let fresh_tmp = temp_dir.join("x.tmp.1");
        fs::write(&fresh_tmp, b"tmp").unwrap();

        prune_cache_dir(&temp_dir, 2, Duration::from_secs(3600));

        assert!(fresh_tmp.exists(), "fresh .tmp. file should not be pruned");
        let remaining_jpgs: Vec<String> = fs::read_dir(&temp_dir)
            .unwrap()
            .filter_map(|e| e.ok())
            .map(|e| e.file_name().to_string_lossy().to_string())
            .filter(|n| n.ends_with(".jpg"))
            .collect();
        assert_eq!(remaining_jpgs.len(), 2);

        let _ = fs::remove_dir_all(&temp_dir);
    }
}

#[cfg(all(test, target_os = "macos"))]
mod tests {
    use super::*;
    use std::path::PathBuf;
    use std::sync::Arc;

    #[test]
    fn test_heic_sips_failure_leaves_no_cache_or_tmp() {
        let temp_dir =
            std::env::temp_dir().join(format!("pom_thumbs_fail_{}", uuid::Uuid::new_v4()));
        let cache_dir = temp_dir.join("cache");
        fs::create_dir_all(&cache_dir).unwrap();

        let bad_heic = temp_dir.join("corrupt.heic");
        fs::write(&bad_heic, b"not a valid heic file").unwrap();

        assert!(thumbnail_path(&bad_heic, None, &cache_dir).is_err());
        assert!(preview_path(&bad_heic, &cache_dir).is_err());

        let entries: Vec<_> = fs::read_dir(&cache_dir)
            .unwrap()
            .filter_map(|e| e.ok())
            .collect();
        assert!(
            entries.is_empty(),
            "failed sips calls must leave no cache or temp files, found: {:?}",
            entries
        );

        let _ = fs::remove_dir_all(&temp_dir);
    }

    #[test]
    fn test_heic_sips_atomic_success_and_concurrent_preview() {
        let manifest_dir = PathBuf::from(env!("CARGO_MANIFEST_DIR"));
        let src_jpg = manifest_dir.join("../samples/bridge.jpg");
        assert!(src_jpg.exists(), "samples/bridge.jpg must exist");

        let temp_dir =
            std::env::temp_dir().join(format!("pom_thumbs_ok_{}", uuid::Uuid::new_v4()));
        let thumb_cache = temp_dir.join("thumbs");
        let preview_cache = temp_dir.join("previews");
        fs::create_dir_all(&thumb_cache).unwrap();
        fs::create_dir_all(&preview_cache).unwrap();

        let sample_heic = temp_dir.join("bridge.heic");
        let encode = std::process::Command::new("/usr/bin/sips")
            .args(["-s", "format", "heic"])
            .arg(&src_jpg)
            .arg("--out")
            .arg(&sample_heic)
            .stdin(std::process::Stdio::null())
            .output();
        let Ok(out) = encode else {
            let _ = fs::remove_dir_all(&temp_dir);
            return;
        };
        if !out.status.success() || !sample_heic.is_file() {
            let _ = fs::remove_dir_all(&temp_dir);
            return;
        }

        // Single thumbnail conversion
        let thumb_out = thumbnail_path(&sample_heic, None, &thumb_cache).unwrap();
        let thumb_bytes = fs::read(&thumb_out).unwrap();
        assert!(thumb_bytes.starts_with(&[0xFF, 0xD8]), "expected valid JPEG header");

        let thumb_entries: Vec<String> = fs::read_dir(&thumb_cache)
            .unwrap()
            .filter_map(|e| e.ok())
            .map(|e| e.file_name().to_string_lossy().to_string())
            .collect();
        assert_eq!(thumb_entries.len(), 1, "only final cache file should remain: {:?}", thumb_entries);
        assert!(!thumb_entries[0].contains(".tmp."));

        // Concurrent preview_path calls on the same HEIC file
        let heic_arc = Arc::new(sample_heic);
        let cache_arc = Arc::new(preview_cache.clone());
        let handles: Vec<_> = (0..4)
            .map(|_| {
                let h = Arc::clone(&heic_arc);
                let c = Arc::clone(&cache_arc);
                std::thread::spawn(move || preview_path(&h, &c))
            })
            .collect();

        let results: Vec<String> = handles
            .into_iter()
            .map(|h| h.join().unwrap().unwrap())
            .collect();
        for p in &results {
            assert_eq!(p, &results[0]);
        }
        let preview_bytes = fs::read(&results[0]).unwrap();
        assert!(preview_bytes.starts_with(&[0xFF, 0xD8]), "expected valid JPEG header");

        let preview_entries: Vec<String> = fs::read_dir(&preview_cache)
            .unwrap()
            .filter_map(|e| e.ok())
            .map(|e| e.file_name().to_string_lossy().to_string())
            .collect();
        assert_eq!(
            preview_entries.len(),
            1,
            "only final preview cache file should remain: {:?}",
            preview_entries
        );
        assert!(!preview_entries[0].contains(".tmp."));

        let _ = fs::remove_dir_all(&temp_dir);
    }
}
