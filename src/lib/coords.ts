import type { GpsPoint } from "./types";

export function formatGpsText(gps: GpsPoint, decimals = 6): string {
  return `${gps.lat.toFixed(decimals)}, ${gps.lon.toFixed(decimals)}`;
}

function isValidLatLon(lat: number, lon: number): boolean {
  return (
    Number.isFinite(lat) &&
    Number.isFinite(lon) &&
    Math.abs(lat) <= 90 &&
    Math.abs(lon) <= 180
  );
}

function fromLatLon(lat: number, lon: number): GpsPoint | null {
  return isValidLatLon(lat, lon) ? { lat: lat || 0, lon: lon || 0 } : null;
}

function parseUrlCoords(s: string): GpsPoint | null {
  // geo:37.5665,126.9780 (RFC 5870)
  const geoMatch = s.match(
    /^geo:([+-]?\d+(?:\.\d+)?),([+-]?\d+(?:\.\d+)?)(?:[;?,]|$)/i,
  );
  if (geoMatch) {
    return fromLatLon(Number(geoMatch[1]), Number(geoMatch[2]));
  }
  // A place URL may include both a precise pin and a different map center.
  // Prefer the pin, including OpenStreetMap marker links and encoded URL pairs.
  try {
    s = decodeURIComponent(s);
  } catch {
    // A malformed escape elsewhere in a shared link should not crash the input.
  }
  const markerLat = s.match(/[?&]mlat=([+-]?\d+(?:\.\d+)?)(?:[&#]|$)/i);
  const markerLon = s.match(/[?&]mlon=([+-]?\d+(?:\.\d+)?)(?:[&#]|$)/i);
  if (markerLat && markerLon) {
    return fromLatLon(Number(markerLat[1]), Number(markerLon[1]));
  }
  // Google Maps protobuf !3d37.5665!4d126.9780
  const pbMatch = s.match(/!3d([+-]?\d+(?:\.\d+)?)!4d([+-]?\d+(?:\.\d+)?)/);
  if (pbMatch) {
    return fromLatLon(Number(pbMatch[1]), Number(pbMatch[2]));
  }
  // Google Maps /@37.5665,126.9780,15z
  const atMatch = s.match(/@([+-]?\d+(?:\.\d+)?),\s*([+-]?\d+(?:\.\d+)?)/);
  if (atMatch) {
    return fromLatLon(Number(atMatch[1]), Number(atMatch[2]));
  }
  // Query params ?q=37.5665,126.9780, ?q=37.5665,+126.9780, ?q=loc:..., &ll=..., &query=...
  const qMatch = s.match(
    /[?&](?:q|ll|query|center|mlat)=(?:loc:)?([+-]?\d+(?:\.\d+)?)[,\s+]+([+-]?\d+(?:\.\d+)?)/i,
  );
  if (qMatch) {
    return fromLatLon(Number(qMatch[1]), Number(qMatch[2]));
  }
  const osm = s.match(
    /#map=\d+(?:\.\d+)?\/([+-]?\d+(?:\.\d+)?)\/([+-]?\d+(?:\.\d+)?)/i,
  );
  return osm ? fromLatLon(Number(osm[1]), Number(osm[2])) : null;
}

type ParsedAngle = {
  value: number;
  hemi: "N" | "S" | "E" | "W" | null;
};

function parseDmsPart(part: string): ParsedAngle | null {
  const re =
    /^\s*([NSEW])?\s*([+-]?\d+(?:\.\d+)?)\s*[°º]\s*(?:(\d+(?:\.\d+)?)\s*['′’]\s*)?(?:(\d+(?:\.\d+)?)\s*(?:"|″|”|'')\s*)?([NSEW])?\s*$/i;
  const m = part.match(re);
  if (!m) return null;
  const hemiRaw = (m[1] ?? m[5] ?? "").toUpperCase();
  const hemi =
    hemiRaw === "N" || hemiRaw === "S" || hemiRaw === "E" || hemiRaw === "W"
      ? (hemiRaw as "N" | "S" | "E" | "W")
      : null;

  const degRaw = Number(m[2]);
  const min = m[3] !== undefined ? Number(m[3]) : 0;
  const sec = m[4] !== undefined ? Number(m[4]) : 0;
  if (
    !Number.isFinite(degRaw) ||
    !Number.isFinite(min) ||
    !Number.isFinite(sec) ||
    min < 0 ||
    min >= 60 ||
    sec < 0 ||
    sec >= 60
  ) {
    return null;
  }
  const isNegDeg = m[2].trim().startsWith("-");
  const sign =
    hemi === "S" || hemi === "W"
      ? -1
      : hemi === "N" || hemi === "E"
        ? 1
        : isNegDeg
          ? -1
          : 1;
  const mag = Math.abs(degRaw) + min / 60 + sec / 3600;
  return { value: sign * mag || 0, hemi };
}

function parseDmsPair(s: string): GpsPoint | null {
  if (!/[°º]/.test(s)) return null;
  // Match two DMS components separated by whitespace and/or a comma
  const tokenRe =
    /(?:[NSEW]\s*)?[+-]?\d+(?:\.\d+)?\s*[°º](?:\s*\d+(?:\.\d+)?\s*['′’])?(?:\s*\d+(?:\.\d+)?\s*(?:"|″|”|''))?(?:\s*[NSEW])?/gi;
  const matches = s.match(tokenRe);
  if (!matches || matches.length !== 2) return null;
  const remainder = s
    .replace(matches[0], "")
    .replace(matches[1], "")
    .replace(/[\s,;]+/g, "");
  if (remainder.length > 0) return null;

  const a = parseDmsPart(matches[0]);
  const b = parseDmsPart(matches[1]);
  if (!a || !b) return null;

  if ((a.hemi === "E" || a.hemi === "W") && (b.hemi === "N" || b.hemi === "S")) {
    return fromLatLon(b.value, a.value);
  }
  if ((a.hemi === "E" || a.hemi === "W") && !b.hemi) {
    return fromLatLon(b.value, a.value);
  }
  if ((b.hemi === "N" || b.hemi === "S") && !a.hemi) {
    return fromLatLon(b.value, a.value);
  }
  if (
    a.hemi &&
    b.hemi &&
    ((a.hemi === "N" || a.hemi === "S") && (b.hemi === "N" || b.hemi === "S"))
  ) {
    return null;
  }
  if (
    a.hemi &&
    b.hemi &&
    ((a.hemi === "E" || a.hemi === "W") && (b.hemi === "E" || b.hemi === "W"))
  ) {
    return null;
  }
  return fromLatLon(a.value, b.value);
}

function parseDecimalPair(s: string): GpsPoint | null {
  const pairRe =
    /^\s*([NSEW])?\s*([+-]?\d+(?:\.\d+)?)\s*([NSEW])?\s*(?:[,;\s]+)\s*([NSEW])?\s*([+-]?\d+(?:\.\d+)?)\s*([NSEW])?\s*$/i;
  const m = s.match(pairRe);
  if (!m) return null;

  const h1 = (m[1] ?? m[3] ?? "").toUpperCase();
  const h2 = (m[4] ?? m[6] ?? "").toUpperCase();
  const raw1 = m[2];
  const raw2 = m[5];

  const hasComma = s.includes(",");
  const hasDecimal = raw1.includes(".") || raw2.includes(".");
  const hasHemi = h1 !== "" || h2 !== "";
  // Avoid false positives on ordinary search queries like "100 200" or street numbers.
  if (!hasComma && !hasDecimal && !hasHemi) {
    return null;
  }

  let v1 = Number(raw1);
  let v2 = Number(raw2);
  if (!Number.isFinite(v1) || !Number.isFinite(v2)) return null;
  if (h1 === "S" || h1 === "W") v1 = -Math.abs(v1);
  if (h2 === "S" || h2 === "W") v2 = -Math.abs(v2);

  if ((h1 === "E" || h1 === "W") && (h2 === "N" || h2 === "S")) {
    return fromLatLon(v2, v1);
  }
  if ((h1 === "E" || h1 === "W") && h2 === "") {
    return fromLatLon(v2, v1);
  }
  if ((h2 === "N" || h2 === "S") && h1 === "") {
    return fromLatLon(v2, v1);
  }
  if (
    (h1 === "N" || h1 === "S") &&
    (h2 === "N" || h2 === "S")
  ) {
    return null;
  }
  if (
    (h1 === "E" || h1 === "W") &&
    (h2 === "E" || h2 === "W")
  ) {
    return null;
  }
  return fromLatLon(v1, v2);
}

/**
 * Parse decimal coordinate pairs, DMS strings, or map URLs into a GpsPoint.
 * Rejects plain address queries without explicit delimiters, decimals, degrees, or hemispheres.
 */
export function parseCoordinateInput(raw: string): GpsPoint | null {
  const s = raw.trim();
  if (!s) return null;
  if (
    /^(?:https?:\/\/|geo:)/i.test(s) ||
    /@[-+]?\d/.test(s) ||
    /[?&](?:q|ll|query|center|mlat)=/i.test(s)
  ) {
    const fromUrl = parseUrlCoords(s);
    if (fromUrl) return fromUrl;
  }
  return parseDmsPair(s) ?? parseDecimalPair(s);
}
