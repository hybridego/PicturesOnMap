use sha2::{Digest, Sha256};
use std::fs;
use std::path::Path;

const THUMB_MAX: u32 = 320;
const PREVIEW_MAX: u32 = 2048;

pub fn cache_key(path: &Path) -> String {
    let meta = fs::metadata(path).ok();
    let len = meta.as_ref().map(|m| m.len()).unwrap_or(0);
    let modified = meta
        .and_then(|m| m.modified().ok())
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|d| d.as_secs())
        .unwrap_or(0);
    let mut hasher = Sha256::new();
    hasher.update(b"v2");
    hasher.update(path.to_string_lossy().as_bytes());
    hasher.update(len.to_le_bytes());
    hasher.update(modified.to_le_bytes());
    hex::encode(hasher.finalize())
}

pub fn preview_cache_key(path: &Path) -> String {
    let meta = fs::metadata(path).ok();
    let len = meta.as_ref().map(|m| m.len()).unwrap_or(0);
    let modified = meta
        .and_then(|m| m.modified().ok())
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|d| d.as_secs())
        .unwrap_or(0);
    let mut hasher = Sha256::new();
    hasher.update(b"preview-v1");
    hasher.update(path.to_string_lossy().as_bytes());
    hasher.update(len.to_le_bytes());
    hasher.update(modified.to_le_bytes());
    hex::encode(hasher.finalize())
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
            let status = std::process::Command::new("/usr/bin/sips")
                .args(["-s", "format", "jpeg", "-Z", &THUMB_MAX.to_string()])
                .arg(path)
                .arg("--out")
                .arg(&cache_path)
                .status()
                .map_err(|e| format!("sips 실행 실패: {e}"))?;

            if !status.success() || !cache_path.is_file() {
                return Err("HEIC 썸네일 생성 실패: sips 변환 오류".into());
            }
            return Ok(cache_path.to_string_lossy().to_string());
        }
        #[cfg(not(target_os = "macos"))]
        {
            return Err("HEIC 썸네일은 macOS 환경에서만 지원됩니다".into());
        }
    }

    let img = image::open(path).map_err(|e| format!("이미지 열기 실패: {e}"))?;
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
        let status = std::process::Command::new("/usr/bin/sips")
            .args(["-s", "format", "jpeg", "-Z", &PREVIEW_MAX.to_string()])
            .arg(path)
            .arg("--out")
            .arg(&cache_path)
            .status()
            .map_err(|e| format!("sips 실행 실패: {e}"))?;

        if !status.success() || !cache_path.is_file() {
            return Err("HEIC 미리보기 생성 실패: sips 변환 오류".into());
        }
        Ok(cache_path.to_string_lossy().to_string())
    }
    #[cfg(not(target_os = "macos"))]
    {
        Err("HEIC 미리보기는 macOS 환경에서만 지원됩니다".into())
    }
}
