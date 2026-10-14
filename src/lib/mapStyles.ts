import type { StyleSpecification } from "maplibre-gl";
import {
  ESRI_SAT_ATTRIBUTION,
  ESRI_SAT_TILES,
  OSM_ATTRIBUTION,
  OSM_STREET_TILES,
} from "./tileSources";

/**
 * Inline OSM raster street style — keyless (no CARTO / no MapLibre vector CDN).
 * Reliable in Tauri WKWebView when paired with Leaflet fallback on macOS.
 */
export function streetStyle(): StyleSpecification {
  return {
    version: 8,
    name: "pom-street-osm",
    sources: {
      osm: {
        type: "raster",
        tiles: [...OSM_STREET_TILES],
        tileSize: 256,
        attribution: OSM_ATTRIBUTION,
        maxzoom: 19,
      },
    },
    layers: [
      {
        id: "osm-street",
        type: "raster",
        source: "osm",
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
 */
export function satelliteStyle(): StyleSpecification {
  return {
    version: 8,
    name: "pom-satellite-raster",
    sources: {
      esri: {
        type: "raster",
        tiles: [...ESRI_SAT_TILES],
        tileSize: 256,
        attribution: ESRI_SAT_ATTRIBUTION,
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
