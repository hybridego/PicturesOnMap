import type { StyleSpecification } from "maplibre-gl";

/**
 * Inline raster street style (CARTO light / Positron-like).
 *
 * Prefer this over a remote MapLibre style JSON (OpenFreeMap) inside Tauri
 * WKWebView on macOS: vector styles need glyphs/sprites/workers and often leave
 * a solid gray canvas when any step fails silently.
 */
export function streetStyle(): StyleSpecification {
  return {
    version: 8,
    name: "pom-street-raster",
    sources: {
      carto: {
        type: "raster",
        tiles: [
          "https://a.basemaps.cartocdn.com/light_all/{z}/{x}/{y}.png",
          "https://b.basemaps.cartocdn.com/light_all/{z}/{x}/{y}.png",
          "https://c.basemaps.cartocdn.com/light_all/{z}/{x}/{y}.png",
          "https://d.basemaps.cartocdn.com/light_all/{z}/{x}/{y}.png",
        ],
        tileSize: 256,
        attribution:
          '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> © <a href="https://carto.com/attributions">CARTO</a>',
        maxzoom: 20,
      },
    },
    layers: [
      {
        id: "carto-light",
        type: "raster",
        source: "carto",
      },
    ],
  };
}

/** Optional vector style — nicer labels when the webview can load it. */
export const OPENFREEMAP_POSITRON =
  "https://tiles.openfreemap.org/styles/positron" as const;

/**
 * Esri World Imagery raster — free for reasonable non-commercial / attribution use.
 * Requires Esri attribution. Not a commercial unlimited satellite license.
 * See README for TOS notes.
 */
export function satelliteStyle(): StyleSpecification {
  return {
    version: 8,
    name: "pom-satellite-raster",
    sources: {
      esri: {
        type: "raster",
        tiles: [
          "https://services.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
        ],
        tileSize: 256,
        attribution:
          "Tiles © Esri — Source: Esri, Maxar, Earthstar Geographics, and the GIS User Community",
        maxzoom: 19,
      },
    },
    layers: [
      {
        id: "esri-world-imagery",
        type: "raster",
        source: "esri",
      },
    ],
  };
}

export function styleForBaseMap(mode: "map" | "satellite"): StyleSpecification {
  return mode === "satellite" ? satelliteStyle() : streetStyle();
}
