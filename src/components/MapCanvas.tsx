import { useEffect, useState } from "react";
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
  placing: boolean;
  showBreadcrumb: boolean;
  gpxLine?: GpsPoint[] | null;
  onMapClick: (gps: GpsPoint) => void;
  onClusterClick: (ids: string[]) => void;
  onPinClick: (id: string, additive: boolean) => void;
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

export function MapCanvas(props: Props) {
  const [mode, setMode] = useState<"maplibre" | "fallback" | "checking">(
    "checking",
  );

  useEffect(() => {
    // macOS Tauri WKWebView / software GL: prefer Leaflet (DOM tiles).
    // Headless SwiftShader often passes readPixels then paints solid gray.
    if (isAppleWebKitTauri() || isSoftwareWebgl() || !webglActuallyWorks()) {
      setMode("fallback");
      return;
    }
    setMode("maplibre");
  }, []);

  if (mode === "checking") {
    return (
      <div className="absolute inset-0 grid place-items-center bg-[#eef3f6] text-sm text-[var(--pom-muted)]">
        지도 준비 중…
      </div>
    );
  }

  if (mode === "fallback") {
    return (
      <>
        <MapViewFallback
          photos={props.photos}
          selectedIds={props.selectedIds}
          baseMap={props.baseMap}
          flyToRequest={props.flyToRequest}
          fitRequest={props.fitRequest ?? null}
          placing={props.placing}
          showBreadcrumb={props.showBreadcrumb}
          gpxLine={props.gpxLine ?? null}
          onMapClick={props.onMapClick}
          onClusterClick={props.onClusterClick}
          onPinClick={props.onPinClick}
          onDropPhotos={props.onDropPhotos}
          onDirectionChange={props.onDirectionChange}
        />
        {isAppleWebKitTauri() ? null : (
          <div className="pointer-events-none absolute bottom-40 left-4 z-10 rounded-full border border-[var(--pom-line)] bg-white/90 px-2.5 py-1 text-[10px] text-[var(--pom-muted)] shadow">
            WebGL 불가 → DOM 타일 폴백
          </div>
        )}
      </>
    );
  }

  return (
    <MapView
      {...props}
      onFatalMapError={() => setMode("fallback")}
    />
  );
}
