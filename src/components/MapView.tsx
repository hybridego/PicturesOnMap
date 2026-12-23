import { useEffect, useMemo, useRef, useState } from "react";
import maplibregl, {
  type GeoJSONSource,
  type Map as MlMap,
  type MapMouseEvent,
} from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import type { BaseMapMode, FlyToRequest, GpsPoint, Photo } from "../lib/types";
import {
  clampMapPadding,
  getSafeViewport,
  MAPLIBRE_PHOTO_MIN_ZOOM,
  MAPLIBRE_SEARCH_MIN_ZOOM,
  MAPLIBRE_SINGLE_FIT_ZOOM,
  planMapFlyTo,
  type MapPadding,
} from "../lib/mapNavigation";
import { styleForBaseMap } from "../lib/mapStyles";
import { breadcrumbCoords } from "../lib/timeAbsorb";
import {
  bearingBetween,
  fovWedgeRing,
  wedgeRangeMeters,
} from "../lib/directionWedge";
import {
  computeClusterMoveUpdates,
  stackInfoById,
  type StackInfo,
} from "../lib/markerLayout";
import { clusterPinHtml, singlePinHtml } from "../lib/pinMarkup";
import {
  cancelPlaceDrag,
  endPlaceDrag,
  getPlaceDrag,
  subscribePlaceDrag,
} from "../lib/placeDrag";
import { mapCanvasLooksBlank } from "../lib/webgl";

type FitPadding = MapPadding;

function clampMapLibrePadding(map: MlMap, raw?: FitPadding): FitPadding {
  const canvas = map.getCanvas();
  const w = canvas.clientWidth || map.getContainer().clientWidth || 0;
  const h = canvas.clientHeight || map.getContainer().clientHeight || 0;
  return clampMapPadding(w, h, raw);
}

type Props = {
  photos: Photo[];
  selectedIds: Set<string>;
  baseMap: BaseMapMode;
  flyToRequest: FlyToRequest | null;
  fitRequest?: { points: GpsPoint[]; nonce: number } | null;
  zoomRequest?: { delta: 1 | -1; nonce: number } | null;
  onZoomBoundsChange?: (bounds: { canZoomIn: boolean; canZoomOut: boolean }) => void;
  fitPadding?: FitPadding;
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
  onFatalMapError?: () => void;
};

type PinDragState = {
  mode: "move" | "direction" | "ignore";
  origin: GpsPoint;
  currentGps?: GpsPoint;
  bearing: number | null;
  memberIds?: string[];
  clusterOrigin?: GpsPoint;
};

type ActiveClusterDrag = {
  clusterId: number;
  origin: GpsPoint;
  memberIds: string[];
  ignored: boolean;
};

type PendingMovedCluster = {
  clusterId: number;
  target: [number, number];
  movedAt: number;
};

function isPointOverMap(el: HTMLElement, x: number, y: number): boolean {
  const rect = el.getBoundingClientRect();
  if (x < rect.left || x > rect.right || y < rect.top || y > rect.bottom) {
    return false;
  }
  const hit = document.elementFromPoint(x, y);
  return hit !== null && el.contains(hit);
}

type FeatureProps = {
  id: string;
  thumb: string;
  name: string;
};

function toFeatureCollection(photos: Photo[]) {
  return {
    type: "FeatureCollection" as const,
    features: photos
      .filter((p) => p.gps)
      .map((p) => ({
        type: "Feature" as const,
        properties: {
          id: p.id,
          thumb: p.thumbUrl ?? "",
          name: p.name,
        } satisfies FeatureProps,
        geometry: {
          type: "Point" as const,
          coordinates: [p.gps!.lon, p.gps!.lat],
        },
      })),
  };
}

function photoSourceSignature(photos: Photo[]): string {
  let out = "";
  for (const p of photos) {
    if (!p.gps) continue;
    out += `${p.id}:${p.gps.lat},${p.gps.lon}:${p.thumbUrl ?? ""}:${p.name}|`;
  }
  return out;
}

function isFatalMapError(msg: string): boolean {
  return /webgl|context|shader|framebuffer|ajax|fetch|network|failed to fetch|load.*style|style.*load|source.*error|tile.*error|abort/i.test(
    msg,
  );
}

export function MapView({
  photos,
  selectedIds,
  baseMap,
  flyToRequest,
  fitRequest,
  zoomRequest,
  onZoomBoundsChange,
  fitPadding,
  placing,
  showBreadcrumb,
  gpxLine,
  gpxSegments,
  onMapClick,
  onClusterClick,
  onClusterMove,
  onPinClick,
  onPinMove,
  onDropPhotos,
  onDirectionChange,
  onPinContextMenu,
  onFatalMapError,
}: Props) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MlMap | null>(null);
  const markersRef = useRef<globalThis.Map<string, maplibregl.Marker>>(
    new globalThis.Map(),
  );
  const clusterMarkersRef = useRef<globalThis.Map<number, maplibregl.Marker>>(
    new globalThis.Map(),
  );
  const clusterMembersRef = useRef<globalThis.Map<number, string[]>>(
    new globalThis.Map(),
  );
  const clusterCoordsRef = useRef<globalThis.Map<number, GpsPoint>>(
    new globalThis.Map(),
  );
  const clusterCountsRef = useRef<globalThis.Map<number, number>>(
    new globalThis.Map(),
  );
  const activeClusterDragRef = useRef<ActiveClusterDrag | null>(null);
  const pendingMovedClusterRef = useRef<PendingMovedCluster | null>(null);
  const clusterSyncSeqRef = useRef(0);
  const onMapClickRef = useRef(onMapClick);
  const onClusterClickRef = useRef(onClusterClick);
  const onClusterMoveRef = useRef(onClusterMove);
  const onPinClickRef = useRef(onPinClick);
  const onPinMoveRef = useRef(onPinMove);
  const onDropPhotosRef = useRef(onDropPhotos);
  const onDirectionChangeRef = useRef(onDirectionChange);
  const onPinContextMenuRef = useRef(onPinContextMenu);
  const onFatalMapErrorRef = useRef(onFatalMapError);
  const onZoomBoundsChangeRef = useRef(onZoomBoundsChange);
  const fitPaddingRef = useRef(fitPadding);
  const placingRef = useRef(placing);
  const photosRef = useRef(photos);
  const photosById = useMemo(
    () => new globalThis.Map(photos.map((p) => [p.id, p])),
    [photos],
  );
  const photosByIdRef = useRef<globalThis.Map<string, Photo>>(photosById);
  const stacks = useMemo(() => stackInfoById(photos), [photos]);
  const stacksRef = useRef<globalThis.Map<string, StackInfo>>(stacks);
  const selectedIdsRef = useRef(selectedIds);
  const peersByIdRef = useRef<globalThis.Map<string, string[]>>(new globalThis.Map());
  const styleReadyRef = useRef(false);
  const fatalFiredRef = useRef(false);
  const fittedGpxRef = useRef<GpsPoint[] | null>(null);
  const altKeyRef = useRef(false);
  const dragStateRef = useRef<globalThis.Map<string, PinDragState>>(
    new globalThis.Map(),
  );
  const lastDragEndAtRef = useRef(0);
  const baseMapRef = useRef<BaseMapMode>("map");
  const showBreadcrumbRef = useRef(showBreadcrumb);
  const gpxLineRef = useRef(gpxLine);
  const gpxSegmentsRef = useRef(gpxSegments);
  const lastSourceSigRef = useRef("");
  const scheduleRefreshRef = useRef<((withFov?: boolean) => void) | null>(null);
  const pendingZoomTargetRef = useRef<number | null>(null);
  const [placeDragging, setPlaceDragging] = useState(() => !!getPlaceDrag());

  photosRef.current = photos;
  photosByIdRef.current = photosById;
  stacksRef.current = stacks;
  selectedIdsRef.current = selectedIds;
  showBreadcrumbRef.current = showBreadcrumb;
  gpxLineRef.current = gpxLine;
  gpxSegmentsRef.current = gpxSegments;
  onZoomBoundsChangeRef.current = onZoomBoundsChange;
  fitPaddingRef.current = fitPadding;

  useEffect(() => {
    onMapClickRef.current = onMapClick;
    onClusterClickRef.current = onClusterClick;
    onClusterMoveRef.current = onClusterMove;
    onPinClickRef.current = onPinClick;
    onPinMoveRef.current = onPinMove;
    onDropPhotosRef.current = onDropPhotos;
    onDirectionChangeRef.current = onDirectionChange;
    onPinContextMenuRef.current = onPinContextMenu;
    onFatalMapErrorRef.current = onFatalMapError;
    placingRef.current = placing;
  });

  useEffect(() => {
    return subscribePlaceDrag(() => {
      setPlaceDragging(!!getPlaceDrag());
    });
  }, []);

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    const fireFatal = () => {
      if (fatalFiredRef.current) return;
      fatalFiredRef.current = true;
      onFatalMapErrorRef.current?.();
    };

    const map = new maplibregl.Map({
      container: containerRef.current,
      style: styleForBaseMap("map"),
      center: [127.0, 36.5],
      zoom: 6.2,
      minZoom: 2,
      attributionControl: false,
    });
    mapRef.current = map;

    const emitZoomBounds = () => {
      const z = map.getZoom();
      if (containerRef.current) {
        containerRef.current.dataset.pomZoom = String(Math.round(z * 100) / 100);
      }
      onZoomBoundsChangeRef.current?.({
        canZoomIn: z < map.getMaxZoom() - 1e-3,
        canZoomOut: z > map.getMinZoom() + 1e-3,
      });
    };
    emitZoomBounds();

    let refreshRafId = 0;
    let needsFovRefresh = false;

    const runMarkerSync = () => {
      if (!mapRef.current || fatalFiredRef.current || !styleReadyRef.current) {
        return;
      }
      syncHtmlMarkers(
        map,
        photosRef.current,
        stacksRef.current,
        selectedIdsRef.current,
        markersRef.current,
        dragStateRef.current,
        altKeyRef,
        lastDragEndAtRef,
        photosRef,
        photosByIdRef,
        selectedIdsRef,
        peersByIdRef,
        (id, additive) => onPinClickRef.current(id, additive),
        (ids) => onClusterClickRef.current(ids),
        (id, gps) => onPinMoveRef.current(id, gps),
        (ids, to, from) => onClusterMoveRef.current(ids, to, from),
        (id, deg) => onDirectionChangeRef.current(id, deg),
        (ids, x, y) => onPinContextMenuRef.current?.(ids, x, y),
      );
      void syncClusterMarkers(
        map,
        mapRef,
        clusterMarkersRef.current,
        clusterMembersRef.current,
        clusterCoordsRef.current,
        clusterCountsRef.current,
        activeClusterDragRef,
        pendingMovedClusterRef,
        dragStateRef.current,
        altKeyRef,
        clusterSyncSeqRef,
        photosRef,
        photosByIdRef,
        selectedIdsRef,
        lastDragEndAtRef,
        (ids) => onClusterClickRef.current(ids),
        (ids, to, from) => onClusterMoveRef.current(ids, to, from),
        (ids, x, y) => onPinContextMenuRef.current?.(ids, x, y),
      );
      if (needsFovRefresh) {
        needsFovRefresh = false;
        syncFovOverlay(
          map,
          photosRef.current,
          selectedIdsRef.current,
          dragStateRef.current,
        );
      }
    };

    const scheduleRefresh = (withFov = false) => {
      if (withFov) needsFovRefresh = true;
      if (refreshRafId) return;
      refreshRafId = window.requestAnimationFrame(() => {
        refreshRafId = 0;
        runMarkerSync();
      });
    };
    scheduleRefreshRef.current = scheduleRefresh;

    const onSourceData = (e: { sourceId?: string; isSourceLoaded?: boolean }) => {
      if (e.sourceId === "photos" && e.isSourceLoaded) {
        scheduleRefresh(false);
      }
    };
    const onMoveOrZoomEnd = () => {
      scheduleRefresh(true);
    };

    const onZoomEnd = () => {
      pendingZoomTargetRef.current = null;
      emitZoomBounds();
    };

    map.on("sourcedata", onSourceData);
    map.on("moveend", onMoveOrZoomEnd);
    map.on("zoomend", onMoveOrZoomEnd);
    map.on("zoomend", onZoomEnd);

    map.on("error", (e) => {
      const err = e.error as Error | undefined;
      const msg = String(err?.message ?? err ?? e);
      console.warn("[MapView]", msg);
      if (isFatalMapError(msg)) fireFatal();
    });

    const watchdog = window.setTimeout(() => {
      if (!styleReadyRef.current) {
        console.warn("[MapView] style load timeout → Leaflet fallback");
        fireFatal();
      }
    }, 5000);

    map.on("load", () => {
      styleReadyRef.current = true;
      window.clearTimeout(watchdog);
      ensurePhotoLayers(map);
      ensureOverlayLayers(map);
      const source = map.getSource("photos") as GeoJSONSource | undefined;
      if (source) {
        lastSourceSigRef.current = photoSourceSignature(photosRef.current);
        source.setData(toFeatureCollection(photosRef.current) as never);
      }
      syncBreadcrumbOverlay(map, photosRef.current, showBreadcrumbRef.current);
      syncGpxOverlay(map, gpxLineRef.current, gpxSegmentsRef.current);
      syncFovOverlay(
        map,
        photosRef.current,
        selectedIdsRef.current,
        dragStateRef.current,
      );
      scheduleRefresh(false);
      emitZoomBounds();
      map.resize();
    });

    map.on("idle", () => {
      styleReadyRef.current = true;
      // Tiles may fetch while WebGL still paints uniform gray — fall back to Leaflet.
      window.setTimeout(() => {
        if (fatalFiredRef.current || !mapRef.current) return;
        try {
          if (mapCanvasLooksBlank(map.getCanvas())) {
            console.warn("[MapView] blank canvas after idle → Leaflet fallback");
            fireFatal();
          }
        } catch {
          /* ignore */
        }
      }, 600);
    });

    const ro =
      typeof ResizeObserver !== "undefined"
        ? new ResizeObserver(() => map.resize())
        : null;
    if (containerRef.current) ro?.observe(containerRef.current);
    const resizeTimers = [50, 200, 600].map((ms) =>
      window.setTimeout(() => map.resize(), ms),
    );

    map.on("click", "clusters", async (e) => {
      e.originalEvent.stopPropagation();
      if (performance.now() - lastDragEndAtRef.current < 150) return;
      const feature = e.features?.[0];
      if (!feature || feature.geometry.type !== "Point") return;
      const source = map.getSource("photos") as GeoJSONSource | undefined;
      if (!source) return;
      const clusterId = feature.properties?.cluster_id as number;
      const count = Number(feature.properties?.point_count ?? 200);
      try {
        const leaves = await source.getClusterLeaves(
          clusterId,
          Math.max(count, 1),
          0,
        );
        const ids = leaves
          .map((f) => String(f.properties?.id ?? ""))
          .filter(Boolean);
        if (ids.length) onClusterClickRef.current(ids);
      } catch {
        /* cluster invalidated mid-click */
      }
    });

    map.on("click", "unclustered-hit", (e) => {
      if (performance.now() - lastDragEndAtRef.current < 150) return;
      const feats = (
        e as MapMouseEvent & {
          features?: Array<{ properties?: { id?: string } }>;
        }
      ).features;
      const id = feats?.[0]?.properties?.id;
      if (!id) return;
      e.originalEvent.stopPropagation();
      onPinClickRef.current(
        id,
        e.originalEvent.metaKey || e.originalEvent.ctrlKey,
      );
    });

    map.on("click", (e) => {
      if (performance.now() - lastDragEndAtRef.current < 150) return;
      if (!placingRef.current && selectedIdsRef.current.size === 0) return;
      const target =
        e.originalEvent?.target instanceof Element
          ? e.originalEvent.target
          : null;
      if (target?.closest(".pom-ml-pin, .pom-ml-cluster")) return;
      const hits = map.queryRenderedFeatures(e.point, {
        layers: ["clusters", "unclustered-hit"].filter((id) => map.getLayer(id)),
      });
      if (hits.length) return;
      onMapClickRef.current({ lat: e.lngLat.lat, lon: e.lngLat.lng });
    });

    map.on("mouseenter", "clusters", () => {
      map.getCanvas().style.cursor = "grab";
    });
    map.on("mouseleave", "clusters", () => {
      map.getCanvas().style.cursor = getPlaceDrag()
        ? "copy"
        : placingRef.current
          ? "crosshair"
          : "";
    });

    const el = containerRef.current;
    const onContainerPointerDownCapture = (ev: PointerEvent) => {
      if (ev.button === 0) {
        lastDragEndAtRef.current = 0;
      }
    };
    el?.addEventListener("pointerdown", onContainerPointerDownCapture, true);
    const onKeyEvent = (ev: KeyboardEvent) => {
      altKeyRef.current = ev.altKey;
    };
    const onPointerOrMouseDown = (ev: MouseEvent | PointerEvent) => {
      altKeyRef.current = ev.altKey;
    };
    const onWindowBlur = () => {
      altKeyRef.current = false;
    };
    window.addEventListener("keydown", onKeyEvent, true);
    window.addEventListener("keyup", onKeyEvent, true);
    window.addEventListener("pointerdown", onPointerOrMouseDown, true);
    window.addEventListener("mousedown", onPointerOrMouseDown, true);
    window.addEventListener("blur", onWindowBlur);

    const onPointerUp = (ev: PointerEvent) => {
      if (!getPlaceDrag() || !el || !mapRef.current) return;
      if (!isPointOverMap(el, ev.clientX, ev.clientY)) return;
      const rect = el.getBoundingClientRect();
      const sess = endPlaceDrag();
      if (!sess?.ids.length) return;
      const point = mapRef.current.unproject([
        ev.clientX - rect.left,
        ev.clientY - rect.top,
      ]);
      onDropPhotosRef.current(sess.ids, { lat: point.lat, lon: point.lng });
    };
    const onPointerCancel = () => {
      if (getPlaceDrag()) cancelPlaceDrag();
    };
    window.addEventListener("pointerup", onPointerUp, true);
    window.addEventListener("pointercancel", onPointerCancel, true);

    return () => {
      if (refreshRafId) window.cancelAnimationFrame(refreshRafId);
      scheduleRefreshRef.current = null;
      map.off("sourcedata", onSourceData);
      map.off("moveend", onMoveOrZoomEnd);
      map.off("zoomend", onMoveOrZoomEnd);
      map.off("zoomend", onZoomEnd);
      pendingZoomTargetRef.current = null;
      window.clearTimeout(watchdog);
      resizeTimers.forEach((t) => window.clearTimeout(t));
      ro?.disconnect();
      el?.removeEventListener("pointerdown", onContainerPointerDownCapture, true);
      window.removeEventListener("keydown", onKeyEvent, true);
      window.removeEventListener("keyup", onKeyEvent, true);
      window.removeEventListener("pointerdown", onPointerOrMouseDown, true);
      window.removeEventListener("mousedown", onPointerOrMouseDown, true);
      window.removeEventListener("blur", onWindowBlur);
      window.removeEventListener("pointerup", onPointerUp, true);
      window.removeEventListener("pointercancel", onPointerCancel, true);
      dragStateRef.current.clear();
      activeClusterDragRef.current = null;
      pendingMovedClusterRef.current = null;
      clusterSyncSeqRef.current += 1;
      clusterMarkersRef.current.forEach((m) => m.remove());
      clusterMarkersRef.current.clear();
      clusterMembersRef.current.clear();
      clusterCoordsRef.current.clear();
      clusterCountsRef.current.clear();
      markersRef.current.forEach((m) => m.remove());
      markersRef.current.clear();
      map.remove();
      mapRef.current = null;
    };
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || fatalFiredRef.current) return;
    if (baseMapRef.current === baseMap) return;
    baseMapRef.current = baseMap;
    const onStyleIdle = () => {
      scheduleRefreshRef.current?.(true);
    };
    const onStyleData = () => {
      ensurePhotoLayers(map);
      ensureOverlayLayers(map);
      const source = map.getSource("photos") as GeoJSONSource | undefined;
      if (source) {
        lastSourceSigRef.current = photoSourceSignature(photosRef.current);
        source.setData(toFeatureCollection(photosRef.current) as never);
      }
      syncBreadcrumbOverlay(map, photosRef.current, showBreadcrumbRef.current);
      syncGpxOverlay(map, gpxLineRef.current, gpxSegmentsRef.current);
      syncFovOverlay(
        map,
        photosRef.current,
        selectedIdsRef.current,
        dragStateRef.current,
      );
      map.off("idle", onStyleIdle);
      map.once("idle", onStyleIdle);
      map.resize();
      styleReadyRef.current = true;
    };
    let pendingStyleData: (() => void) | null = null;
    const apply = () => {
      const style = styleForBaseMap(baseMap);
      const center = map.getCenter();
      const zoom = map.getZoom();
      styleReadyRef.current = false;
      activeClusterDragRef.current = null;
      pendingMovedClusterRef.current = null;
      clusterSyncSeqRef.current += 1;
      clusterMarkersRef.current.forEach((m) => m.remove());
      clusterMarkersRef.current.clear();
      clusterMembersRef.current.clear();
      clusterCoordsRef.current.clear();
      clusterCountsRef.current.clear();
      map.setStyle(style as never);
      pendingStyleData = () => {
        pendingStyleData = null;
        map.jumpTo({ center, zoom });
        onStyleData();
      };
      map.once("styledata", pendingStyleData);
    };
    if (map.isStyleLoaded()) apply();
    else map.once("load", apply);
    return () => {
      if (pendingStyleData) map.off("styledata", pendingStyleData);
      map.off("load", apply);
      map.off("idle", onStyleIdle);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [baseMap]);

  // Sync GeoJSON "photos" cluster source only when placed photo coordinates/labels actually change.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || fatalFiredRef.current) return;
    const nextSig = photoSourceSignature(photos);
    if (nextSig === lastSourceSigRef.current) return;
    const onIdleSync = () => {
      scheduleRefreshRef.current?.(false);
    };
    const pushPhotos = () => {
      if (!styleReadyRef.current) return;
      const source = map.getSource("photos") as GeoJSONSource | undefined;
      if (!source) return;
      lastSourceSigRef.current = photoSourceSignature(photosRef.current);
      source.setData(toFeatureCollection(photos) as never);
      // GeoJSON clustering runs in a worker; refresh HTML pins/clusters once rendered.
      map.off("idle", onIdleSync);
      map.once("idle", onIdleSync);
      scheduleRefreshRef.current?.(false);
    };
    if (styleReadyRef.current && map.getSource("photos")) {
      pushPhotos();
    } else {
      map.once("idle", pushPhotos);
    }
    return () => {
      map.off("idle", pushPhotos);
      map.off("idle", onIdleSync);
    };
  }, [photos]);

  // Sync breadcrumb polyline only when `photos` or `showBreadcrumb` changes.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || fatalFiredRef.current || !styleReadyRef.current) return;
    syncBreadcrumbOverlay(map, photos, showBreadcrumb);
  }, [photos, showBreadcrumb]);

  // Sync GPX polyline only when `gpxLine` or `gpxSegments` changes.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || fatalFiredRef.current || !styleReadyRef.current) return;
    syncGpxOverlay(map, gpxLine, gpxSegments);
  }, [gpxLine, gpxSegments]);

  // Sync HTML markers, cluster selection rings, and FOV wedges on photo or selection changes.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || fatalFiredRef.current || !styleReadyRef.current) return;
    scheduleRefreshRef.current?.(true);
  }, [photos, selectedIds]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !gpxLine || gpxLine.length === 0 || fatalFiredRef.current) {
      fittedGpxRef.current = null;
      return;
    }
    if (fittedGpxRef.current === gpxLine) return;
    fittedGpxRef.current = gpxLine;
    pendingZoomTargetRef.current = null;
    const bounds = new maplibregl.LngLatBounds();
    for (const pt of gpxLine) {
      bounds.extend([pt.lon, pt.lat]);
    }
    if (!bounds.isEmpty()) {
      map.fitBounds(bounds, {
        padding: clampMapLibrePadding(map, fitPaddingRef.current),
      });
    }
  }, [gpxLine]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !zoomRequest || fatalFiredRef.current) return;
    const base = pendingZoomTargetRef.current ?? map.getZoom();
    const target = Math.min(
      map.getMaxZoom(),
      Math.max(map.getMinZoom(), Math.round(base) + zoomRequest.delta),
    );
    if (
      pendingZoomTargetRef.current === null &&
      Math.abs(target - map.getZoom()) < 1e-3
    ) {
      return;
    }
    pendingZoomTargetRef.current = target;
    map.easeTo({ zoom: target, duration: 250 });
  }, [zoomRequest]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !flyToRequest || fatalFiredRef.current) return;
    pendingZoomTargetRef.current = null;
    map.stop();
    const canvas = map.getCanvas();
    const width = canvas.clientWidth || map.getContainer().clientWidth || 0;
    const height = canvas.clientHeight || map.getContainer().clientHeight || 0;
    const targetLngLat: [number, number] = [
      flyToRequest.gps.lon,
      flyToRequest.gps.lat,
    ];
    const targetScreenPt = map.project(targetLngLat);
    const plan = planMapFlyTo({
      mode: flyToRequest.mode,
      currentZoom: map.getZoom(),
      minZoom: map.getMinZoom(),
      maxZoom: map.getMaxZoom(),
      containerWidth: width,
      containerHeight: height,
      padding: fitPaddingRef.current,
      targetScreenPt,
      photoMinZoom: MAPLIBRE_PHOTO_MIN_ZOOM,
      searchMinZoom: MAPLIBRE_SEARCH_MIN_ZOOM,
    });

    if (plan.kind === "none") return;

    if (plan.kind === "nudge") {
      const curCenterPt = map.project(map.getCenter());
      const nextCenter = map.unproject([
        curCenterPt.x + plan.panDeltaX,
        curCenterPt.y + plan.panDeltaY,
      ]);
      map.easeTo({
        center: nextCenter,
        essential: true,
        duration: plan.durationMs,
      });
      return;
    }

    if (plan.kind === "pan") {
      map.easeTo({
        center: targetLngLat,
        offset: [plan.safeCenterOffsetX, plan.safeCenterOffsetY],
        essential: true,
        duration: plan.durationMs,
      });
      return;
    }

    map.flyTo({
      center: targetLngLat,
      zoom: plan.zoom,
      offset: [plan.safeCenterOffsetX, plan.safeCenterOffsetY],
      essential: true,
      duration: plan.durationMs,
    });
  }, [flyToRequest]);

  useEffect(() => {
    const map = mapRef.current;
    if (
      !map ||
      !fitRequest ||
      fitRequest.points.length === 0 ||
      fatalFiredRef.current
    ) {
      return;
    }
    pendingZoomTargetRef.current = null;
    if (fitRequest.points.length === 1) {
      const pt = fitRequest.points[0];
      const canvas = map.getCanvas();
      const width = canvas.clientWidth || map.getContainer().clientWidth || 0;
      const height = canvas.clientHeight || map.getContainer().clientHeight || 0;
      const safe = getSafeViewport(width, height, fitPaddingRef.current);
      map.flyTo({
        center: [pt.lon, pt.lat],
        zoom: MAPLIBRE_SINGLE_FIT_ZOOM,
        offset: [safe.centerX - width / 2, safe.centerY - height / 2],
        essential: true,
        duration: 750,
      });
    } else {
      const bounds = new maplibregl.LngLatBounds();
      for (const pt of fitRequest.points) {
        bounds.extend([pt.lon, pt.lat]);
      }
      if (!bounds.isEmpty()) {
        map.fitBounds(bounds, {
          padding: clampMapLibrePadding(map, fitPaddingRef.current),
          maxZoom: 16,
          duration: 900,
        });
      }
    }
  }, [fitRequest]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const cursor = placeDragging ? "copy" : placing ? "crosshair" : "";
    map.getCanvas().style.cursor = cursor;
    if (containerRef.current) containerRef.current.style.cursor = cursor;
  }, [placing, placeDragging]);

  return (
    <div
      ref={containerRef}
      data-testid="pom-map"
      className="absolute inset-0 z-0 bg-[#1c1c1e]"
    />
  );
}

function ensurePhotoLayers(map: MlMap) {
  if (map.getSource("photos")) return;
  map.addSource("photos", {
    type: "geojson",
    data: toFeatureCollection([]),
    cluster: true,
    // Keep same/near spots clustered until very close — no fake spiral offsets.
    clusterMaxZoom: 18,
    clusterRadius: 56,
  });
  // Invisible query/hit layer for GeoJSON clusters; rendered via stacked HTML markers.
  map.addLayer({
    id: "clusters",
    type: "circle",
    source: "photos",
    filter: ["has", "point_count"],
    paint: {
      "circle-radius": 26,
      "circle-opacity": 0,
      "circle-stroke-width": 0,
    },
  });
  map.addLayer({
    id: "unclustered-hit",
    type: "circle",
    source: "photos",
    filter: ["!", ["has", "point_count"]],
    paint: { "circle-radius": 22, "circle-opacity": 0 },
  });
}

function ensureOverlayLayers(map: MlMap) {
  if (!map.getSource("breadcrumb")) {
    map.addSource("breadcrumb", {
      type: "geojson",
      data: { type: "FeatureCollection", features: [] },
    });
    map.addLayer({
      id: "breadcrumb-line",
      type: "line",
      source: "breadcrumb",
      paint: {
        "line-color": "#f0a324",
        "line-width": 2,
        "line-opacity": 0.85,
        "line-dasharray": [1.2, 1.6],
      },
    });
  }
  if (!map.getSource("fov")) {
    map.addSource("fov", {
      type: "geojson",
      data: { type: "FeatureCollection", features: [] },
    });
    map.addLayer({
      id: "fov-fill",
      type: "fill",
      source: "fov",
      paint: {
        "fill-color": "#e8921c",
        "fill-opacity": 0.22,
      },
    });
    map.addLayer({
      id: "fov-line",
      type: "line",
      source: "fov",
      paint: {
        "line-color": "#f5ad38",
        "line-width": 1.25,
        "line-opacity": 0.8,
      },
    });
  }
  if (!map.getSource("gpx-track")) {
    map.addSource("gpx-track", {
      type: "geojson",
      data: { type: "FeatureCollection", features: [] },
    });
    map.addLayer({
      id: "gpx-track-line",
      type: "line",
      source: "gpx-track",
      paint: {
        "line-color": "#378ef0",
        "line-width": 2.5,
        "line-opacity": 0.85,
      },
    });
  }
}

function syncFovOverlay(
  map: MlMap,
  photos: Photo[],
  selectedIds: Set<string>,
  dragStates: globalThis.Map<string, PinDragState>,
) {
  ensureOverlayLayers(map);
  const fov = map.getSource("fov") as GeoJSONSource | undefined;
  if (!fov) return;
  const zoom = map.getZoom();
  const features: Array<{
    type: "Feature";
    properties: { id: string };
    geometry: { type: "Polygon"; coordinates: [[number, number][]] };
  }> = [];

  for (const p of photos) {
    if (!p.gps) continue;
    const drag = dragStates.get(p.id);
    if (drag?.mode === "direction" && drag.bearing != null) {
      const rangeM = wedgeRangeMeters(drag.origin.lat, zoom + 1);
      features.push({
        type: "Feature",
        properties: { id: p.id },
        geometry: {
          type: "Polygon",
          coordinates: [fovWedgeRing(drag.origin, drag.bearing, 54, rangeM)],
        },
      });
      continue;
    }
    if (drag?.mode === "move") {
      if (selectedIds.has(p.id) && p.direction != null) {
        const pos = drag.currentGps ?? p.gps;
        const rangeM = wedgeRangeMeters(pos.lat, zoom + 1);
        features.push({
          type: "Feature",
          properties: { id: p.id },
          geometry: {
            type: "Polygon",
            coordinates: [fovWedgeRing(pos, p.direction, 54, rangeM)],
          },
        });
      }
      continue;
    }
    if (
      (!drag || drag.mode === "ignore") &&
      selectedIds.has(p.id) &&
      p.direction != null
    ) {
      const rangeM = wedgeRangeMeters(p.gps.lat, zoom + 1);
      features.push({
        type: "Feature",
        properties: { id: p.id },
        geometry: {
          type: "Polygon",
          coordinates: [fovWedgeRing(p.gps, p.direction, 54, rangeM)],
        },
      });
    }
  }
  fov.setData({ type: "FeatureCollection", features } as never);
}

function syncBreadcrumbOverlay(
  map: MlMap,
  photos: Photo[],
  showBreadcrumb: boolean,
) {
  ensureOverlayLayers(map);
  const breadcrumb = map.getSource("breadcrumb") as GeoJSONSource | undefined;
  if (!breadcrumb) return;
  if (!showBreadcrumb) {
    breadcrumb.setData({ type: "FeatureCollection", features: [] } as never);
    return;
  }
  const trail = breadcrumbCoords(photos);
  breadcrumb.setData({
    type: "FeatureCollection",
    features:
      trail.length >= 2
        ? [
            {
              type: "Feature",
              properties: {},
              geometry: {
                type: "LineString",
                coordinates: trail.map((c) => [c.lon, c.lat]),
              },
            },
          ]
        : [],
  } as never);
}

function syncGpxOverlay(
  map: MlMap,
  gpxLine?: GpsPoint[] | null,
  gpxSegments?: GpsPoint[][] | null,
) {
  ensureOverlayLayers(map);
  const gpxSource = map.getSource("gpx-track") as GeoJSONSource | undefined;
  const validSegs = (gpxSegments ?? []).filter((seg) => seg.length >= 2);
  let features: Array<{
    type: "Feature";
    properties: Record<string, never>;
    geometry:
      | { type: "LineString"; coordinates: [number, number][] }
      | { type: "MultiLineString"; coordinates: [number, number][][] };
  }> = [];
  if (validSegs.length === 1) {
    features = [
      {
        type: "Feature",
        properties: {},
        geometry: {
          type: "LineString",
          coordinates: validSegs[0].map((c) => [c.lon, c.lat]),
        },
      },
    ];
  } else if (validSegs.length > 1) {
    features = [
      {
        type: "Feature",
        properties: {},
        geometry: {
          type: "MultiLineString",
          coordinates: validSegs.map((seg) => seg.map((c) => [c.lon, c.lat])),
        },
      },
    ];
  } else if (gpxLine && gpxLine.length >= 2) {
    features = [
      {
        type: "Feature",
        properties: {},
        geometry: {
          type: "LineString",
          coordinates: gpxLine.map((c) => [c.lon, c.lat]),
        },
      },
    ];
  }
  gpxSource?.setData({
    type: "FeatureCollection",
    features,
  } as never);
}

function syncHtmlMarkers(
  map: MlMap,
  photos: Photo[],
  stacks: globalThis.Map<string, StackInfo>,
  selectedIds: Set<string>,
  markers: globalThis.Map<string, maplibregl.Marker>,
  dragStates: globalThis.Map<string, PinDragState>,
  altKeyRef: { current: boolean },
  lastDragEndAtRef: { current: number },
  photosRef: { current: Photo[] },
  photosByIdRef: { current: globalThis.Map<string, Photo> },
  selectedIdsRef: { current: Set<string> },
  peersByIdRef: { current: globalThis.Map<string, string[]> },
  onPinClick: (id: string, additive: boolean) => void,
  onClusterClick: (ids: string[]) => void,
  onPinMove: (id: string, gps: GpsPoint) => void,
  onClusterMove: (ids: string[], to: GpsPoint, from: GpsPoint) => void,
  onDirectionChange: (id: string, degrees: number) => void,
  onPinContextMenu?: (ids: string[], clientX: number, clientY: number) => void,
) {
  // One HTML pin per identical GPS (lead of stack). Never spiral-offset.
  const leads: Photo[] = [];
  const keep = new Set<string>();
  for (const p of photos) {
    if (!p.gps) continue;
    if ((stacks.get(p.id)?.index ?? 0) === 0) {
      leads.push(p);
      keep.add(p.id);
    }
  }

  for (const [id, marker] of markers) {
    if (dragStates.has(id)) continue;
    if (!keep.has(id)) {
      marker.remove();
      markers.delete(id);
    }
  }

  const unclusteredIds = new Set<string>();
  if (map.getLayer("unclustered-hit")) {
    for (const f of map.queryRenderedFeatures({ layers: ["unclustered-hit"] })) {
      const id = f.properties?.id;
      if (id) unclusteredIds.add(String(id));
    }
  } else {
    for (const p of leads) unclusteredIds.add(p.id);
  }

  for (const photo of leads) {
    const id = photo.id;
    const stack = stacks.get(id)!;
    const peerIds = stack.peers.map((p) => p.id);
    peersByIdRef.current.set(id, peerIds);

    if (dragStates.has(id)) continue;

    const selected = peerIds.some((pid) => selectedIds.has(pid));
    const isStack = stack.total > 1;
    // Show HTML thumb only when geo-cluster released this lead (or stack).
    const visible = peerIds.some((pid) => unclusteredIds.has(pid));
    const shown: [number, number] = [photo.gps!.lon, photo.gps!.lat];
    let marker = markers.get(id);
    if (!marker) {
      const el = document.createElement("button");
      el.type = "button";
      el.className = isStack ? "pom-ml-cluster" : "pom-ml-pin";
      el.draggable = false;
      el.addEventListener("click", (ev) => {
        ev.stopPropagation();
        if (performance.now() - lastDragEndAtRef.current < 150) return;
        const currentPeers = peersByIdRef.current.get(id) ?? [id];
        if (currentPeers.length > 1) onClusterClick(currentPeers);
        else onPinClick(id, ev.metaKey || ev.ctrlKey);
      });
      el.addEventListener("contextmenu", (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        const currentPeers = peersByIdRef.current.get(id) ?? [id];
        onPinContextMenu?.(currentPeers, ev.clientX, ev.clientY);
      });
      const created = new maplibregl.Marker({
        element: el,
        anchor: "bottom",
        draggable: true,
        clickTolerance: 5,
      })
        .setLngLat(shown)
        .addTo(map);
      created.on("dragstart", (ev) => {
        const cur = photosByIdRef.current.get(id);
        if (!cur?.gps) return;
        const currentPeers = peersByIdRef.current.get(id) ?? [id];
        const isStackNow = currentPeers.length > 1;
        const oe = (ev as { originalEvent?: MouseEvent }).originalEvent;
        const isAlt = Boolean(oe?.altKey || altKeyRef.current);
        const origin = { ...cur.gps };
        const mode: PinDragState["mode"] = isStackNow
          ? isAlt
            ? "ignore"
            : "move"
          : isAlt
            ? "direction"
            : "move";

        if (mode === "ignore") {
          dragStates.set(id, {
            mode: "ignore",
            origin,
            bearing: null,
            memberIds: currentPeers,
          });
          created.setLngLat([origin.lon, origin.lat]);
          return;
        }

        if (mode === "move") {
          el.classList.add("is-dragging");
          el.querySelector(".pom-cluster-shell")?.classList.add("is-dragging");
        }

        if (isStackNow) {
          for (const pid of currentPeers) {
            const p = photosByIdRef.current.get(pid);
            if (!p?.gps) continue;
            dragStates.set(pid, {
              mode: "move",
              origin: { ...p.gps },
              currentGps: { ...p.gps },
              bearing: p.direction ?? null,
              memberIds: currentPeers,
              clusterOrigin: origin,
            });
          }
        } else {
          dragStates.set(id, {
            mode,
            origin,
            bearing: cur.direction ?? null,
          });
        }
      });
      created.on("drag", () => {
        const st = dragStates.get(id);
        if (!st) return;
        if (st.mode === "ignore") {
          created.setLngLat([st.origin.lon, st.origin.lat]);
          return;
        }
        const ll = created.getLngLat();
        if (st.mode === "move") {
          if (st.memberIds && st.memberIds.length > 1) {
            const memberTargets: Array<{ id: string; gps: GpsPoint }> = [];
            for (const pid of st.memberIds) {
              const memberState = dragStates.get(pid);
              if (memberState) {
                memberTargets.push({ id: pid, gps: memberState.origin });
              }
            }
            const moved = computeClusterMoveUpdates(
              memberTargets,
              { lat: ll.lat, lon: ll.lng },
              st.clusterOrigin ?? st.origin,
            );
            let anyWedge = false;
            for (const u of moved) {
              const memberState = dragStates.get(u.id);
              if (memberState) memberState.currentGps = u.gps;
              const p = photosByIdRef.current.get(u.id);
              if (p?.direction != null && selectedIdsRef.current.has(u.id)) {
                anyWedge = true;
              }
            }
            if (anyWedge) {
              syncFovOverlay(
                map,
                photosRef.current,
                selectedIdsRef.current,
                dragStates,
              );
            }
            return;
          }
          const cur = photosByIdRef.current.get(id);
          if (cur?.direction != null && selectedIdsRef.current.has(id)) {
            st.currentGps = { lat: ll.lat, lon: ll.lng };
            syncFovOverlay(
              map,
              photosRef.current,
              selectedIdsRef.current,
              dragStates,
            );
          }
          return;
        }
        const bearing = bearingBetween(st.origin, {
          lat: ll.lat,
          lon: ll.lng,
        });
        st.bearing = bearing;
        created.setLngLat([st.origin.lon, st.origin.lat]);
        syncFovOverlay(
          map,
          photosRef.current,
          selectedIdsRef.current,
          dragStates,
        );
      });
      created.on("dragend", () => {
        const st = dragStates.get(id);
        const cur = photosByIdRef.current.get(id);
        el.classList.remove("is-dragging");
        el.querySelector(".pom-cluster-shell")?.classList.remove("is-dragging");
        if (st?.memberIds && st.memberIds.length > 1) {
          for (const pid of st.memberIds) dragStates.delete(pid);
        } else {
          dragStates.delete(id);
        }
        lastDragEndAtRef.current = performance.now();
        if (!st) return;
        if (st.mode === "ignore") {
          created.setLngLat([st.origin.lon, st.origin.lat]);
          return;
        }
        if (st.mode === "move") {
          const ll = created.getLngLat();
          const targetGps = { lat: ll.lat, lon: ll.lng };
          if (st.memberIds && st.memberIds.length > 1) {
            onClusterMove(st.memberIds, targetGps, st.clusterOrigin ?? st.origin);
          } else {
            onPinMove(id, targetGps);
          }
        } else {
          if (!cur?.gps) {
            created.remove();
            markers.delete(id);
            syncFovOverlay(
              map,
              photosRef.current,
              selectedIdsRef.current,
              dragStates,
            );
            return;
          }
          const origin = cur.gps;
          created.setLngLat([origin.lon, origin.lat]);
          if (st.bearing != null) {
            onDirectionChange(id, st.bearing);
          }
          syncFovOverlay(
            map,
            photosRef.current,
            selectedIdsRef.current,
            dragStates,
          );
        }
      });
      markers.set(id, created);
      marker = created;
    } else {
      marker.setLngLat(shown);
      marker.setDraggable(true);
    }

    const el = marker.getElement();
    el.classList.toggle("pom-ml-cluster", isStack);
    el.classList.toggle("pom-ml-pin", !isStack);
    el.style.zIndex = selected ? "2" : "1";
    el.style.display = visible ? "block" : "none";
    if (visible) {
      const html = isStack
        ? clusterPinHtml(stack.peers, stack.total, selectedIds)
        : singlePinHtml(photo, selected);
      if (el.dataset.pomHtml !== html) {
        el.innerHTML = html;
        el.dataset.pomHtml = html;
      }
    }
  }
}

async function syncClusterMarkers(
  map: MlMap,
  mapRef: { current: MlMap | null },
  clusterMarkers: globalThis.Map<number, maplibregl.Marker>,
  clusterMembers: globalThis.Map<number, string[]>,
  clusterCoords: globalThis.Map<number, GpsPoint>,
  clusterCounts: globalThis.Map<number, number>,
  activeClusterDragRef: { current: ActiveClusterDrag | null },
  pendingMovedClusterRef: { current: PendingMovedCluster | null },
  dragStates: globalThis.Map<string, PinDragState>,
  altKeyRef: { current: boolean },
  clusterSyncSeqRef: { current: number },
  photosRef: { current: Photo[] },
  photosByIdRef: { current: globalThis.Map<string, Photo> },
  selectedIdsRef: { current: Set<string> },
  lastDragEndAtRef: { current: number },
  onClusterClick: (ids: string[]) => void,
  onClusterMove: (ids: string[], to: GpsPoint, from: GpsPoint) => void,
  onPinContextMenu?: (ids: string[], clientX: number, clientY: number) => void,
) {
  const seq = ++clusterSyncSeqRef.current;

  if (!map.getLayer("clusters") || !map.getSource("photos")) {
    for (const marker of clusterMarkers.values()) marker.remove();
    clusterMarkers.clear();
    clusterMembers.clear();
    clusterCoords.clear();
    clusterCounts.clear();
    activeClusterDragRef.current = null;
    pendingMovedClusterRef.current = null;
    return;
  }

  const source = map.getSource("photos") as GeoJSONSource;
  const rawFeatures = map.queryRenderedFeatures({ layers: ["clusters"] });
  const unique = new globalThis.Map<
    number,
    { clusterId: number; count: number; coords: [number, number] }
  >();
  for (const f of rawFeatures) {
    if (f.geometry.type !== "Point") continue;
    const cid = Number(f.properties?.cluster_id);
    const count = Number(f.properties?.point_count ?? 0);
    if (!Number.isFinite(cid) || count < 2) continue;
    if (!unique.has(cid)) {
      unique.set(cid, {
        clusterId: cid,
        count,
        coords: f.geometry.coordinates as [number, number],
      });
    }
  }

  const draggingBefore = activeClusterDragRef.current?.clusterId ?? null;
  for (const [cid, marker] of clusterMarkers) {
    if (cid === draggingBefore) continue;
    if (!unique.has(cid)) {
      marker.remove();
      clusterMarkers.delete(cid);
      clusterMembers.delete(cid);
      clusterCoords.delete(cid);
      clusterCounts.delete(cid);
      if (pendingMovedClusterRef.current?.clusterId === cid) {
        pendingMovedClusterRef.current = null;
      }
    }
  }

  if (unique.size === 0) return;

  const resolved = await Promise.all(
    Array.from(unique.values()).map(async (item) => {
      try {
        const leaves = await source.getClusterLeaves(
          item.clusterId,
          Math.max(item.count, 1),
          0,
        );
        const memberIds = leaves
          .map((leaf) => String(leaf.properties?.id ?? ""))
          .filter(Boolean);
        return { ...item, memberIds };
      } catch {
        return null;
      }
    }),
  );

  if (seq !== clusterSyncSeqRef.current || mapRef.current !== map) return;

  const draggingCid = activeClusterDragRef.current?.clusterId ?? null;
  const resolvedIds = new Set<number>();
  const photosById = photosByIdRef.current;
  const selectedIds = selectedIdsRef.current;

  for (const item of resolved) {
    if (!item) continue;
    resolvedIds.add(item.clusterId);
    if (item.clusterId === draggingCid) continue;

    clusterMembers.set(item.clusterId, item.memberIds);
    clusterCounts.set(item.clusterId, item.count);

    const pending = pendingMovedClusterRef.current;
    let nextCoords = item.coords;
    if (pending && pending.clusterId === item.clusterId) {
      const arrived =
        Math.hypot(
          item.coords[0] - pending.target[0],
          item.coords[1] - pending.target[1],
        ) < 1e-5;
      if (arrived || performance.now() - pending.movedAt >= 500) {
        pendingMovedClusterRef.current = null;
      } else {
        nextCoords = pending.target;
      }
    }
    clusterCoords.set(item.clusterId, {
      lat: nextCoords[1],
      lon: nextCoords[0],
    });

    const memberPhotos: Photo[] = [];
    for (const pid of item.memberIds) {
      const p = photosById.get(pid);
      if (p) memberPhotos.push(p);
    }
    const anySelected = memberPhotos.some((p) => selectedIds.has(p.id));
    const html = clusterPinHtml(memberPhotos, item.count, selectedIds);

    let marker = clusterMarkers.get(item.clusterId);
    if (!marker) {
      const el = document.createElement("button");
      el.type = "button";
      el.className = "pom-ml-cluster";
      el.draggable = false;
      el.style.zIndex = anySelected ? "3" : "2";
      const cid = item.clusterId;
      el.addEventListener("click", (ev) => {
        ev.stopPropagation();
        if (performance.now() - lastDragEndAtRef.current < 150) return;
        const ids = clusterMembers.get(cid) ?? [];
        if (ids.length) {
          onClusterClick(ids);
          return;
        }
        const src = map.getSource("photos") as GeoJSONSource | undefined;
        const expected = clusterCounts.get(cid) ?? 200;
        if (src) {
          void src
            .getClusterLeaves(cid, Math.max(expected, 1), 0)
            .then((leaves) => {
              const leafIds = leaves
                .map((leaf) => String(leaf.properties?.id ?? ""))
                .filter(Boolean);
              if (leafIds.length) onClusterClick(leafIds);
            })
            .catch(() => {
              /* cluster invalidated mid-click */
            });
        }
      });
      el.addEventListener("contextmenu", (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        const ids = clusterMembers.get(cid) ?? [];
        if (ids.length) onPinContextMenu?.(ids, ev.clientX, ev.clientY);
      });
      el.innerHTML = html;
      el.dataset.pomHtml = html;
      const created = new maplibregl.Marker({
        element: el,
        anchor: "bottom",
        draggable: true,
        clickTolerance: 5,
      })
        .setLngLat(nextCoords)
        .addTo(map);
      created.on("dragstart", (ev) => {
        const storedOrigin = clusterCoords.get(cid);
        const curLl = created.getLngLat();
        const origin: GpsPoint = storedOrigin
          ? { ...storedOrigin }
          : { lat: curLl.lat, lon: curLl.lng };
        const oe = (ev as { originalEvent?: MouseEvent }).originalEvent;
        const isAlt = Boolean(oe?.altKey || altKeyRef.current);
        const memberIds = [...(clusterMembers.get(cid) ?? [])];
        if (isAlt) {
          activeClusterDragRef.current = {
            clusterId: cid,
            origin,
            memberIds,
            ignored: true,
          };
          created.setLngLat([origin.lon, origin.lat]);
          return;
        }
        activeClusterDragRef.current = {
          clusterId: cid,
          origin,
          memberIds,
          ignored: false,
        };
        el.classList.add("is-dragging");
        el.querySelector(".pom-cluster-shell")?.classList.add("is-dragging");
        el.style.zIndex = "10";
        for (const pid of memberIds) {
          const p = photosByIdRef.current.get(pid);
          if (!p?.gps) continue;
          dragStates.set(pid, {
            mode: "move",
            origin: { ...p.gps },
            currentGps: { ...p.gps },
            bearing: p.direction ?? null,
            memberIds,
            clusterOrigin: origin,
          });
        }
      });
      created.on("drag", () => {
        const active = activeClusterDragRef.current;
        if (!active || active.clusterId !== cid) return;
        if (active.ignored) {
          created.setLngLat([active.origin.lon, active.origin.lat]);
          return;
        }
        const ll = created.getLngLat();
        const memberTargets: Array<{ id: string; gps: GpsPoint }> = [];
        for (const pid of active.memberIds) {
          const memberState = dragStates.get(pid);
          if (memberState) {
            memberTargets.push({ id: pid, gps: memberState.origin });
          }
        }
        const moved = computeClusterMoveUpdates(
          memberTargets,
          { lat: ll.lat, lon: ll.lng },
          active.origin,
        );
        let anyWedge = false;
        for (const u of moved) {
          const memberState = dragStates.get(u.id);
          if (memberState) memberState.currentGps = u.gps;
          const p = photosByIdRef.current.get(u.id);
          if (p?.direction != null && selectedIdsRef.current.has(u.id)) {
            anyWedge = true;
          }
        }
        if (anyWedge) {
          syncFovOverlay(
            map,
            photosRef.current,
            selectedIdsRef.current,
            dragStates,
          );
        }
      });
      created.on("dragend", () => {
        const active = activeClusterDragRef.current;
        activeClusterDragRef.current = null;
        el.classList.remove("is-dragging");
        el.querySelector(".pom-cluster-shell")?.classList.remove("is-dragging");
        if (active) {
          for (const pid of active.memberIds) dragStates.delete(pid);
        }
        lastDragEndAtRef.current = performance.now();
        if (!active || active.clusterId !== cid) return;
        if (active.ignored) {
          created.setLngLat([active.origin.lon, active.origin.lat]);
          return;
        }
        const ll = created.getLngLat();
        const targetGps: GpsPoint = { lat: ll.lat, lon: ll.lng };
        const commitMove = (ids: string[]) => {
          if (ids.length === 0) return;
          clusterCoords.set(cid, { ...targetGps });
          pendingMovedClusterRef.current = {
            clusterId: cid,
            target: [targetGps.lon, targetGps.lat],
            movedAt: performance.now(),
          };
          onClusterMove(ids, targetGps, active.origin);
        };
        const expectedCount = clusterCounts.get(cid) ?? 0;
        if (
          active.memberIds.length > 0 &&
          active.memberIds.length >= expectedCount
        ) {
          commitMove(active.memberIds);
        } else {
          const src = map.getSource("photos") as GeoJSONSource | undefined;
          if (src) {
            void src
              .getClusterLeaves(cid, Math.max(expectedCount, 1), 0)
              .then((leaves) => {
                const ids = leaves
                  .map((leaf) => String(leaf.properties?.id ?? ""))
                  .filter(Boolean);
                commitMove(ids.length > 0 ? ids : active.memberIds);
              })
              .catch(() => {
                commitMove(active.memberIds);
              });
          } else {
            commitMove(active.memberIds);
          }
        }
      });
      clusterMarkers.set(cid, created);
      marker = created;
    } else {
      marker.setLngLat(nextCoords);
      const el = marker.getElement();
      el.style.zIndex = anySelected ? "3" : "2";
      if (el.dataset.pomHtml !== html) {
        el.innerHTML = html;
        el.dataset.pomHtml = html;
      }
    }
  }

  for (const [cid, marker] of clusterMarkers) {
    if (cid === draggingCid) continue;
    if (!resolvedIds.has(cid)) {
      marker.remove();
      clusterMarkers.delete(cid);
      clusterMembers.delete(cid);
      clusterCoords.delete(cid);
      clusterCounts.delete(cid);
      if (pendingMovedClusterRef.current?.clusterId === cid) {
        pendingMovedClusterRef.current = null;
      }
    }
  }
}
