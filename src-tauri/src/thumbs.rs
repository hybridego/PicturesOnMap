use base64::{engine::general_purpose::STANDARD, Engine as _};
use image::imageops::FilterType;
use image::ImageFormat;
use sha2::{Digest, Sha256};
use std::fs;
use std::io::Cursor;
use std::path::{Path, PathBuf};

const THUMB_MAX: u32 = 240;

pub fn cache_dir() -> PathBuf {
    let base = std::env::temp_dir().join("pictures-on-map").join("thumbs");
    let _ = fs::create_dir_all(&base);
    base
}

fn cache_key(path: &Path) -> String {
    let meta = fs::metadata(path).ok();
    let len = meta.as_ref().map(|m| m.len()).unwrap_or(0);
    let modified = meta
        .and_then(|m| m.modified().ok())
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|d| d.as_secs())
        .unwrap_or(0);
    let mut hasher = Sha256::new();
    hasher.update(path.to_string_lossy().as_bytes());
    hasher.update(len.to_le_bytes());
    hasher.update(modified.to_le_bytes());
    hex::encode(hasher.finalize())
}

pub fn thumbnail_data_url(path: &Path) -> Result<String, String> {
    let key = cache_key(path);
    let cache_path = cache_dir().join(format!("{key}.jpg"));

    if cache_path.exists() {
        let bytes = fs::read(&cache_path).map_err(|e| e.to_string())?;
        return Ok(format!(
            "data:image/jpeg;base64,{}",
            STANDARD.encode(bytes)
        ));
    }

    let ext = path
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();

    if matches!(ext.as_str(), "heic" | "heif") {
        return Err("HEIC 썸네일은 현재 환경에서 디코드할 수 없습니다".into());
    }

    let img = image::open(path).map_err(|e| format!("이미지 열기 실패: {e}"))?;
    let thumb = img.thumbnail(THUMB_MAX, THUMB_MAX);
    let resized = if thumb.width() > THUMB_MAX || thumb.height() > THUMB_MAX {
        thumb.resize(THUMB_MAX, THUMB_MAX, FilterType::Triangle)
    } else {
        thumb
    };

    let mut buf = Cursor::new(Vec::new());
    resized
        .to_rgb8()
        .write_to(&mut buf, ImageFormat::Jpeg)
        .map_err(|e| format!("썸네일 인코딩 실패: {e}"))?;
    let bytes = buf.into_inner();
    let _ = fs::write(&cache_path, &bytes);

    Ok(format!(
        "data:image/jpeg;base64,{}",
        STANDARD.encode(bytes)
    ))
}
