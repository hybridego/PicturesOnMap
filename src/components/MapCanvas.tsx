import { Suspense, lazy, useEffect, useRef, useState } from "react";
import { isSoftwareWebgl, webglActuallyWorks } from "../lib/webgl";
import { isTauri } from "../lib/tauriApi";
import type { BaseMapMode, GpsPoint, Photo } from "../lib/types";

const loadMapView = () =>
  import("./MapView").then((m) => ({ default: m.MapView }));
const loadMapViewFallback = () =>
  import("./MapViewFallback").then((m) => ({ default: m.MapViewFallback }));

const LazyMapView = lazy(loadMapView);
const LazyMapViewFallback = lazy(loadMapViewFallback);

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
  gpxSegments?: GpsPoint[][] | null;
  onMapClick: (gps: GpsPoint) => void;
  onClusterClick: (ids: string[]) => void;
  onClusterMove: (ids: string[], to: GpsPoint, from: GpsPoint) => void;
  onPinClick: (id: string, additive: boolean) => void;
  onPinMove: (id: string, gps: GpsPoint) => void;
  onDropPhotos: (ids: string[], gps: GpsPoint) => void;
  onDirectionChange: (id: string, degrees: number) => void;
  onPinContextMenu?: (ids: string[], clientX: number, clientY: number) => void;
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

function resolveInitialMapMode(): "maplibre" | "fallback" {
  // macOS Tauri WKWebView / software GL / ?map=leaflet: prefer Leaflet (DOM tiles).
  // Headless SwiftShader often passes readPixels then paints solid gray.
  if (
    isForcedLeaflet() ||
    isAppleWebKitTauri() ||
    isSoftwareWebgl() ||
    !webglActuallyWorks()
  ) {
    return "fallback";
  }
  return "maplibre";
}

// Preload the selected map engine chunk immediately at module evaluation time
// so initial mount has minimal latency.
const initialMode = resolveInitialMapMode();
if (typeof window !== "undefined") {
  void (initialMode === "fallback" ? loadMapViewFallback() : loadMapView());
}

const mapLoadingFallback = (
  <div className="absolute inset-0 grid place-items-center bg-[var(--pom-tray)] text-sm text-[var(--pom-muted)]">
    지도 준비 중…
  </div>
);

export function MapCanvas(props: Props) {
  const { onFallbackModeChange, ...mapProps } = props;
  const [mode, setMode] = useState<"maplibre" | "fallback">(resolveInitialMapMode);
  const onFallbackModeChangeRef = useRef(onFallbackModeChange);
  onFallbackModeChangeRef.current = onFallbackModeChange;

  useEffect(() => {
    onFallbackModeChangeRef.current?.(
      mode === "fallback" && !isAppleWebKitTauri() && !isForcedLeaflet(),
    );
  }, [mode]);

  if (mode === "fallback") {
    return (
      <Suspense fallback={mapLoadingFallback}>
        <LazyMapViewFallback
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
          gpxSegments={mapProps.gpxSegments ?? null}
          onMapClick={mapProps.onMapClick}
          onClusterClick={mapProps.onClusterClick}
          onClusterMove={mapProps.onClusterMove}
          onPinClick={mapProps.onPinClick}
          onPinMove={mapProps.onPinMove}
          onDropPhotos={mapProps.onDropPhotos}
          onDirectionChange={mapProps.onDirectionChange}
          onPinContextMenu={mapProps.onPinContextMenu}
        />
      </Suspense>
    );
  }

  return (
    <Suspense fallback={mapLoadingFallback}>
      <LazyMapView
        {...mapProps}
        onFatalMapError={() => setMode("fallback")}
      />
    </Suspense>
  );
}
