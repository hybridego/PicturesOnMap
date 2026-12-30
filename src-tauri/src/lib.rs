mod exif_tool;
mod gpx_match;
mod import;
mod native_meta;
mod thumbs;

use exif_tool::GpsPoint;
use gpx_match::{GpxTrack, IndexedGpxTrack, MatchOptions, MatchRequest, MatchSuggestion};
use import::PhotoInfo;
use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use std::sync::{Arc, Mutex, Once};
use std::time::{Duration, Instant};
use tauri::Manager;

struct GpxCacheState(Mutex<Option<Arc<IndexedGpxTrack>>>);

static PRUNE_CACHE_ONCE: Once = Once::new();

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct WriteItem {
    path: String,
    /// When true, strip GPS from the file instead of writing coordinates.
    #[serde(default)]
    clear: bool,
    #[serde(default)]
    direction_only: bool,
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
async fn check_backend(app: tauri::AppHandle) -> serde_json::Value {
    let cache_root = app.path().app_cache_dir().ok();
    tauri::async_runtime::spawn_blocking(move || {
        PRUNE_CACHE_ONCE.call_once(|| {
            if let Some(root) = cache_root {
                let max_age = Duration::from_secs(45 * 24 * 3600);
                thumbs::prune_cache_dir(&root.join("thumbs"), 4000, max_age);
                thumbs::prune_cache_dir(&root.join("previews"), 300, max_age);
            }
        });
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
            let should_emit = if done == 0 || done == total {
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
    app: tauri::AppHandle,
    items: Vec<WriteItem>,
    preserve_mtime: Option<bool>,
) -> Result<Vec<WriteResult>, String> {
    let app_handle = app.clone();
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
            } else if item.direction_only {
                jobs.push((
                    PathBuf::from(&item.path),
                    exif_tool::WriteOp::Direction(item.direction),
                ));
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
            let total_jobs = jobs.len();
            let mut last_emit = Instant::now() - Duration::from_millis(100);
            let batch_results =
                exif_tool::write_batch_with_progress(&jobs, preserve, |done, total| {
                    if done == total || last_emit.elapsed() >= Duration::from_millis(40) {
                        last_emit = Instant::now();
                        use tauri::Emitter;
                        let _ = app_handle.emit(
                            "save-progress",
                            serde_json::json!({
                                "done": done,
                                "total": total_jobs,
                            }),
                        );
                    }
                });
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
async fn load_gpx_track(
    state: tauri::State<'_, GpxCacheState>,
    path: String,
) -> Result<GpxTrack, String> {
    let mut track = tauri::async_runtime::spawn_blocking(move || {
        gpx_match::load_gpx(PathBuf::from(path).as_path())
    })
    .await
    .map_err(|e| format!("GPX 로드 태스크 실패: {e}"))??;

    let track_id = uuid::Uuid::new_v4().to_string();
    let indexed = Arc::new(gpx_match::index_track(track_id.clone(), &track));
    if let Ok(mut guard) = state.0.lock() {
        *guard = Some(indexed);
    }
    track.track_id = Some(track_id);
    Ok(track)
}

#[tauri::command]
async fn match_gpx(
    state: tauri::State<'_, GpxCacheState>,
    track_id: Option<String>,
    track: Option<GpxTrack>,
    photos: Vec<MatchRequest>,
    options: MatchOptions,
) -> Result<Vec<MatchSuggestion>, String> {
    let cached = track_id.and_then(|id| {
        state
            .0
            .lock()
            .ok()
            .and_then(|guard| guard.as_ref().filter(|c| c.track_id == id).cloned())
    });

    tauri::async_runtime::spawn_blocking(move || {
        if let Some(indexed) = cached {
            gpx_match::match_photos_indexed(&indexed.timed, &photos, &options)
        } else if let Some(track) = track {
            gpx_match::match_photos(&track, &photos, &options)
        } else {
            Vec::new()
        }
    })
    .await
    .map_err(|e| format!("GPX 매칭 태스크 실패: {e}"))
}

#[tauri::command]
async fn read_photo_gps(path: String) -> Result<Option<GpsPoint>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let path_buf = PathBuf::from(&path);
        let map = exif_tool::read_meta_batch_or_fallback(std::slice::from_ref(&path_buf))?;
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

fn copy_samples_to_session(
    source: &std::path::Path,
    cache_dir: &std::path::Path,
) -> Result<PathBuf, String> {
    if cache_dir.exists() {
        std::fs::remove_dir_all(cache_dir)
            .map_err(|e| format!("이전 샘플 세션 정리 실패: {e}"))?;
    }
    std::fs::create_dir_all(cache_dir)
        .map_err(|e| format!("샘플 세션 디렉터리 생성 실패: {e}"))?;

    let entries = std::fs::read_dir(source)
        .map_err(|e| format!("샘플 디렉터리 읽기 실패: {e}"))?;

    for entry in entries {
        let entry = entry.map_err(|e| format!("샘플 파일 접근 실패: {e}"))?;
        let path = entry.path();
        if path.is_file() {
            let ext = path
                .extension()
                .and_then(|s| s.to_str())
                .unwrap_or("")
                .to_ascii_lowercase();
            if matches!(ext.as_str(), "jpg" | "jpeg" | "png" | "heic" | "gpx") {
                let dest = cache_dir.join(entry.file_name());
                std::fs::copy(&path, &dest)
                    .map_err(|e| format!("샘플 파일 복사 실패: {e}"))?;
            }
        }
    }

    Ok(cache_dir.to_path_buf())
}

#[tauri::command]
async fn prepare_samples(app: tauri::AppHandle) -> Result<String, String> {
    let cache_dir = app
        .path()
        .app_cache_dir()
        .map_err(|e| format!("캐시 디렉터리 확인 실패: {e}"))?
        .join("samples-session");

    let resource_samples = app.path().resource_dir().ok().map(|p| p.join("samples"));

    tauri::async_runtime::spawn_blocking(move || {
        let mut source_dir = None;
        if let Some(res) = resource_samples {
            if res.is_dir() {
                source_dir = Some(res);
            }
        }
        #[cfg(debug_assertions)]
        if source_dir.is_none() {
            let debug_path = PathBuf::from(concat!(env!("CARGO_MANIFEST_DIR"), "/../samples"));
            if debug_path.is_dir() {
                source_dir = Some(debug_path);
            }
        }

        let source = source_dir.ok_or_else(|| "샘플 디렉터리를 찾을 수 없습니다".to_string())?;
        let session_path = copy_samples_to_session(&source, &cache_dir)?;

        session_path
            .to_str()
            .map(|s| s.to_string())
            .ok_or_else(|| "경로 변환 실패".to_string())
    })
    .await
    .map_err(|e| format!("샘플 준비 태스크 실패: {e}"))?
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .setup(|app| {
            if let Ok(res_dir) = app.path().resource_dir() {
                exif_tool::register_resource_dir(res_dir);
            }
            Ok(())
        })
        .manage(GpxCacheState(Mutex::new(None)))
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
            prepare_samples,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_copy_samples_to_session() {
        let manifest_dir = PathBuf::from(env!("CARGO_MANIFEST_DIR"));
        let source_samples = manifest_dir.join("../samples");
        assert!(source_samples.is_dir(), "samples dir should exist in repo");

        let temp_dir = std::env::temp_dir().join(format!("pom-test-samples-{}", uuid::Uuid::new_v4()));
        let res = copy_samples_to_session(&source_samples, &temp_dir);
        assert!(res.is_ok());

        let copied_files: Vec<_> = std::fs::read_dir(&temp_dir)
            .unwrap()
            .filter_map(|e| e.ok())
            .collect();
        assert!(
            copied_files.len() >= 6,
            "Expected at least 6 sample files, got {}",
            copied_files.len()
        );

        // Test wiping on second run
        let marker_file = temp_dir.join("should_be_wiped.txt");
        std::fs::write(&marker_file, "extra").unwrap();
        assert!(marker_file.exists());

        let res2 = copy_samples_to_session(&source_samples, &temp_dir);
        assert!(res2.is_ok());
        assert!(!marker_file.exists(), "Previous session files should be wiped");

        let _ = std::fs::remove_dir_all(&temp_dir);
    }
}
