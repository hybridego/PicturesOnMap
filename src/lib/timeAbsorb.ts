import type { AbsorbProposal, GpsPoint, Photo } from "./types";

/** Parse ExifTool DateTimeOriginal-like strings to unix seconds. */
export function parseTakenAt(raw: string | null | undefined): number | null {
  if (!raw) return null;
  // "2024:05:12 14:33:01" or ISO-ish
  const m = raw.match(
    /^(\d{4})[:\-](\d{2})[:\-](\d{2})[ T](\d{2}):(\d{2}):(\d{2})/,
  );
  if (!m) return null;
  const [, y, mo, d, h, mi, s] = m.map(Number) as number[];
  const dt = Date.UTC(y, mo - 1, d, h, mi, s);
  if (Number.isNaN(dt)) return null;
  return Math.floor(dt / 1000);
}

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

/**
 * Propose phone GPS for GPS-less camera shots within a time window.
 * Donors = photos that already have GPS (typically phone).
 * Targets = photos without GPS that have a takenAt timestamp.
 */
export function proposeTimeAbsorb(
  photos: Photo[],
  windowMinutes = 5,
): AbsorbProposal[] {
  const windowSec = Math.max(30, windowMinutes * 60);
  const donors = photos
    .filter((p) => p.gps && parseTakenAt(p.takenAt) != null)
    .map((p) => ({
      photo: p,
      t: parseTakenAt(p.takenAt)!,
      gps: p.gps!,
    }))
    .sort((a, b) => a.t - b.t);

  if (donors.length === 0) return [];

  const targets = photos.filter((p) => !p.gps && parseTakenAt(p.takenAt) != null);
  const out: AbsorbProposal[] = [];

  for (const target of targets) {
    const t = parseTakenAt(target.takenAt)!;
    // Find surrounding donors
    let prev = -1;
    let next = -1;
    for (let i = 0; i < donors.length; i++) {
      if (donors[i].t <= t) prev = i;
      if (donors[i].t >= t && next < 0) next = i;
    }

    // Prefer linear interpolate when between two donors inside the window
    if (
      prev >= 0 &&
      next >= 0 &&
      prev !== next &&
      t - donors[prev].t <= windowSec &&
      donors[next].t - t <= windowSec
    ) {
      const a = donors[prev];
      const b = donors[next];
      const gps = interpolateGps(t, a.t, a.gps, b.t, b.gps);
      out.push({
        photoId: target.id,
        photoName: target.name,
        takenAt: target.takenAt,
        gps,
        mode: "interpolate",
        message: `${a.photo.name}↔${b.photo.name} 사이 보간 (${formatGap(t - a.t)} / ${formatGap(b.t - t)})`,
        donorIds: [a.photo.id, b.photo.id],
      });
      continue;
    }

    // Nearest donor within window
    let bestIdx = -1;
    let bestDist = Infinity;
    for (let i = 0; i < donors.length; i++) {
      const dist = Math.abs(donors[i].t - t);
      if (dist < bestDist) {
        bestDist = dist;
        bestIdx = i;
      }
    }
    if (bestIdx >= 0 && bestDist <= windowSec) {
      const d = donors[bestIdx];
      out.push({
        photoId: target.id,
        photoName: target.name,
        takenAt: target.takenAt,
        gps: { ...d.gps },
        mode: "nearest",
        message: `${d.photo.name}에서 복사 (Δ ${formatGap(bestDist)})`,
        donorIds: [d.photo.id],
      });
    }
  }

  return out;
}

/** Ordered GPS trail for breadcrumb (by DateTimeOriginal). */
export function breadcrumbCoords(photos: Photo[]): GpsPoint[] {
  return photos
    .filter((p) => p.gps && parseTakenAt(p.takenAt) != null)
    .map((p) => ({
      gps: p.gps!,
      t: parseTakenAt(p.takenAt)!,
    }))
    .sort((a, b) => a.t - b.t)
    .map((x) => x.gps);
}
