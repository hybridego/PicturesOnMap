import type { StyleSpecification } from "maplibre-gl";

/** OpenFreeMap Positron — free vector basemap, light refined look. */
export const STREET_STYLE =
  "https://tiles.openfreemap.org/styles/positron" as const;

/**
 * Esri World Imagery raster — free for reasonable non-commercial / attribution use.
 * Requires Esri attribution. Not a commercial unlimited satellite license.
 * See README for TOS notes.
 */
export function satelliteStyle(): StyleSpecification {
  return {
    version: 8,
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
