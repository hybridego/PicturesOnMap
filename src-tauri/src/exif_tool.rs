use serde::{Deserialize, Serialize};
use std::path::Path;
use std::process::Command;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GpsPoint {
    pub lat: f64,
    pub lon: f64,
}

#[derive(Debug, Deserialize)]
struct ExifToolRow {
    #[serde(rename = "SourceFile")]
    source_file: Option<String>,
    #[serde(rename = "GPSLatitude")]
    gps_latitude: Option<f64>,
    #[serde(rename = "GPSLongitude")]
    gps_longitude: Option<f64>,
    #[serde(rename = "DateTimeOriginal")]
    date_time_original: Option<String>,
    #[serde(rename = "CreateDate")]
    create_date: Option<String>,
    #[serde(rename = "FileModifyDate")]
    file_modify_date: Option<String>,
    #[serde(rename = "Error")]
    error: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct ExifMeta {
    pub gps: Option<GpsPoint>,
    pub taken_at: Option<String>,
}

pub fn exiftool_available() -> bool {
    Command::new("exiftool")
        .arg("-ver")
        .output()
        .map(|o| o.status.success())
        .unwrap_or(false)
}

pub fn read_meta(path: &Path) -> Result<ExifMeta, String> {
    let output = Command::new("exiftool")
        .args([
            "-n",
            "-json",
            "-GPSLatitude",
            "-GPSLongitude",
            "-DateTimeOriginal",
            "-CreateDate",
            "-FileModifyDate",
        ])
        .arg(path)
        .output()
        .map_err(|e| format!("exiftool 실행 실패: {e}"))?;

    if !output.status.success() {
        let err = String::from_utf8_lossy(&output.stderr);
        return Err(format!("exiftool 읽기 실패: {err}"));
    }

    let rows: Vec<ExifToolRow> = serde_json::from_slice(&output.stdout)
        .map_err(|e| format!("exiftool JSON 파싱 실패: {e}"))?;
    let row = rows
        .into_iter()
        .next()
        .ok_or_else(|| "exiftool 결과 없음".to_string())?;

    if let Some(err) = row.error {
        return Err(err);
    }

    let gps = match (row.gps_latitude, row.gps_longitude) {
        (Some(lat), Some(lon)) if lat.abs() <= 90.0 && lon.abs() <= 180.0 => {
            Some(GpsPoint { lat, lon })
        }
        _ => None,
    };

    let taken_at = row
        .date_time_original
        .or(row.create_date)
        .or(row.file_modify_date);

    let _ = row.source_file;
    Ok(ExifMeta { gps, taken_at })
}

pub fn write_gps(path: &Path, lat: f64, lon: f64) -> Result<(), String> {
    if !(lat.abs() <= 90.0 && lon.abs() <= 180.0) {
        return Err("위도/경도 범위가 올바르지 않습니다".into());
    }

    let lat_ref = if lat >= 0.0 { "N" } else { "S" };
    let lon_ref = if lon >= 0.0 { "E" } else { "W" };
    let lat_abs = lat.abs().to_string();
    let lon_abs = lon.abs().to_string();

    let output = Command::new("exiftool")
        .args([
            "-overwrite_original",
            &format!("-GPSLatitude={lat_abs}"),
            &format!("-GPSLatitudeRef={lat_ref}"),
            &format!("-GPSLongitude={lon_abs}"),
            &format!("-GPSLongitudeRef={lon_ref}"),
            "-GPSAltitude=",
            "-GPSAltitudeRef=",
        ])
        .arg(path)
        .output()
        .map_err(|e| format!("exiftool 실행 실패: {e}"))?;

    if !output.status.success() {
        let err = String::from_utf8_lossy(&output.stderr);
        return Err(format!("EXIF 쓰기 실패: {err}"));
    }

    let stderr = String::from_utf8_lossy(&output.stderr);
    if stderr.to_lowercase().contains("error") {
        return Err(format!("EXIF 쓰기 경고/오류: {stderr}"));
    }

    Ok(())
}
