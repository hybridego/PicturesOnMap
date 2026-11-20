import { useEffect, useRef, useState } from "react";
import { MapView } from "./MapView";
import { MapViewFallback } from "./MapViewFallback";
import { isSoftwareWebgl, webglActuallyWorks } from "../lib/webgl";
import { isTauri } from "../lib/tauriApi";
import type { BaseMapMode, GpsPoint, Photo } from "../lib/types";

type Props = {
  photos: Photo[];
  selectedIds: Set<string>;
  baseMap: BaseMapMode;
  flyToRequest: { gps: GpsPoint; nonce: number } | null;
  fitRequest?: { points: GpsPoint[]; nonce: number } | null;
  zoomRequest?: { delta: 1 | -1; nonce: number } | null;
  onZoomBoundsChange?: (bounds: { canZoomIn: boolean; canZoomOut: boolean }) => void;
  fitPadding?: { top: number; bottom: number; left: number; right: number };
  onFallbackModeChange?: (isFallback: boolean) => void;
  placing: boolean;
  showBreadcrumb: boolean;
  gpxLine?: GpsPoint[] | null;
  onMapClick: (gps: GpsPoint) => void;
  onClusterClick: (ids: string[]) => void;
  onClusterMove: (ids: string[], to: GpsPoint, from: GpsPoint) => void;
  onPinClick: (id: string, additive: boolean) => void;
  onPinMove: (id: string, gps: GpsPoint) => void;
  onDropPhotos: (ids: string[], gps: GpsPoint) => void;
  onDirectionChange: (id: string, degrees: number) => void;
};

function isAppleWebKitTauri(): boolean {
  if (!isTauri() || typeof navigator === "undefined") return false;
  const ua = navigator.userAgent || "";
  const platform = (navigator as Navigator & { userAgentData?: { platform?: string } })
    .userAgentData?.platform;
  return /Mac|iPhone|iPad|iPod/.test(`${platform ?? ""} ${navigator.platform} ${ua}`);
}

function isForcedLeaflet(): boolean {
  if (typeof location === "undefined") return false;
  return new URLSearchParams(location.search).get("map") === "leaflet";
}

export function MapCanvas(props: Props) {
  const { onFallbackModeChange, ...mapProps } = props;
  const [mode, setMode] = useState<"maplibre" | "fallback" | "checking">(
    "checking",
  );
  const onFallbackModeChangeRef = useRef(onFallbackModeChange);
  onFallbackModeChangeRef.current = onFallbackModeChange;

  useEffect(() => {
    // macOS Tauri WKWebView / software GL / ?map=leaflet: prefer Leaflet (DOM tiles).
    // Headless SwiftShader often passes readPixels then paints solid gray.
    if (
      isForcedLeaflet() ||
      isAppleWebKitTauri() ||
      isSoftwareWebgl() ||
      !webglActuallyWorks()
    ) {
      setMode("fallback");
      return;
    }
    setMode("maplibre");
  }, []);

  useEffect(() => {
    if (mode === "checking") return;
    onFallbackModeChangeRef.current?.(
      mode === "fallback" && !isAppleWebKitTauri() && !isForcedLeaflet(),
    );
  }, [mode]);

  if (mode === "checking") {
    return (
      <div className="absolute inset-0 grid place-items-center bg-[var(--pom-tray)] text-sm text-[var(--pom-muted)]">
        지도 준비 중…
      </div>
    );
  }

  if (mode === "fallback") {
    return (
      <MapViewFallback
        photos={mapProps.photos}
        selectedIds={mapProps.selectedIds}
        baseMap={mapProps.baseMap}
        flyToRequest={mapProps.flyToRequest}
        fitRequest={mapProps.fitRequest ?? null}
        zoomRequest={mapProps.zoomRequest ?? null}
        onZoomBoundsChange={mapProps.onZoomBoundsChange}
        fitPadding={mapProps.fitPadding}
        placing={mapProps.placing}
        showBreadcrumb={mapProps.showBreadcrumb}
        gpxLine={mapProps.gpxLine ?? null}
        onMapClick={mapProps.onMapClick}
        onClusterClick={mapProps.onClusterClick}
        onClusterMove={mapProps.onClusterMove}
        onPinClick={mapProps.onPinClick}
        onPinMove={mapProps.onPinMove}
        onDropPhotos={mapProps.onDropPhotos}
        onDirectionChange={mapProps.onDirectionChange}
      />
    );
  }

  return (
    <MapView
      {...mapProps}
      onFatalMapError={() => setMode("fallback")}
    />
  );
}
