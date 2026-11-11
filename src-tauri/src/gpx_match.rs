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
    pub name: Option<String>,
    pub points: Vec<TrackPoint>,
    pub point_count: usize,
    pub timed_count: usize,
    pub start_unix: Option<i64>,
    pub end_unix: Option<i64>,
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
    let parts: Vec<&str> = rest.split(':').collect();
    let (hours, minutes) = match parts.as_slice() {
        [h, m] => (h.parse::<i32>().ok()?, m.parse::<i32>().ok()?),
        [hm] if hm.len() == 4 => {
            (hm[0..2].parse::<i32>().ok()?, hm[2..4].parse::<i32>().ok()?)
        }
        [h] if h.len() <= 2 => (h.parse::<i32>().ok()?, 0),
        _ => return None,
    };
    if hours > 24 || minutes >= 60 {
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

    Some(utc_timestamp + options.clock_shift_seconds)
}

pub fn load_gpx(path: &Path) -> Result<GpxTrack, String> {
    let file = File::open(path).map_err(|e| format!("GPX 열기 실패: {e}"))?;
    let reader = BufReader::new(file);
    let gpx = read(reader).map_err(|e| format!("GPX 파싱 실패: {e}"))?;

    let mut name = gpx.tracks.first().and_then(|t| t.name.clone());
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

    if points.is_empty() {
        if name.is_none() {
            name = gpx.routes.first().and_then(|r| r.name.clone());
        }
        for route in gpx.routes {
            for pt in route.points {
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
        name,
        points,
        point_count,
        timed_count,
        start_unix,
        end_unix,
    })
}

pub fn match_photos(
    track: &GpxTrack,
    photos: &[MatchRequest],
    options: &MatchOptions,
) -> Vec<MatchSuggestion> {
    let mut timed: Vec<&TrackPoint> = track
        .points
        .iter()
        .filter(|p| p.time_unix.is_some())
        .collect();

    timed.sort_by_key(|p| p.time_unix.unwrap());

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
            let first_t = timed[0].time_unix.unwrap();
            let last_t = timed.last().unwrap().time_unix.unwrap();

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
            if timed.len() == 1 {
                // Single timed point and target == its time (range checks above).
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
            let idx = timed.partition_point(|p| p.time_unix.unwrap() <= target_utc);
            let (i, j) = if idx >= timed.len() {
                (timed.len() - 2, timed.len() - 1)
            } else if idx == 0 {
                (0, 1)
            } else {
                (idx - 1, idx)
            };

            let p0 = timed[i];
            let p1 = timed[j];
            let t0 = p0.time_unix.unwrap();
            let t1 = p1.time_unix.unwrap();

            if (t1 - t0) <= max_gap {
                let span = (t1 - t0) as f64;
                let u = if span == 0.0 {
                    0.0
                } else {
                    (target_utc - t0) as f64 / span
                };
                let lat = p0.lat + (p1.lat - p0.lat) * u;
                let lon = p0.lon + (p1.lon - p0.lon) * u;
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

#[cfg(test)]
mod tests {
    use super::*;

    fn make_track(pts: Vec<(f64, f64, i64)>) -> GpxTrack {
        let points: Vec<TrackPoint> = pts
            .into_iter()
            .map(|(lat, lon, t)| TrackPoint {
                lat,
                lon,
                time_unix: Some(t),
            })
            .collect();
        let point_count = points.len();
        let timed_count = point_count;
        let start_unix = points.first().and_then(|p| p.time_unix);
        let end_unix = points.last().and_then(|p| p.time_unix);
        GpxTrack {
            name: Some("test_track".into()),
            points,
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
}
