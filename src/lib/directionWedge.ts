import type { GpsPoint } from "./types";

/** Approx meters → degrees helpers for small FOV wedges. */
const M_PER_DEG_LAT = 111_320;
const EARTH_CIRCUMFERENCE_M = 40_075_016.686;
const DEFAULT_WEDGE_PX = 70;

/** Convert a screen pixel length (~70 px) into ground meters at Leaflet zoom & latitude. */
export function wedgeRangeMeters(
  lat: number,
  zoom: number,
  px = DEFAULT_WEDGE_PX,
): number {
  const cosLat = Math.max(0.01, Math.cos((lat * Math.PI) / 180));
  const metersPerPx = (EARTH_CIRCUMFERENCE_M * cosLat) / Math.pow(2, zoom + 8);
  return Math.max(5, px * metersPerPx);
}

export function bearingBetween(from: GpsPoint, to: GpsPoint): number {
  if (from.lat === to.lat && from.lon === to.lon) return 0;
  const φ1 = (from.lat * Math.PI) / 180;
  const φ2 = (to.lat * Math.PI) / 180;
  const Δλ = ((to.lon - from.lon) * Math.PI) / 180;
  const y = Math.sin(Δλ) * Math.cos(φ2);
  const x =
    Math.cos(φ1) * Math.sin(φ2) -
    Math.sin(φ1) * Math.cos(φ2) * Math.cos(Δλ);
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}

/** Fan polygon points for a FOV wedge (GeoJSON [lon,lat][]). */
export function fovWedgeRing(
  center: GpsPoint,
  directionDeg: number,
  fovDeg = 54,
  rangeMeters = 180,
  steps = 12,
): [number, number][] {
  const half = fovDeg / 2;
  const cosLat = Math.max(0.01, Math.cos((center.lat * Math.PI) / 180));
  const mPerDegLon = M_PER_DEG_LAT * cosLat;
  const ring: [number, number][] = [[center.lon, center.lat]];
  for (let i = 0; i <= steps; i++) {
    const a = directionDeg - half + (fovDeg * i) / steps;
    const rad = (a * Math.PI) / 180;
    const dLat = (rangeMeters * Math.cos(rad)) / M_PER_DEG_LAT;
    const dLon = (rangeMeters * Math.sin(rad)) / mPerDegLon;
    ring.push([center.lon + dLon, center.lat + dLat]);
  }
  ring.push([center.lon, center.lat]);
  return ring;
}

export function fovWedgeLatLngs(
  center: GpsPoint,
  directionDeg: number,
  fovDeg = 54,
  rangeMeters = 180,
  steps = 12,
): Array<[number, number]> {
  return fovWedgeRing(center, directionDeg, fovDeg, rangeMeters, steps).map(
    ([lon, lat]) => [lat, lon],
  );
}
