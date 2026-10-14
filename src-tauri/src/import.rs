use crate::exif_tool::{self, GpsPoint};
use crate::thumbs;
use serde::Serialize;
use std::path::{Path, PathBuf};
use walkdir::WalkDir;

const IMAGE_EXTS: &[&str] = &["jpg", "jpeg", "png", "heic", "heif"];

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PhotoInfo {
    pub id: String,
    pub path: String,
    pub name: String,
    pub format: String,
    pub gps: Option<GpsPoint>,
    pub taken_at: Option<String>,
    pub direction: Option<f64>,
    pub thumb_data_url: Option<String>,
    pub thumb_error: Option<String>,
}

fn is_image(path: &Path) -> bool {
    path.extension()
        .and_then(|e| e.to_str())
        .map(|e| IMAGE_EXTS.contains(&e.to_ascii_lowercase().as_str()))
        .unwrap_or(false)
}

fn collect_paths(inputs: &[String]) -> Vec<PathBuf> {
    let mut out = Vec::new();
    for input in inputs {
        let p = PathBuf::from(input);
        if p.is_file() {
            if is_image(&p) {
                out.push(p);
            }
        } else if p.is_dir() {
            for entry in WalkDir::new(&p)
                .follow_links(false)
                .into_iter()
                .filter_map(|e| e.ok())
            {
                let path = entry.path();
                if path.is_file() && is_image(path) {
                    out.push(path.to_path_buf());
                }
            }
        }
    }
    out.sort();
    out.dedup();
    out
}

pub fn import_paths(inputs: Vec<String>) -> Result<Vec<PhotoInfo>, String> {
    let paths = collect_paths(&inputs);
    if paths.is_empty() {
        return Err("가져올 JPEG/PNG/HEIC 파일이 없습니다".into());
    }

    let mut photos = Vec::with_capacity(paths.len());
    for path in paths {
        let format = path
            .extension()
            .and_then(|e| e.to_str())
            .unwrap_or("")
            .to_ascii_lowercase();
        let name = path
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("unknown")
            .to_string();

        let meta = exif_tool::read_meta(&path).unwrap_or(exif_tool::ExifMeta {
            gps: None,
            taken_at: None,
            direction: None,
        });

        let (thumb_data_url, thumb_error) = match thumbs::thumbnail_data_url(&path) {
            Ok(url) => (Some(url), None),
            Err(e) => (None, Some(e)),
        };

        photos.push(PhotoInfo {
            id: uuid::Uuid::new_v4().to_string(),
            path: path.to_string_lossy().to_string(),
            name,
            format,
            gps: meta.gps,
            taken_at: meta.taken_at,
            direction: meta.direction,
            thumb_data_url,
            thumb_error,
        });
    }

    Ok(photos)
}
