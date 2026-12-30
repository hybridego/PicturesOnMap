use crate::exif_tool::{self, GpsPoint};
use crate::thumbs;
use rayon::prelude::*;
use serde::Serialize;
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicUsize, Ordering};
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
    pub taken_offset: Option<String>,
    pub orientation: Option<u32>,
    pub direction: Option<f64>,
    pub thumb_path: Option<String>,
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

pub fn import_paths<F>(
    inputs: Vec<String>,
    cache_dir: &Path,
    on_progress: F,
) -> Result<Vec<PhotoInfo>, String>
where
    F: Fn(usize, usize) + Send + Sync,
{
    let paths = collect_paths(&inputs);
    if paths.is_empty() {
        return Err("가져올 JPEG/PNG/HEIC 파일이 없습니다".into());
    }

    let total = paths.len();
    on_progress(0, total);

    let mut meta_map: HashMap<String, exif_tool::ExifMeta> = HashMap::with_capacity(total);
    // A failed batch must not make existing GPS data look absent.
    for chunk in paths.chunks(200) {
        meta_map.extend(exif_tool::read_meta_batch_or_fallback(chunk)?);
    }

    let done_count = AtomicUsize::new(0);

    let photos: Vec<PhotoInfo> = paths
        .into_par_iter()
        .map(|path| {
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

            let key = exif_tool::meta_key(&path);
            let meta = meta_map.get(&key).cloned().unwrap_or_default();

            let (thumb_path, thumb_error) =
                match thumbs::thumbnail_path(&path, meta.orientation, cache_dir) {
                    Ok(p) => (Some(p), None),
                    Err(e) => (None, Some(e)),
                };

            let current_done = done_count.fetch_add(1, Ordering::Relaxed) + 1;
            on_progress(current_done, total);

            PhotoInfo {
                id: uuid::Uuid::new_v4().to_string(),
                path: path.to_string_lossy().to_string(),
                name,
                format,
                gps: meta.gps,
                taken_at: meta.taken_at,
                taken_offset: meta.taken_offset,
                orientation: meta.orientation,
                direction: meta.direction,
                thumb_path,
                thumb_error,
            }
        })
        .collect();

    Ok(photos)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn imports_lightroom_geotagged_photos_with_gps_and_thumbnails() {
        let samples_dir = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../samples");
        let cache_dir =
            std::env::temp_dir().join(format!("pom_import_test_{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&cache_dir).unwrap();

        let mut inputs = vec![samples_dir.join("bridge.jpg").to_string_lossy().to_string()];
        for lr_name in [
            "20261125143039_DSC4457.jpg",
            "20261127100354_DSC4490.jpg",
            "20261205100731_DSC4508.jpg",
            "20261225111236_DSC4668.jpg",
        ] {
            let p = samples_dir.join(lr_name);
            if p.is_file() {
                inputs.push(p.to_string_lossy().to_string());
            }
        }

        let photos = import_paths(inputs.clone(), &cache_dir, |_, _| {}).unwrap();
        assert_eq!(photos.len(), inputs.len());
        for photo in &photos {
            assert!(
                photo.gps.is_some(),
                "expected GPS for imported photo {}, got None",
                photo.name
            );
            assert!(
                photo.thumb_path.as_ref().is_some_and(|p| Path::new(p).is_file()),
                "expected valid thumbnail for {}, err={:?}",
                photo.name,
                photo.thumb_error
            );
        }

        let _ = std::fs::remove_dir_all(&cache_dir);
    }
}
