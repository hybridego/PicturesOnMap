import { useEffect, useState } from "react";
import { MapView } from "./MapView";
import { MapViewFallback } from "./MapViewFallback";
import type { BaseMapMode, GpsPoint, Photo } from "../lib/types";

type Props = {
  photos: Photo[];
  selectedIds: Set<string>;
  baseMap: BaseMapMode;
  flyToRequest: { gps: GpsPoint; nonce: number } | null;
  placing: boolean;
  onMapClick: (gps: GpsPoint) => void;
  onClusterClick: (ids: string[]) => void;
  onPinClick: (id: string, additive: boolean) => void;
  onDropPhotos: (ids: string[], gps: GpsPoint) => void;
};

function webglAvailable(): boolean {
  try {
    const canvas = document.createElement("canvas");
    const gl =
      canvas.getContext("webgl2", { failIfMajorPerformanceCaveat: false }) ||
      canvas.getContext("webgl", { failIfMajorPerformanceCaveat: false }) ||
      canvas.getContext("experimental-webgl");
    return !!gl;
  } catch {
    return false;
  }
}

export function MapCanvas(props: Props) {
  const [mode, setMode] = useState<"maplibre" | "fallback" | "checking">(
    "checking",
  );

  useEffect(() => {
    setMode(webglAvailable() ? "maplibre" : "fallback");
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
          placing={props.placing}
          onMapClick={props.onMapClick}
          onPinClick={props.onPinClick}
          onDropPhotos={props.onDropPhotos}
        />
        <div className="pointer-events-none absolute bottom-40 left-4 z-10 rounded-full border border-[var(--pom-line)] bg-white/90 px-2.5 py-1 text-[10px] text-[var(--pom-muted)] shadow">
          WebGL 불가 → DOM 타일 폴백 (클러스터는 MapLibre 경로에서 지원)
        </div>
      </>
    );
  }

  return <MapView {...props} />;
}
