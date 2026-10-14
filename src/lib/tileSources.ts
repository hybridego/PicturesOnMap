/**
 * Keyless free raster tiles for the desktop app.
 * Do NOT use CARTO basemaps CDN (requires API key → watermark tiles).
 */

/** OSM standard — no API key; follow https://operations.osmfoundation.org/policies/tiles/ */
export const OSM_STREET_URL =
  "https://tile.openstreetmap.org/{z}/{x}/{y}.png";

export const OSM_STREET_URL_SUBDOMAINS =
  "https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png";

export const OSM_ATTRIBUTION =
  '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>';

/** Esri World Imagery — no API key; attribution required; not unlimited commercial license */
export const ESRI_SAT_URL =
  "https://services.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}";

export const ESRI_SAT_ATTRIBUTION =
  "Tiles © Esri — Source: Esri, Maxar, Earthstar Geographics, and the GIS User Community";

/** MapLibre-style tile URL templates (no {s} subdomain token). */
export const OSM_STREET_TILES = [
  "https://tile.openstreetmap.org/{z}/{x}/{y}.png",
  "https://a.tile.openstreetmap.org/{z}/{x}/{y}.png",
  "https://b.tile.openstreetmap.org/{z}/{x}/{y}.png",
  "https://c.tile.openstreetmap.org/{z}/{x}/{y}.png",
] as const;

export const ESRI_SAT_TILES = [ESRI_SAT_URL] as const;
