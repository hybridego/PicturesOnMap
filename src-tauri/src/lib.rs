mod exif_tool;
mod gpx_match;
mod import;
mod thumbs;

use exif_tool::GpsPoint;
use gpx_match::{GpxTrack, MatchRequest, MatchSuggestion};
use import::PhotoInfo;
use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use tauri::Manager;

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct WriteItem {
    path: String,
    /// When true, strip GPS from the file instead of writing coordinates.
    #[serde(default)]
    clear: bool,
    lat: Option<f64>,
    lon: Option<f64>,
    #[serde(default)]
    direction: Option<f64>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct WriteResult {
    path: String,
    ok: bool,
    error: Option<String>,
}

/// Async so the first-call exiftool probe (spawns processes) never blocks the main thread.
#[tauri::command]
async fn check_backend() -> serde_json::Value {
    tauri::async_runtime::spawn_blocking(|| {
        serde_json::json!({
            "exiftool": exif_tool::exiftool_available(),
            "exiftoolVersion": exif_tool::exiftool_version(),
            "version": env!("CARGO_PKG_VERSION"),
        })
    })
    .await
    .unwrap_or_else(|_| serde_json::json!({ "exiftool": false, "version": env!("CARGO_PKG_VERSION") }))
}

#[tauri::command]
async fn import_photos(
    app: tauri::AppHandle,
    paths: Vec<String>,
) -> Result<Vec<PhotoInfo>, String> {
    let cache_dir = app
        .path()
        .app_cache_dir()
        .map_err(|e| format!("캐시 디렉터리 확인 실패: {e}"))?
        .join("thumbs");
    std::fs::create_dir_all(&cache_dir)
        .map_err(|e| format!("캐시 디렉터리 생성 실패: {e}"))?;

    let app_handle = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let last_emit = std::sync::Mutex::new(std::time::Instant::now());
        let emitter = app_handle.clone();
        let on_progress = move |done: usize, total: usize| {
            let should_emit = if done == total {
                true
            } else if done.is_multiple_of(5) {
                if let Ok(mut last) = last_emit.lock() {
                    if last.elapsed() >= std::time::Duration::from_millis(80) {
                        *last = std::time::Instant::now();
                        true
                    } else {
                        false
                    }
                } else {
                    false
                }
            } else {
                false
            };

            if should_emit {
                use tauri::Emitter;
                let _ = emitter.emit(
                    "import-progress",
                    serde_json::json!({
                        "done": done,
                        "total": total,
                    }),
                );
            }
        };

        let result = import::import_paths(paths, &cache_dir, on_progress)?;
        use tauri::Emitter;
        let _ = app_handle.emit(
            "import-progress",
            serde_json::json!({
                "done": result.len(),
                "total": result.len(),
            }),
        );
        Ok(result)
    })
    .await
    .map_err(|e| format!("가져오기 태스크 실패: {e}"))?
}

#[tauri::command]
async fn write_gps_batch(
    items: Vec<WriteItem>,
    preserve_mtime: Option<bool>,
) -> Result<Vec<WriteResult>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        if items.is_empty() {
            return Err("저장할 항목이 없습니다".into());
        }
        let preserve = preserve_mtime.unwrap_or(true);
        let mut jobs = Vec::new();
        let mut job_indices = Vec::new();
        let mut results: Vec<Option<WriteResult>> = vec![None; items.len()];

        for (i, item) in items.iter().enumerate() {
            if item.clear {
                jobs.push((PathBuf::from(&item.path), exif_tool::WriteOp::Clear));
                job_indices.push(i);
            } else {
                match (item.lat, item.lon) {
                    (Some(lat), Some(lon)) => {
                        jobs.push((
                            PathBuf::from(&item.path),
                            exif_tool::WriteOp::Set {
                                lat,
                                lon,
                                direction: item.direction,
                            },
                        ));
                        job_indices.push(i);
                    }
                    _ => {
                        results[i] = Some(WriteResult {
                            path: item.path.clone(),
                            ok: false,
                            error: Some("위도/경도가 없습니다".into()),
                        });
                    }
                }
            }
        }

        if !jobs.is_empty() {
            let batch_results = exif_tool::write_batch(&jobs, preserve);
            for (job_idx, res) in batch_results.into_iter().enumerate() {
                let item_idx = job_indices[job_idx];
                results[item_idx] = Some(WriteResult {
                    path: items[item_idx].path.clone(),
                    ok: res.is_ok(),
                    error: res.err(),
                });
            }
        }

        Ok(results
            .into_iter()
            .map(|r| r.expect("모든 항목에 결과가 있어야 합니다"))
            .collect())
    })
    .await
    .map_err(|e| format!("저장 태스크 실패: {e}"))?
}

#[tauri::command]
async fn load_gpx_track(path: String) -> Result<GpxTrack, String> {
    tauri::async_runtime::spawn_blocking(move || {
        gpx_match::load_gpx(PathBuf::from(path).as_path())
    })
    .await
    .map_err(|e| format!("GPX 로드 태스크 실패: {e}"))?
}

#[tauri::command]
async fn match_gpx(
    track: GpxTrack,
    photos: Vec<MatchRequest>,
    offset_seconds: i64,
    max_gap_seconds: Option<i64>,
) -> Vec<MatchSuggestion> {
    tauri::async_runtime::spawn_blocking(move || {
        gpx_match::match_photos(
            &track,
            &photos,
            offset_seconds,
            max_gap_seconds.unwrap_or(120),
        )
    })
    .await
    .unwrap_or_default()
}

#[tauri::command]
async fn read_photo_gps(path: String) -> Result<Option<GpsPoint>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let path_buf = PathBuf::from(&path);
        let map = exif_tool::read_meta_batch(std::slice::from_ref(&path_buf))?;
        let key = exif_tool::meta_key(&path_buf);
        Ok(map.get(&key).and_then(|m| m.gps.clone()))
    })
    .await
    .map_err(|e| format!("GPS 읽기 태스크 실패: {e}"))?
}

#[tauri::command]
async fn preview_path(app: tauri::AppHandle, path: String) -> Result<String, String> {
    let cache_dir = app
        .path()
        .app_cache_dir()
        .map_err(|e| format!("캐시 디렉터리 확인 실패: {e}"))?
        .join("previews");
    std::fs::create_dir_all(&cache_dir)
        .map_err(|e| format!("캐시 디렉터리 생성 실패: {e}"))?;

    tauri::async_runtime::spawn_blocking(move || {
        let p = PathBuf::from(&path);
        thumbs::preview_path(&p, &cache_dir)
    })
    .await
    .map_err(|e| format!("미리보기 태스크 실패: {e}"))?
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .invoke_handler(tauri::generate_handler![
            check_backend,
            import_photos,
            write_gps_batch,
            load_gpx_track,
            match_gpx,
            read_photo_gps,
            preview_path,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
