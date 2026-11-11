import { parseWallClock, photoUtcSeconds } from "./time";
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
  return { lat: lerp(g0.lat, g1.lat, u), lon: lerp(g0.lon, g1.lon, u) };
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

function matchTarget(
  target: Photo,
  targetTime: number,
  donors: TimedDonor[],
  windowSec: number,
): AbsorbProposal | null {
  if (donors.length === 0) return null;

  let prev = -1;
  let next = -1;
  for (let i = 0; i < donors.length; i++) {
    if (donors[i].t <= targetTime) prev = i;
    if (donors[i].t >= targetTime && next < 0) next = i;
  }

  // Prefer linear interpolate when between two donors inside the window
  if (
    prev >= 0 &&
    next >= 0 &&
    prev !== next &&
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
      message: `${a.photo.name}↔${b.photo.name} 사이 보간 (${formatGap(targetTime - a.t)} / ${formatGap(donors[next].t - targetTime)})`,
      donorIds: [a.photo.id, b.photo.id],
    };
  }

  // Nearest donor within window
  let bestIdx = -1;
  let bestDist = Infinity;
  for (let i = 0; i < donors.length; i++) {
    const dist = Math.abs(donors[i].t - targetTime);
    if (dist < bestDist) {
      bestDist = dist;
      bestIdx = i;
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

  const donorsWall: TimedDonor[] = photos
    .filter((p) => p.gps && parseWallClock(p.takenAt) != null)
    .map((p) => ({
      photo: p,
      t: parseWallClock(p.takenAt)!,
      gps: p.gps!,
    }))
    .sort((a, b) => a.t - b.t);

  const donorsUtc: TimedDonor[] = photos
    .filter((p) => p.gps && p.takenOffset && photoUtcSeconds(p, 0) != null)
    .map((p) => ({
      photo: p,
      t: photoUtcSeconds(p, 0)!,
      gps: p.gps!,
    }))
    .sort((a, b) => a.t - b.t);

  if (donorsWall.length === 0) return [];

  const targets = photos.filter((p) => !p.gps && parseWallClock(p.takenAt) != null);
  const out: AbsorbProposal[] = [];

  for (const target of targets) {
    const targetHasOffset = !!target.takenOffset;
    if (targetHasOffset && donorsUtc.length > 0) {
      const targetUtc = photoUtcSeconds(target, 0)! + clockShiftSeconds;
      const proposal = matchTarget(target, targetUtc, donorsUtc, windowSec);
      if (proposal) {
        out.push(proposal);
        continue;
      }
    }

    const targetWall = parseWallClock(target.takenAt)! + clockShiftSeconds;
    const proposal = matchTarget(target, targetWall, donorsWall, windowSec);
    if (proposal) {
      out.push(proposal);
    }
  }

  return out;
}

/** Ordered GPS trail for breadcrumb (by DateTimeOriginal). */
export function breadcrumbCoords(photos: Photo[]): GpsPoint[] {
  return photos
    .filter((p) => p.gps && parseWallClock(p.takenAt) != null)
    .map((p) => ({
      gps: p.gps!,
      t: parseWallClock(p.takenAt)!,
    }))
    .sort((a, b) => a.t - b.t)
    .map((x) => x.gps);
}
