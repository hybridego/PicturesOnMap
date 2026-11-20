import type { GpsPoint, Photo } from "./types";

const KEY_DECIMALS = 6;

export function coordKey(gps: GpsPoint): string {
  return `${gps.lat.toFixed(KEY_DECIMALS)},${gps.lon.toFixed(KEY_DECIMALS)}`;
}

export type StackInfo = { index: number; total: number; peers: Photo[] };

/**
 * Group placed photos that share the same GPS (batch place / identical coords).
 * Lightroom-style: one marker + count for the group — never fake screen offsets.
 */
export function stackInfoById(photos: Photo[]): Map<string, StackInfo> {
  const placed = photos.filter((p) => p.gps);
  const groups = new Map<string, Photo[]>();
  for (const p of placed) {
    const k = coordKey(p.gps!);
    const g = groups.get(k) ?? [];
    g.push(p);
    groups.set(k, g);
  }

  const out = new Map<string, StackInfo>();
  for (const group of groups.values()) {
    group.sort((a, b) => a.id.localeCompare(b.id));
    const total = group.length;
    group.forEach((p, index) => {
      out.set(p.id, { index, total, peers: group });
    });
  }
  return out;
}

export function clampLat(lat: number): number {
  return Math.max(-85, Math.min(85, lat));
}

export function wrapLon(lon: number): number {
  let normalized = ((((lon + 180) % 360) + 360) % 360) - 180;
  if (normalized === -180 && lon > 0) normalized = 180;
  return normalized;
}

export function areGpsPointsIdentical(
  points: GpsPoint[],
  epsilon = 1e-7,
): boolean {
  if (points.length <= 1) return true;
  let minLat = points[0].lat;
  let maxLat = minLat;
  let minLon = points[0].lon;
  let maxLon = minLon;
  for (let i = 1; i < points.length; i++) {
    const g = points[i];
    if (g.lat < minLat) minLat = g.lat;
    if (g.lat > maxLat) maxLat = g.lat;
    if (g.lon < minLon) minLon = g.lon;
    if (g.lon > maxLon) maxLon = g.lon;
  }
  return maxLat - minLat <= epsilon && maxLon - minLon <= epsilon;
}

export function computeClusterMoveUpdates(
  targets: Array<{ id: string; gps: GpsPoint }>,
  to: GpsPoint,
  from: GpsPoint,
): Array<{ id: string; gps: GpsPoint }> {
  if (targets.length === 0) return [];
  if (areGpsPointsIdentical(targets.map((t) => t.gps))) {
    const snapped: GpsPoint = { lat: clampLat(to.lat), lon: wrapLon(to.lon) };
    return targets.map((t) => ({ id: t.id, gps: { ...snapped } }));
  }
  const dLat = to.lat - from.lat;
  const dLon = to.lon - from.lon;
  return targets.map((t) => ({
    id: t.id,
    gps: {
      lat: clampLat(t.gps.lat + dLat),
      lon: wrapLon(t.gps.lon + dLon),
    },
  }));
}
