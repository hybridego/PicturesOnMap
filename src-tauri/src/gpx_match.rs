//! 3차: GPX time-match.
//! Load track, parse Exif/camera times with timezone and clock shift,
//! match by bracketing linear interpolation or nearest track point.

use crate::exif_tool::GpsPoint;
use chrono::{FixedOffset, NaiveDateTime, TimeZone, Utc};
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
    #[serde(default)]
    pub track_id: Option<String>,
    pub name: Option<String>,
    pub points: Vec<TrackPoint>,
    #[serde(default)]
    pub segments: Vec<Vec<GpsPoint>>,
    pub point_count: usize,
    pub timed_count: usize,
    pub start_unix: Option<i64>,
    pub end_unix: Option<i64>,
}

#[derive(Debug, Clone)]
pub struct TimedTrackPoint {
    pub lat: f64,
    pub lon: f64,
    pub time_unix: i64,
}

#[derive(Debug, Clone)]
pub struct IndexedGpxTrack {
    pub track_id: String,
    pub timed: Vec<TimedTrackPoint>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MatchRequest {
    pub photo_id: String,
    pub taken_at: Option<String>,
    pub taken_offset: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MatchOptions {
    pub default_offset_minutes: i32,
    pub clock_shift_seconds: i64,
    pub max_gap_seconds: i64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MatchSuggestion {
    pub photo_id: String,
    pub gps: Option<GpsPoint>,
    pub matched: bool,
    pub message: Option<String>,
    pub method: Option<String>,
    pub delta_seconds: Option<i64>,
}

/// Parse offset string (e.g. "+09:00", "-03:30", "Z", "+0545", "-05") into seconds.
pub fn parse_offset_seconds(s: &str) -> Option<i32> {
    let s = s.trim();
    if s.is_empty() {
        return None;
    }
    if s.eq_ignore_ascii_case("Z") {
        return Some(0);
    }
    let (sign, rest) = if let Some(stripped) = s.strip_prefix('+') {
        (1, stripped)
    } else {
        let stripped = s.strip_prefix('-')?;
        (-1, stripped)
    };
    if !rest.bytes().all(|b| b.is_ascii_digit() || b == b':') {
        return None;
    }
    let parts: Vec<&str> = rest.split(':').collect();
    let (hours, minutes) = match parts.as_slice() {
        [h, m] if h.len() <= 2 && m.len() == 2 => (h.parse::<i32>().ok()?, m.parse::<i32>().ok()?),
        [hm] if hm.len() == 4 => {
            (hm[0..2].parse::<i32>().ok()?, hm[2..4].parse::<i32>().ok()?)
        }
        [h] if h.len() <= 2 => (h.parse::<i32>().ok()?, 0),
        _ => return None,
    };
    if hours >= 24 || minutes >= 60 {
        return None;
    }
    Some(sign * (hours * 3600 + minutes * 60))
}

/// Parse photo wall-clock timestamp and offset to UTC unix seconds:
/// Photo UTC = parse(taken_at as naive local) - (taken_offset if present else default_offset_minutes) + clock_shift_seconds.
pub fn parse_photo_utc(
    taken_at: &str,
    taken_offset: Option<&str>,
    options: &MatchOptions,
) -> Option<i64> {
    let s = taken_at.trim().replace('T', " ");
    let parts: Vec<&str> = s.split_whitespace().collect();
    if parts.len() < 2 {
        return None;
    }
    let date_part = parts[0].replace(':', "-");
    let time_raw = parts[1];
    let time_no_tz = time_raw.split(['+', '-', 'Z', 'z']).next().unwrap_or(time_raw);
    let time_clean = time_no_tz.split('.').next().unwrap_or(time_no_tz);
    let composed = format!("{date_part} {time_clean}");
    let naive = NaiveDateTime::parse_from_str(&composed, "%Y-%m-%d %H:%M:%S").ok()?;

    let offset_seconds = match taken_offset.and_then(parse_offset_seconds) {
        Some(sec) => sec,
        None => options.default_offset_minutes.checked_mul(60)?,
    };

    let offset = FixedOffset::east_opt(offset_seconds)?;
    let local_dt = offset.from_local_datetime(&naive).single()?;
    let utc_timestamp = local_dt.with_timezone(&Utc).timestamp();

    utc_timestamp.checked_add(options.clock_shift_seconds)
}

fn valid_track_coord(lat: f64, lon: f64) -> bool {
    lat.is_finite() && lon.is_finite() && lat.abs() <= 90.0 && lon.abs() <= 180.0
}

pub fn load_gpx(path: &Path) -> Result<GpxTrack, String> {
    let file = File::open(path).map_err(|e| format!("GPX 열기 실패: {e}"))?;
    let reader = BufReader::new(file);
    let gpx = read(reader).map_err(|e| format!("GPX 파싱 실패: {e}"))?;

    let mut name = gpx.tracks.first().and_then(|t| t.name.clone());
    let mut points = Vec::new();
    let mut segments: Vec<Vec<GpsPoint>> = Vec::new();

    for track in gpx.tracks {
        for seg in track.segments {
            let mut seg_pts = Vec::with_capacity(seg.points.len());
            for pt in seg.points {
                let (lat, lon) = (pt.point().y(), pt.point().x());
                if !valid_track_coord(lat, lon) {
                    continue;
                }
                let time_unix = pt.time.map(|t| {
                    let odt: OffsetDateTime = t.into();
                    odt.unix_timestamp()
                });
                points.push(TrackPoint {
                    lat,
                    lon,
                    time_unix,
                });
                seg_pts.push(GpsPoint { lat, lon });
            }
            if !seg_pts.is_empty() {
                segments.push(seg_pts);
            }
        }
    }

    if points.is_empty() {
        if name.is_none() {
            name = gpx.routes.first().and_then(|r| r.name.clone());
        }
        for route in gpx.routes {
            let mut seg_pts = Vec::with_capacity(route.points.len());
            for pt in route.points {
                let (lat, lon) = (pt.point().y(), pt.point().x());
                if !valid_track_coord(lat, lon) {
                    continue;
                }
                let time_unix = pt.time.map(|t| {
                    let odt: OffsetDateTime = t.into();
                    odt.unix_timestamp()
                });
                points.push(TrackPoint {
                    lat,
                    lon,
                    time_unix,
                });
                seg_pts.push(GpsPoint { lat, lon });
            }
            if !seg_pts.is_empty() {
                segments.push(seg_pts);
            }
        }
    }

    if name.is_none() {
        name = gpx.metadata.and_then(|m| m.name);
    }

    let timed_count = points.iter().filter(|p| p.time_unix.is_some()).count();
    let point_count = points.len();
    if point_count == 0 {
        return Err("GPX에 트랙 포인트가 없습니다".into());
    }

    let start_unix = points.iter().filter_map(|p| p.time_unix).min();
    let end_unix = points.iter().filter_map(|p| p.time_unix).max();

    Ok(GpxTrack {
        track_id: None,
        name,
        points,
        segments,
        point_count,
        timed_count,
        start_unix,
        end_unix,
    })
}

pub fn index_track(track_id: String, track: &GpxTrack) -> IndexedGpxTrack {
    let mut timed: Vec<TimedTrackPoint> = track
        .points
        .iter()
        .filter(|p| valid_track_coord(p.lat, p.lon))
        .filter_map(|p| {
            p.time_unix.map(|t| TimedTrackPoint {
                lat: p.lat,
                lon: p.lon,
                time_unix: t,
            })
        })
        .collect();
    timed.sort_by_key(|p| p.time_unix);
    IndexedGpxTrack { track_id, timed }
}

pub fn match_photos_indexed(
    timed: &[TimedTrackPoint],
    photos: &[MatchRequest],
    options: &MatchOptions,
) -> Vec<MatchSuggestion> {
    photos
        .iter()
        .map(|req| {
            let Some(taken_str) = req.taken_at.as_deref() else {
                return MatchSuggestion {
                    photo_id: req.photo_id.clone(),
                    gps: None,
                    matched: false,
                    message: Some("촬영 시각 없음".into()),
                    method: None,
                    delta_seconds: None,
                };
            };

            let Some(target_utc) =
                parse_photo_utc(taken_str, req.taken_offset.as_deref(), options)
            else {
                return MatchSuggestion {
                    photo_id: req.photo_id.clone(),
                    gps: None,
                    matched: false,
                    message: Some("촬영 시각 없음".into()),
                    method: None,
                    delta_seconds: None,
                };
            };

            if timed.is_empty() {
                return MatchSuggestion {
                    photo_id: req.photo_id.clone(),
                    gps: None,
                    matched: false,
                    message: Some("트랙 범위 밖".into()),
                    method: None,
                    delta_seconds: None,
                };
            }

            let max_gap = options.max_gap_seconds.max(0);
            let first_t = timed[0].time_unix;
            let last_t = timed.last().unwrap().time_unix;

            // Before first track point
            if target_utc < first_t {
                let delta = first_t - target_utc;
                if delta <= max_gap {
                    return MatchSuggestion {
                        photo_id: req.photo_id.clone(),
                        gps: Some(GpsPoint {
                            lat: timed[0].lat,
                            lon: timed[0].lon,
                        }),
                        matched: true,
                        message: None,
                        method: Some("nearest".into()),
                        delta_seconds: Some(delta),
                    };
                } else {
                    return MatchSuggestion {
                        photo_id: req.photo_id.clone(),
                        gps: None,
                        matched: false,
                        message: Some("트랙 범위 밖".into()),
                        method: None,
                        delta_seconds: None,
                    };
                }
            }

            // After last track point
            if target_utc > last_t {
                let delta = target_utc - last_t;
                let last_pt = timed.last().unwrap();
                if delta <= max_gap {
                    return MatchSuggestion {
                        photo_id: req.photo_id.clone(),
                        gps: Some(GpsPoint {
                            lat: last_pt.lat,
                            lon: last_pt.lon,
                        }),
                        matched: true,
                        message: None,
                        method: Some("nearest".into()),
                        delta_seconds: Some(delta),
                    };
                } else {
                    return MatchSuggestion {
                        photo_id: req.photo_id.clone(),
                        gps: None,
                        matched: false,
                        message: Some("트랙 범위 밖".into()),
                        method: None,
                        delta_seconds: None,
                    };
                }
            }

            // Single timed point exactly at target
            if timed.len() == 1 {
                return MatchSuggestion {
                    photo_id: req.photo_id.clone(),
                    gps: Some(GpsPoint {
                        lat: timed[0].lat,
                        lon: timed[0].lon,
                    }),
                    matched: true,
                    message: None,
                    method: Some("nearest".into()),
                    delta_seconds: Some(0),
                };
            }

            // Inside track range [first_t, last_t]
            let idx = timed.partition_point(|p| p.time_unix <= target_utc);
            let (i, j) = if idx >= timed.len() {
                (timed.len() - 2, timed.len() - 1)
            } else if idx == 0 {
                (0, 1)
            } else {
                (idx - 1, idx)
            };

            let p0 = &timed[i];
            let p1 = &timed[j];
            let t0 = p0.time_unix;
            let t1 = p1.time_unix;

            if (t1 - t0) <= max_gap {
                let span = (t1 - t0) as f64;
                let u = if span == 0.0 {
                    0.0
                } else {
                    (target_utc - t0) as f64 / span
                };
                let lat = p0.lat + (p1.lat - p0.lat) * u;
                // Follow the short arc across the antimeridian.
                let delta_lon = (p1.lon - p0.lon + 180.0).rem_euclid(360.0) - 180.0;
                let lon = (p0.lon + delta_lon * u + 180.0).rem_euclid(360.0) - 180.0;
                let delta = (target_utc - t0).abs().min((t1 - target_utc).abs());
                MatchSuggestion {
                    photo_id: req.photo_id.clone(),
                    gps: Some(GpsPoint { lat, lon }),
                    matched: true,
                    message: None,
                    method: Some("interpolate".into()),
                    delta_seconds: Some(delta),
                }
            } else {
                let d0 = (target_utc - t0).abs();
                let d1 = (t1 - target_utc).abs();
                let (near_pt, near_dist) = if d0 <= d1 { (p0, d0) } else { (p1, d1) };
                if near_dist <= max_gap {
                    MatchSuggestion {
                        photo_id: req.photo_id.clone(),
                        gps: Some(GpsPoint {
                            lat: near_pt.lat,
                            lon: near_pt.lon,
                        }),
                        matched: true,
                        message: None,
                        method: Some("nearest".into()),
                        delta_seconds: Some(near_dist),
                    }
                } else {
                    MatchSuggestion {
                        photo_id: req.photo_id.clone(),
                        gps: None,
                        matched: false,
                        message: Some("트랙 공백 구간".into()),
                        method: None,
                        delta_seconds: None,
                    }
                }
            }
        })
        .collect()
}

pub fn match_photos(
    track: &GpxTrack,
    photos: &[MatchRequest],
    options: &MatchOptions,
) -> Vec<MatchSuggestion> {
    let indexed = index_track(String::new(), track);
    match_photos_indexed(&indexed.timed, photos, options)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn make_track(pts: Vec<(f64, f64, i64)>) -> GpxTrack {
        let points: Vec<TrackPoint> = pts
            .iter()
            .map(|&(lat, lon, t)| TrackPoint {
                lat,
                lon,
                time_unix: Some(t),
            })
            .collect();
        let segments = if points.is_empty() {
            Vec::new()
        } else {
            vec![points
                .iter()
                .map(|p| GpsPoint {
                    lat: p.lat,
                    lon: p.lon,
                })
                .collect()]
        };
        let point_count = points.len();
        let timed_count = point_count;
        let start_unix = points.first().and_then(|p| p.time_unix);
        let end_unix = points.last().and_then(|p| p.time_unix);
        GpxTrack {
            track_id: None,
            name: Some("test_track".into()),
            points,
            segments,
            point_count,
            timed_count,
            start_unix,
            end_unix,
        }
    }

    #[test]
    fn test_single_point_track_exact_time_no_panic() {
        // 2024-05-12 05:30:00 UTC == 14:30:00 +09:00
        let t = Utc
            .with_ymd_and_hms(2024, 5, 12, 5, 30, 0)
            .single()
            .unwrap()
            .timestamp();
        let track = make_track(vec![(37.5, 127.0, t)]);
        let req = MatchRequest {
            photo_id: "p".into(),
            taken_at: Some("2024:05:12 14:30:00".into()),
            taken_offset: Some("+09:00".into()),
        };
        let options = MatchOptions {
            default_offset_minutes: 0,
            clock_shift_seconds: 0,
            max_gap_seconds: 300,
        };
        let res = match_photos(&track, &[req], &options);
        assert!(res[0].matched);
        assert_eq!(res[0].delta_seconds, Some(0));
    }

    #[test]
    fn test_interpolation_midpoint() {
        let track = make_track(vec![
            (37.0, 127.0, 1000),
            (38.0, 128.0, 1100),
        ]);
        let requests = vec![MatchRequest {
            photo_id: "p1".into(),
            taken_at: Some("1970:01:01 00:17:30".into()), // 1050 unix sec in UTC
            taken_offset: Some("Z".into()),
        }];
        let options = MatchOptions {
            default_offset_minutes: 0,
            clock_shift_seconds: 0,
            max_gap_seconds: 200,
        };
        let suggestions = match_photos(&track, &requests, &options);
        assert_eq!(suggestions.len(), 1);
        let s = &suggestions[0];
        assert!(s.matched);
        assert_eq!(s.method.as_deref(), Some("interpolate"));
        assert_eq!(s.delta_seconds, Some(50));
        let gps = s.gps.as_ref().unwrap();
        assert!((gps.lat - 37.5).abs() < 1e-6);
        assert!((gps.lon - 127.5).abs() < 1e-6);

        let crossing = make_track(vec![(37.0, 179.0, 1000), (38.0, -179.0, 1100)]);
        let res = match_photos(&crossing, &requests, &options);
        assert_eq!(res[0].gps.as_ref().unwrap().lon.abs(), 180.0);
    }

    #[test]
    fn test_nearest_at_edge_within_gap() {
        let track = make_track(vec![
            (37.0, 127.0, 1000),
            (38.0, 128.0, 1100),
        ]);
        let requests = vec![
            MatchRequest {
                photo_id: "before".into(),
                taken_at: Some("1970:01:01 00:16:00".into()), // 960s (40s before 1000)
                taken_offset: Some("+00:00".into()),
            },
            MatchRequest {
                photo_id: "after".into(),
                taken_at: Some("1970:01:01 00:19:00".into()), // 1140s (40s after 1100)
                taken_offset: Some("+00:00".into()),
            },
        ];
        let options = MatchOptions {
            default_offset_minutes: 0,
            clock_shift_seconds: 0,
            max_gap_seconds: 60,
        };
        let suggestions = match_photos(&track, &requests, &options);
        assert_eq!(suggestions.len(), 2);

        assert!(suggestions[0].matched);
        assert_eq!(suggestions[0].method.as_deref(), Some("nearest"));
        assert_eq!(suggestions[0].delta_seconds, Some(40));
        assert_eq!(suggestions[0].gps.as_ref().unwrap().lat, 37.0);

        assert!(suggestions[1].matched);
        assert_eq!(suggestions[1].method.as_deref(), Some("nearest"));
        assert_eq!(suggestions[1].delta_seconds, Some(40));
        assert_eq!(suggestions[1].gps.as_ref().unwrap().lat, 38.0);
    }

    #[test]
    fn test_out_of_range() {
        let track = make_track(vec![
            (37.0, 127.0, 1000),
            (38.0, 128.0, 1100),
        ]);
        let requests = vec![
            MatchRequest {
                photo_id: "way_before".into(),
                taken_at: Some("1970:01:01 00:10:00".into()), // 600s (400s before 1000)
                taken_offset: Some("Z".into()),
            },
            MatchRequest {
                photo_id: "way_after".into(),
                taken_at: Some("1970:01:01 00:30:00".into()), // 1800s (700s after 1100)
                taken_offset: Some("Z".into()),
            },
        ];
        let options = MatchOptions {
            default_offset_minutes: 0,
            clock_shift_seconds: 0,
            max_gap_seconds: 60,
        };
        let suggestions = match_photos(&track, &requests, &options);
        assert_eq!(suggestions.len(), 2);
        assert!(!suggestions[0].matched);
        assert_eq!(suggestions[0].message.as_deref(), Some("트랙 범위 밖"));
        assert!(!suggestions[1].matched);
        assert_eq!(suggestions[1].message.as_deref(), Some("트랙 범위 밖"));
    }

    #[test]
    fn test_gap_too_big() {
        // Track with a 1000-second gap: 1000 to 2000
        let track = make_track(vec![
            (37.0, 127.0, 1000),
            (38.0, 128.0, 2000),
        ]);
        let requests = vec![
            MatchRequest {
                photo_id: "in_blank_gap".into(),
                taken_at: Some("1970:01:01 00:25:00".into()), // 1500s (distance 500s > max_gap 100s)
                taken_offset: Some("Z".into()),
            },
            MatchRequest {
                photo_id: "near_p0".into(),
                taken_at: Some("1970:01:01 00:17:30".into()), // 1050s (distance 50s <= max_gap 100s)
                taken_offset: Some("Z".into()),
            },
        ];
        let options = MatchOptions {
            default_offset_minutes: 0,
            clock_shift_seconds: 0,
            max_gap_seconds: 100,
        };
        let suggestions = match_photos(&track, &requests, &options);
        assert_eq!(suggestions.len(), 2);

        // 1500 is inside range [1000, 2000], but gap 1000 > max_gap, and nearest is 500 > max_gap
        assert!(!suggestions[0].matched);
        assert_eq!(suggestions[0].message.as_deref(), Some("트랙 공백 구간"));

        // 1050 is inside range, gap is > max_gap, but nearest point (1000) is within 50s <= 100s
        assert!(suggestions[1].matched);
        assert_eq!(suggestions[1].method.as_deref(), Some("nearest"));
        assert_eq!(suggestions[1].delta_seconds, Some(50));
        assert_eq!(suggestions[1].gps.as_ref().unwrap().lat, 37.0);
    }

    #[test]
    fn test_file_offset_overrides_default_offset() {
        // Track has point at 05:00:00 UTC (18000s)
        let track = make_track(vec![(37.5, 127.5, 18000)]);
        let requests = vec![MatchRequest {
            photo_id: "p1".into(),
            taken_at: Some("1970:01:01 14:00:00".into()),
            taken_offset: Some("+09:00".into()), // 14:00 +09:00 is 05:00 UTC
        }];
        let options = MatchOptions {
            default_offset_minutes: 0, // Default offset is 0, but file offset +09:00 overrides it!
            clock_shift_seconds: 0,
            max_gap_seconds: 60,
        };
        let suggestions = match_photos(&track, &requests, &options);
        assert_eq!(suggestions.len(), 1);
        assert!(suggestions[0].matched);
        assert_eq!(suggestions[0].delta_seconds, Some(0));
    }

    #[test]
    fn test_default_offset_applied_when_file_has_none() {
        // Track has point at 05:00:00 UTC (18000s)
        let track = make_track(vec![(37.5, 127.5, 18000)]);
        let requests = vec![MatchRequest {
            photo_id: "p1".into(),
            taken_at: Some("1970:01:01 14:00:00".into()),
            taken_offset: None, // No file offset
        }];
        let options = MatchOptions {
            default_offset_minutes: 540, // +09:00 in minutes
            clock_shift_seconds: 0,
            max_gap_seconds: 60,
        };
        let suggestions = match_photos(&track, &requests, &options);
        assert_eq!(suggestions.len(), 1);
        assert!(suggestions[0].matched);
        assert_eq!(suggestions[0].delta_seconds, Some(0));
    }

    #[test]
    fn test_clock_shift() {
        // Track has point at 18030s UTC
        let track = make_track(vec![(37.5, 127.5, 18030)]);
        let requests = vec![MatchRequest {
            photo_id: "p1".into(),
            taken_at: Some("1970:01:01 05:00:00".into()), // 18000s UTC
            taken_offset: Some("Z".into()),
        }];
        let options = MatchOptions {
            default_offset_minutes: 0,
            clock_shift_seconds: 30, // Shift photo by +30 seconds
            max_gap_seconds: 10,
        };
        let suggestions = match_photos(&track, &requests, &options);
        assert_eq!(suggestions.len(), 1);
        assert!(suggestions[0].matched);
        assert_eq!(suggestions[0].delta_seconds, Some(0));
    }

    #[test]
    fn test_z_offset() {
        // Track has point at 05:00:00 UTC (18000s)
        let track = make_track(vec![(37.5, 127.5, 18000)]);
        let requests = vec![MatchRequest {
            photo_id: "p1".into(),
            taken_at: Some("1970:01:01 05:00:00".into()),
            taken_offset: Some("Z".into()),
        }];
        let options = MatchOptions {
            default_offset_minutes: 540, // Should be ignored because "Z" is present
            clock_shift_seconds: 0,
            max_gap_seconds: 60,
        };
        let suggestions = match_photos(&track, &requests, &options);
        assert_eq!(suggestions.len(), 1);
        assert!(suggestions[0].matched);
        assert_eq!(suggestions[0].delta_seconds, Some(0));
    }

    #[test]
    fn test_no_time() {
        let track = make_track(vec![(37.5, 127.5, 18000)]);
        let requests = vec![
            MatchRequest {
                photo_id: "none".into(),
                taken_at: None,
                taken_offset: None,
            },
            MatchRequest {
                photo_id: "bad".into(),
                taken_at: Some("invalid-date".into()),
                taken_offset: None,
            },
        ];
        let options = MatchOptions {
            default_offset_minutes: 0,
            clock_shift_seconds: 0,
            max_gap_seconds: 60,
        };
        let suggestions = match_photos(&track, &requests, &options);
        assert_eq!(suggestions.len(), 2);
        assert!(!suggestions[0].matched);
        assert_eq!(suggestions[0].message.as_deref(), Some("촬영 시각 없음"));
        assert!(!suggestions[1].matched);
        assert_eq!(suggestions[1].message.as_deref(), Some("촬영 시각 없음"));
    }

    #[test]
    fn test_load_gpx_multi_segments_and_indexed_match() {
        let temp_dir =
            std::env::temp_dir().join(format!("pom_gpx_seg_{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&temp_dir).unwrap();
        let gpx_path = temp_dir.join("multi.gpx");
        let gpx_xml = r#"<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="test" xmlns="http://www.topografix.com/GPX/1/1">
  <trk>
    <name>Multi Seg</name>
    <trkseg>
      <trkpt lat="37.5000" lon="127.0000"><time>2024-05-12T00:00:00Z</time></trkpt>
      <trkpt lat="37.5100" lon="127.0100"><time>2024-05-12T00:01:00Z</time></trkpt>
    </trkseg>
    <trkseg>
      <trkpt lat="37.6000" lon="127.1000"><time>2024-05-12T01:00:00Z</time></trkpt>
      <trkpt lat="37.6100" lon="127.1100"><time>2024-05-12T01:01:00Z</time></trkpt>
    </trkseg>
  </trk>
</gpx>"#;
        std::fs::write(&gpx_path, gpx_xml).unwrap();

        let track = load_gpx(&gpx_path).unwrap();
        assert_eq!(track.segments.len(), 2);
        assert_eq!(track.segments[0].len(), 2);
        assert_eq!(track.segments[1].len(), 2);
        assert_eq!(track.point_count, 4);

        let indexed = index_track("t1".into(), &track);
        let reqs = vec![MatchRequest {
            photo_id: "p1".into(),
            taken_at: Some("2024:05:12 00:00:30".into()),
            taken_offset: Some("Z".into()),
        }];
        let opts = MatchOptions {
            default_offset_minutes: 0,
            clock_shift_seconds: 0,
            max_gap_seconds: 120,
        };
        let res_direct = match_photos(&track, &reqs, &opts);
        let res_indexed = match_photos_indexed(&indexed.timed, &reqs, &opts);
        assert_eq!(res_direct.len(), 1);
        assert_eq!(res_indexed.len(), 1);
        assert!(res_indexed[0].matched);
        let g1 = res_direct[0].gps.as_ref().unwrap();
        let g2 = res_indexed[0].gps.as_ref().unwrap();
        assert!((g1.lat - g2.lat).abs() < 1e-9);
        assert!((g1.lon - g2.lon).abs() < 1e-9);

        let _ = std::fs::remove_dir_all(&temp_dir);
    }

    #[test]
    fn test_load_gpx_rejects_out_of_range_and_index_filters_invalid_coords() {
        let temp_dir =
            std::env::temp_dir().join(format!("pom_gpx_bad_{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&temp_dir).unwrap();
        let gpx_path = temp_dir.join("bad.gpx");
        let gpx_xml = r#"<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="test" xmlns="http://www.topografix.com/GPX/1/1">
  <trk>
    <trkseg>
      <trkpt lat="95.0" lon="127.0"><time>2024-05-12T00:00:00Z</time></trkpt>
    </trkseg>
  </trk>
</gpx>"#;
        std::fs::write(&gpx_path, gpx_xml).unwrap();
        assert!(load_gpx(&gpx_path).is_err());

        // Programmatic tracks with corrupt coords are also filtered before matching.
        let track = make_track(vec![
            (f64::NAN, 127.0, 1000),
            (95.0, 127.0, 1010),
            (37.5, 127.0, 1020),
            (37.5, 220.0, 1030),
        ]);
        let indexed = index_track("bad".into(), &track);
        assert_eq!(indexed.timed.len(), 1);
        assert_eq!(indexed.timed[0].lat, 37.5);
        assert_eq!(indexed.timed[0].lon, 127.0);

        let _ = std::fs::remove_dir_all(&temp_dir);
    }
}
