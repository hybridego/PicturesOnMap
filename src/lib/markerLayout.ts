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
