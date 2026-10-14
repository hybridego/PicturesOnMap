mod exif_tool;
mod gpx_match;
mod import;
mod thumbs;

use exif_tool::GpsPoint;
use gpx_match::{GpxTrack, MatchRequest, MatchSuggestion};
use import::PhotoInfo;
use serde::{Deserialize, Serialize};
use std::path::PathBuf;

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

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct WriteResult {
    path: String,
    ok: bool,
    error: Option<String>,
}

#[tauri::command]
fn check_backend() -> serde_json::Value {
    serde_json::json!({
        "exiftool": exif_tool::exiftool_available(),
        "version": env!("CARGO_PKG_VERSION"),
    })
}

#[tauri::command]
fn import_photos(paths: Vec<String>) -> Result<Vec<PhotoInfo>, String> {
    import::import_paths(paths)
}

#[tauri::command]
fn write_gps_batch(
    items: Vec<WriteItem>,
    preserve_mtime: Option<bool>,
) -> Result<Vec<WriteResult>, String> {
    if items.is_empty() {
        return Err("저장할 항목이 없습니다".into());
    }
    let preserve = preserve_mtime.unwrap_or(true);
    let mut results = Vec::with_capacity(items.len());
    for item in items {
        let path = PathBuf::from(&item.path);
        let res = if item.clear {
            exif_tool::clear_gps(&path, preserve)
        } else {
            match (item.lat, item.lon) {
                (Some(lat), Some(lon)) => {
                    exif_tool::write_gps(&path, lat, lon, item.direction, preserve)
                }
                _ => Err("위도/경도가 없습니다".into()),
            }
        };
        results.push(WriteResult {
            path: item.path,
            ok: res.is_ok(),
            error: res.err(),
        });
    }
    Ok(results)
}

#[tauri::command]
fn load_gpx_track(path: String) -> Result<GpxTrack, String> {
    gpx_match::load_gpx(PathBuf::from(path).as_path())
}

#[tauri::command]
fn match_gpx(
    track: GpxTrack,
    photos: Vec<MatchRequest>,
    offset_seconds: i64,
    max_gap_seconds: Option<i64>,
) -> Vec<MatchSuggestion> {
    gpx_match::match_photos(
        &track,
        &photos,
        offset_seconds,
        max_gap_seconds.unwrap_or(120),
    )
}

#[tauri::command]
fn read_photo_gps(path: String) -> Result<Option<GpsPoint>, String> {
    Ok(exif_tool::read_meta(PathBuf::from(path).as_path())?.gps)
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
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
