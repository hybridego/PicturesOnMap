import type { GpsPoint, Photo } from "./types";

const KEY_DECIMALS = 6;

export function coordKey(gps: GpsPoint): string {
  return `${gps.lat.toFixed(KEY_DECIMALS)},${gps.lon.toFixed(KEY_DECIMALS)}`;
}

export type StackInfo = { index: number; total: number; peers: Photo[] };

/** Group placed photos that share the same GPS (batch place / identical coords). */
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

/**
 * Screen-space spiral offset in CSS pixels (converted by the map to lat/lng).
 * Keeps stacked pins separable at any zoom.
 */
export function stackPixelOffset(
  index: number,
  total: number,
): { x: number; y: number } {
  if (total <= 1) return { x: 0, y: 0 };
  const angle = (2 * Math.PI * index) / total - Math.PI / 2;
  const r = 26 + Math.min(total, 10) * 10;
  return { x: r * Math.cos(angle), y: r * Math.sin(angle) };
}
