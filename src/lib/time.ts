/**
 * Shared time utilities for EXIF timestamps, timezones, and UTC math.
 */

/**
 * Parse ExifTool DateTimeOriginal-like strings to seconds,
 * treating the local wall-clock as if UTC (no timezone shift).
 */
export function parseWallClock(raw: string | null | undefined): number | null {
  if (!raw) return null;
  // "2024:05:12 14:33:01" or ISO-ish "2024-05-12T14:33:01"
  const m = raw.match(
    /^(\d{4})[:\-](\d{2})[:\-](\d{2})[ T](\d{2}):(\d{2}):(\d{2})/,
  );
  if (!m) return null;
  const [, y, mo, d, h, mi, s] = m.map(Number) as number[];
  const dt = Date.UTC(y, mo - 1, d, h, mi, s);
  if (Number.isNaN(dt)) return null;
  return Math.floor(dt / 1000);
}

/**
 * Parse timezone offset strings like "+09:00", "-03:30", "Z", "+0545", "-05"
 * into signed minutes (e.g. "+09:00" -> 540, "-03:30" -> -210, "Z" -> 0).
 */
export function parseOffsetMinutes(
  raw: string | null | undefined,
): number | null {
  if (!raw) return null;
  const s = raw.trim();
  if (!s) return null;
  if (s.toUpperCase() === "Z") return 0;

  const sign = s.startsWith("-") ? -1 : s.startsWith("+") ? 1 : null;
  if (sign === null) return null;

  const rest = s.slice(1);
  if (rest.includes(":")) {
    const [hStr, mStr] = rest.split(":");
    const h = Number(hStr);
    const m = Number(mStr);
    if (Number.isNaN(h) || Number.isNaN(m) || h > 24 || m >= 60) return null;
    return sign * (h * 60 + m);
  }

  if (rest.length === 4) {
    const h = Number(rest.slice(0, 2));
    const m = Number(rest.slice(2, 4));
    if (Number.isNaN(h) || Number.isNaN(m) || h > 24 || m >= 60) return null;
    return sign * (h * 60 + m);
  }

  if (rest.length <= 2) {
    const h = Number(rest);
    if (Number.isNaN(h) || h > 24) return null;
    return sign * h * 60;
  }

  return null;
}

/**
 * Compute UTC seconds for a photo:
 * parseWallClock(photo.takenAt) - (parsed photo.takenOffset ?? fallbackOffsetMinutes) * 60.
 */
export function photoUtcSeconds(
  photo: { takenAt: string | null; takenOffset?: string | null },
  fallbackOffsetMinutes: number,
): number | null {
  const wallSec = parseWallClock(photo.takenAt);
  if (wallSec === null) return null;
  const offsetMin =
    parseOffsetMinutes(photo.takenOffset) ?? fallbackOffsetMinutes;
  return wallSec - offsetMin * 60;
}

/**
 * Format signed minutes into "+09:00", "-03:30", "+00:00".
 */
export function formatOffset(minutes: number): string {
  const sign = minutes < 0 ? "-" : "+";
  const abs = Math.abs(minutes);
  const h = Math.floor(abs / 60);
  const m = abs % 60;
  return `${sign}${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}
