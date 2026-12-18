import { wrapLon } from "./markerLayout";
import { parseOffsetMinutes, parseWallClock } from "./time";
import type { AbsorbProposal, GpsPoint, Photo } from "./types";

function lerp(a: number, b: number, u: number) {
  return a + (b - a) * u;
}

function interpolateGps(
  t: number,
  t0: number,
  g0: GpsPoint,
  t1: number,
  g1: GpsPoint,
): GpsPoint {
  const span = Math.max(1, t1 - t0);
  const u = Math.min(1, Math.max(0, (t - t0) / span));
  return {
    lat: lerp(g0.lat, g1.lat, u),
    lon: wrapLon(g0.lon + wrapLon(g1.lon - g0.lon) * u),
  };
}

function formatGap(seconds: number) {
  const abs = Math.abs(seconds);
  if (abs < 60) return `${abs}초`;
  const m = Math.round(abs / 60);
  return `${m}분`;
}

type TimedDonor = {
  photo: Photo;
  t: number;
  gps: GpsPoint;
};

/** First index in sorted `donors` with `donors[i].t >= targetTime`. */
function lowerBound(donors: TimedDonor[], targetTime: number): number {
  let lo = 0;
  let hi = donors.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (donors[mid].t < targetTime) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

function matchTarget(
  target: Photo,
  targetTime: number,
  donors: TimedDonor[],
  windowSec: number,
): AbsorbProposal | null {
  if (donors.length === 0) return null;

  const next = lowerBound(donors, targetTime);

  // Exact timestamp hit: copy directly from the matching donor (Δ 0초).
  if (next < donors.length && donors[next].t === targetTime) {
    const d = donors[next];
    return {
      photoId: target.id,
      photoName: target.name,
      takenAt: target.takenAt,
      gps: { ...d.gps },
      mode: "nearest",
      message: `${d.photo.name}에서 복사 (Δ ${formatGap(0)})`,
      donorIds: [d.photo.id],
    };
  }

  const prev = next - 1;

  // Prefer linear interpolate when strictly bracketed by two donors inside the window.
  if (
    prev >= 0 &&
    next < donors.length &&
    targetTime - donors[prev].t <= windowSec &&
    donors[next].t - targetTime <= windowSec
  ) {
    const a = donors[prev];
    const b = donors[next];
    const gps = interpolateGps(targetTime, a.t, a.gps, b.t, b.gps);
    return {
      photoId: target.id,
      photoName: target.name,
      takenAt: target.takenAt,
      gps,
      mode: "interpolate",
      message: `${a.photo.name}↔${b.photo.name} 사이 보간 (${formatGap(targetTime - a.t)} / ${formatGap(b.t - targetTime)})`,
      donorIds: [a.photo.id, b.photo.id],
    };
  }

  // Nearest donor within window (only `prev` and `next` can be closest in sorted `donors`).
  let bestIdx = -1;
  let bestDist = Infinity;
  if (prev >= 0) {
    bestIdx = prev;
    bestDist = targetTime - donors[prev].t;
  }
  if (next < donors.length) {
    const distNext = donors[next].t - targetTime;
    if (distNext < bestDist) {
      bestIdx = next;
      bestDist = distNext;
    }
  }
  if (bestIdx >= 0 && bestDist <= windowSec) {
    const d = donors[bestIdx];
    return {
      photoId: target.id,
      photoName: target.name,
      takenAt: target.takenAt,
      gps: { ...d.gps },
      mode: "nearest",
      message: `${d.photo.name}에서 복사 (Δ ${formatGap(bestDist)})`,
      donorIds: [d.photo.id],
    };
  }

  return null;
}

/**
 * Propose phone GPS for GPS-less camera shots within a time window.
 * Donors = photos that already have GPS (typically phone).
 * Targets = photos without GPS that have a takenAt timestamp.
 * When BOTH donor and target have takenOffset, compare in UTC (photoUtcSeconds);
 * otherwise compare wall clocks (phone & camera both show local time).
 * An optional clockShiftSeconds is applied to targets (camera shots).
 */
export function proposeTimeAbsorb(
  photos: Photo[],
  windowMinutes = 5,
  clockShiftSeconds = 0,
): AbsorbProposal[] {
  const windowSec = Math.max(30, windowMinutes * 60);

  const donorsWall: TimedDonor[] = [];
  const donorsUtc: TimedDonor[] = [];
  const donorsWithoutOffset: TimedDonor[] = [];
  const targets: Array<{ photo: Photo; wall: number }> = [];

  for (const p of photos) {
    const wall =
      p.takenAtSec !== undefined ? p.takenAtSec : parseWallClock(p.takenAt);
    if (wall === null) continue;
    if (p.gps) {
      donorsWall.push({ photo: p, t: wall, gps: p.gps });
      const offsetMin = parseOffsetMinutes(p.takenOffset);
      if (offsetMin === null) {
        donorsWithoutOffset.push({ photo: p, t: wall, gps: p.gps });
      } else {
        donorsUtc.push({
          photo: p,
          t: wall - offsetMin * 60,
          gps: p.gps,
        });
      }
    } else {
      targets.push({ photo: p, wall });
    }
  }

  if (donorsWall.length === 0 || targets.length === 0) return [];

  donorsWall.sort((a, b) => a.t - b.t);
  donorsWithoutOffset.sort((a, b) => a.t - b.t);
  donorsUtc.sort((a, b) => a.t - b.t);

  const out: AbsorbProposal[] = [];

  for (const { photo: target, wall } of targets) {
    const offsetMin = parseOffsetMinutes(target.takenOffset);
    if (offsetMin !== null && donorsUtc.length > 0) {
      const targetUtc = wall - offsetMin * 60 + clockShiftSeconds;
      const proposal = matchTarget(target, targetUtc, donorsUtc, windowSec);
      if (proposal) {
        out.push(proposal);
        continue;
      }
    }

    const targetWall = wall + clockShiftSeconds;
    // Never retry a known UTC mismatch as if both cameras used the same zone.
    const candidates = offsetMin === null ? donorsWall : donorsWithoutOffset;
    const proposal = matchTarget(target, targetWall, candidates, windowSec);
    if (proposal) {
      out.push(proposal);
    }
  }

  return out;
}

/** Ordered GPS trail for breadcrumb (by DateTimeOriginal). */
export function breadcrumbCoords(photos: Photo[]): GpsPoint[] {
  const timed: Array<{ gps: GpsPoint; t: number }> = [];
  for (const p of photos) {
    if (!p.gps) continue;
    const t =
      p.takenAtSec !== undefined ? p.takenAtSec : parseWallClock(p.takenAt);
    if (t !== null) {
      timed.push({ gps: p.gps, t });
    }
  }
  timed.sort((a, b) => a.t - b.t);
  return timed.map((x) => x.gps);
}
