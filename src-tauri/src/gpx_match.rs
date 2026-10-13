//! 3차: GPX time-match. Basic working matcher — load track, match by DateTimeOriginal.

use crate::exif_tool::GpsPoint;
use chrono::{NaiveDateTime, TimeZone, Utc};
use gpx::read;
use serde::{Deserialize, Serialize};
use std::fs::File;
use std::io::BufReader;
use std::path::Path;
use time::OffsetDateTime;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TrackPoint {
    pub lat: f64,
    pub lon: f64,
    pub time_unix: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GpxTrack {
    pub name: Option<String>,
    pub points: Vec<TrackPoint>,
    pub point_count: usize,
    pub timed_count: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MatchRequest {
    pub photo_id: String,
    pub taken_at: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MatchSuggestion {
    pub photo_id: String,
    pub gps: Option<GpsPoint>,
    pub matched: bool,
    pub message: Option<String>,
}

fn parse_exif_time(s: &str) -> Option<i64> {
    // ExifTool often: "2024:05:12 14:30:00" or with timezone suffix
    let parts: Vec<&str> = s.trim().split_whitespace().collect();
    if parts.len() < 2 {
        return None;
    }
    let date = parts[0].replace(':', "-");
    let time_part = parts[1];
    let time_only = time_part
        .split(['+', '-'])
        .next()
        .unwrap_or(time_part);
    let composed = format!("{date} {time_only}");
    let naive = NaiveDateTime::parse_from_str(&composed, "%Y-%m-%d %H:%M:%S").ok()?;
    Some(Utc.from_utc_datetime(&naive).timestamp())
}

pub fn load_gpx(path: &Path) -> Result<GpxTrack, String> {
    let file = File::open(path).map_err(|e| format!("GPX 열기 실패: {e}"))?;
    let reader = BufReader::new(file);
    let gpx = read(reader).map_err(|e| format!("GPX 파싱 실패: {e}"))?;

    let name = gpx.tracks.first().and_then(|t| t.name.clone());
    let mut points = Vec::new();

    for track in gpx.tracks {
        for seg in track.segments {
            for pt in seg.points {
                let (lat, lon) = (pt.point().y(), pt.point().x());
                let time_unix = pt.time.map(|t| {
                    let odt: OffsetDateTime = t.into();
                    odt.unix_timestamp()
                });
                points.push(TrackPoint {
                    lat,
                    lon,
                    time_unix,
                });
            }
        }
    }

    let timed_count = points.iter().filter(|p| p.time_unix.is_some()).count();
    let point_count = points.len();
    if point_count == 0 {
        return Err("GPX에 트랙 포인트가 없습니다".into());
    }

    Ok(GpxTrack {
        name,
        points,
        point_count,
        timed_count,
    })
}

pub fn match_photos(
    track: &GpxTrack,
    requests: &[MatchRequest],
    offset_seconds: i64,
    max_gap_seconds: i64,
) -> Vec<MatchSuggestion> {
    let timed: Vec<&TrackPoint> = track
        .points
        .iter()
        .filter(|p| p.time_unix.is_some())
        .collect();

    requests
        .iter()
        .map(|req| {
            let Some(taken) = req.taken_at.as_deref().and_then(parse_exif_time) else {
                return MatchSuggestion {
                    photo_id: req.photo_id.clone(),
                    gps: None,
                    matched: false,
                    message: Some("촬영 시각 없음".into()),
                };
            };
            let target = taken + offset_seconds;

            let mut best: Option<(&TrackPoint, i64)> = None;
            for pt in &timed {
                let t = pt.time_unix.unwrap();
                let gap = (t - target).abs();
                if gap <= max_gap_seconds && best.map(|(_, g)| gap < g).unwrap_or(true) {
                    best = Some((pt, gap));
                }
            }

            match best {
                Some((pt, _)) => MatchSuggestion {
                    photo_id: req.photo_id.clone(),
                    gps: Some(GpsPoint {
                        lat: pt.lat,
                        lon: pt.lon,
                    }),
                    matched: true,
                    message: None,
                },
                None => MatchSuggestion {
                    photo_id: req.photo_id.clone(),
                    gps: None,
                    matched: false,
                    message: Some("허용 시간 내 트랙 포인트 없음".into()),
                },
            }
        })
        .collect()
}
