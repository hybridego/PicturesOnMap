import { useEffect, useMemo, useRef, useState } from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import "leaflet.markercluster";
import "leaflet.markercluster/dist/MarkerCluster.css";
import "leaflet.markercluster/dist/MarkerCluster.Default.css";
import { breadcrumbCoords } from "../lib/timeAbsorb";
import { computeClusterMoveUpdates } from "../lib/markerLayout";
import {
  bearingBetween,
  fovWedgeLatLngs,
  wedgeRangeMeters,
} from "../lib/directionWedge";
import {
  cancelPlaceDrag,
  endPlaceDrag,
  getPlaceDrag,
  subscribePlaceDrag,
} from "../lib/placeDrag";
import {
  CLUSTER_PIN_ANCHOR,
  CLUSTER_PIN_HEIGHT,
  CLUSTER_PIN_WIDTH,
  SINGLE_PIN_ANCHOR,
  SINGLE_PIN_HEIGHT,
  SINGLE_PIN_WIDTH,
  clusterPinHtml,
  singlePinHtml,
} from "../lib/pinMarkup";
import {
  ESRI_SAT_ATTRIBUTION,
  ESRI_SAT_URL,
  OSM_ATTRIBUTION,
  OSM_STREET_URL_SUBDOMAINS,
} from "../lib/tileSources";
import {
  clampMapPadding,
  getSafeViewport,
  LEAFLET_PHOTO_MIN_ZOOM,
  LEAFLET_SEARCH_MIN_ZOOM,
  LEAFLET_SINGLE_FIT_ZOOM,
  planMapFlyTo,
  type MapPadding,
} from "../lib/mapNavigation";
import type { BaseMapMode, FlyToRequest, GpsPoint, Photo } from "../lib/types";

type FitPadding = MapPadding;

function clampFitPadding(
  map: L.Map,
  raw?: FitPadding,
): { paddingTopLeft: [number, number]; paddingBottomRight: [number, number] } {
  const size = map.getSize();
  const { top, bottom, left, right } = clampMapPadding(size.x, size.y, raw);
  return {
    paddingTopLeft: [left, top],
    paddingBottomRight: [right, bottom],
  };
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
};

type PomMarker = L.Marker & {
  pomId?: string;
  pomHtml?: string;
  pomPhoto?: Photo;
  pomSelected?: boolean;
  pomZIndex?: number;
};

type PinDragState = {
  mode: "move" | "direction";
  origin: GpsPoint;
  bearing: number | null;
};

const CLUSTER_DRAG_THRESHOLD_PX = 5;

type ClusterDragSession = {
  pointerId: number;
  initialButtons: number;
  clusterEl: HTMLElement;
  shellEl: HTMLElement | null;
  prevZIndex: string;
  startX: number;
  startY: number;
  startLatLng: GpsPoint;
  startContainerPt: L.Point;
  memberIds: string[];
  memberIdSet: Set<string>;
  memberTargets: Array<{ id: string; gps: GpsPoint }>;
  active: boolean;
  mapDraggingWasEnabled: boolean;
};

function findClusterByElement(
  clusters: L.MarkerClusterGroup,
  clusterEl: HTMLElement,
): L.MarkerCluster | null {
  const fg = (
    clusters as L.MarkerClusterGroup & { _featureGroup?: L.FeatureGroup }
  )._featureGroup;
  if (!fg) return null;
  let found: L.MarkerCluster | null = null;
  fg.eachLayer((layer) => {
    if (found) return;
    const candidate = layer as L.MarkerCluster;
    if (
      typeof candidate.getAllChildMarkers === "function" &&
      typeof candidate.getElement === "function" &&
      candidate.getElement() === clusterEl
    ) {
      found = candidate;
    }
  });
  return found;
}

/**
 * Leaflet's `Draggable.finishDrag()` intentionally leaves `_moved = true` after a
 * map pan so the synthetic `click` immediately after `mouseup` is ignored; it only
 * resets `_moved = false` on the next `mousedown` that reaches `map._container`.
 * Because cluster pins stop `mousedown` propagation on `markerPane` (so dragging a
 * cluster does not pan the map), we must clear `_moved` ourselves; otherwise
 * `map._findEventTargets` -> `map._draggableMoved(cluster)` falls back to
 * `map.dragging.moved()` (still `true`!) and swallows every cluster click after a pan.
 */
function clearLeafletMapMoved(map: L.Map) {
  const drag = (
    map.dragging as unknown as {
      _draggable?: { _moved?: boolean };
    } | undefined
  )?._draggable;
  if (drag) drag._moved = false;
  const boxZoom = map.boxZoom as unknown as { _moved?: boolean } | undefined;
  if (boxZoom) boxZoom._moved = false;
}

function upsertWedge(
  map: L.Map,
  wedges: Map<string, L.Polygon>,
  id: string,
  gps: GpsPoint,
  direction: number,
) {
  const rangeM = wedgeRangeMeters(gps.lat, map.getZoom());
  const latlngs = fovWedgeLatLngs(gps, direction, 54, rangeM);
  const existing = wedges.get(id);
  if (existing && map.hasLayer(existing)) {
    existing.setLatLngs(latlngs);
    return;
  }
  if (existing) {
    try {
      map.removeLayer(existing);
    } catch {
      /* */
    }
  }
  const poly = L.polygon(latlngs, {
    color: "#f5ad38",
    weight: 1.25,
    opacity: 0.85,
    fillColor: "#e8921c",
    fillOpacity: 0.22,
    interactive: false,
    className: "pom-wedge",
  }).addTo(map);
  wedges.set(id, poly);
}

function removeWedge(
  map: L.Map,
  wedges: Map<string, L.Polygon>,
  id: string,
) {
  const existing = wedges.get(id);
  if (!existing) return;
  try {
    map.removeLayer(existing);
  } catch {
    /* */
  }
  wedges.delete(id);
}

function syncAllWedges(
  map: L.Map,
  wedges: Map<string, L.Polygon>,
  photos: Photo[],
  selectedIds: Set<string>,
  draggingIds: Map<string, PinDragState>,
  clusterDraggingIds?: Set<string> | null,
) {
  const seen = new Set<string>();
  for (const photo of photos) {
    seen.add(photo.id);
    if (draggingIds.has(photo.id) || clusterDraggingIds?.has(photo.id)) continue;
    if (photo.gps && selectedIds.has(photo.id) && photo.direction != null) {
      upsertWedge(map, wedges, photo.id, photo.gps, photo.direction);
    } else {
      removeWedge(map, wedges, photo.id);
    }
  }
  for (const id of Array.from(wedges.keys())) {
    if (!seen.has(id) && !draggingIds.has(id) && !clusterDraggingIds?.has(id)) {
      removeWedge(map, wedges, id);
    }
  }
}

function layerFor(mode: BaseMapMode): L.TileLayer {
  if (mode === "satellite") {
    return L.tileLayer(ESRI_SAT_URL, {
      attribution: ESRI_SAT_ATTRIBUTION,
      maxZoom: 19,
      crossOrigin: true,
    });
  }
  return L.tileLayer(OSM_STREET_URL_SUBDOMAINS, {
    subdomains: "abc",
    attribution: OSM_ATTRIBUTION,
    maxZoom: 19,
    crossOrigin: true,
  });
}

function clusterDivIcon(
  members: Photo[],
  count: number,
  selectedIds: Set<string>,
): L.DivIcon {
  return L.divIcon({
    html: clusterPinHtml(members, count, selectedIds),
    className: "pom-cluster-icon",
    iconSize: L.point(CLUSTER_PIN_WIDTH, CLUSTER_PIN_HEIGHT),
    iconAnchor: L.point(CLUSTER_PIN_ANCHOR[0], CLUSTER_PIN_ANCHOR[1]),
  });
}

function isPointOverMap(el: HTMLElement, x: number, y: number): boolean {
  const rect = el.getBoundingClientRect();
  if (x < rect.left || x > rect.right || y < rect.top || y > rect.bottom) {
    return false;
  }
  const hit = document.elementFromPoint(x, y);
  return hit !== null && el.contains(hit);
}

function clientToLatLng(
  map: L.Map,
  el: HTMLElement,
  clientX: number,
  clientY: number,
): GpsPoint {
  const rect = el.getBoundingClientRect();
  const ll = map.containerPointToLatLng(
    L.point(clientX - rect.left, clientY - rect.top),
  );
  return { lat: ll.lat, lon: ll.lng };
}

export function MapViewFallback({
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
}: Props) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<L.Map | null>(null);
  const layerRef = useRef<L.TileLayer | null>(null);
  const clusterRef = useRef<L.MarkerClusterGroup | null>(null);
  const markersRef = useRef<Map<string, PomMarker>>(new Map());
  const trailRef = useRef<L.Polyline | null>(null);
  const gpxTrackRef = useRef<L.Polyline | null>(null);
  const fittedGpxRef = useRef<GpsPoint[] | null>(null);
  const wedgesRef = useRef<Map<string, L.Polygon>>(new Map());
  const baseMapRef = useRef<BaseMapMode | null>(null);
  const onMapClickRef = useRef(onMapClick);
  const onClusterClickRef = useRef(onClusterClick);
  const onClusterMoveRef = useRef(onClusterMove);
  const onPinClickRef = useRef(onPinClick);
  const onPinMoveRef = useRef(onPinMove);
  const onDropPhotosRef = useRef(onDropPhotos);
  const onDirectionChangeRef = useRef(onDirectionChange);
  const onPinContextMenuRef = useRef(onPinContextMenu);
  const onZoomBoundsChangeRef = useRef(onZoomBoundsChange);
  const fitPaddingRef = useRef(fitPadding);
  const placingRef = useRef(placing);
  const photosRef = useRef(photos);
  const photosById = useMemo(
    () => new Map(photos.map((p) => [p.id, p])),
    [photos],
  );
  const photosByIdRef = useRef<Map<string, Photo>>(photosById);
  const selectedIdsRef = useRef(selectedIds);
  const altKeyRef = useRef(false);
  const dragStateRef = useRef<Map<string, PinDragState>>(new Map());
  const clusterDragRef = useRef<ClusterDragSession | null>(null);
  const lastDragEndAtRef = useRef(0);
  const suppressClusterClickUntilRef = useRef(0);
  const isZoomingRef = useRef(false);
  const pendingZoomDeltaRef = useRef(0);
  const zoomDrainRafRef = useRef(0);
  const [placeDragging, setPlaceDragging] = useState(() => !!getPlaceDrag());

  photosRef.current = photos;
  photosByIdRef.current = photosById;
  selectedIdsRef.current = selectedIds;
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
    placingRef.current = placing;
  });

  useEffect(() => {
    return subscribePlaceDrag(() => {
      setPlaceDragging(!!getPlaceDrag());
    });
  }, []);

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;
    const el = containerRef.current;
    const map = L.map(el, {
      center: [36.5, 127.0],
      zoom: 6,
      minZoom: 2,
      maxZoom: 19,
      zoomControl: false,
      attributionControl: false,
    });
    const emitZoomBounds = () => {
      const z = map.getZoom();
      el.dataset.pomZoom = String(z);
      onZoomBoundsChangeRef.current?.({
        canZoomIn: z < map.getMaxZoom(),
        canZoomOut: z > map.getMinZoom(),
      });
    };
    const layer = layerFor("map");
    layer.addTo(map);
    layerRef.current = layer;
    baseMapRef.current = "map";

    const clusters = L.markerClusterGroup({
      maxClusterRadius: 56,
      showCoverageOnHover: false,
      // Click = select all (Lightroom). Zoom is how clusters split/merge.
      zoomToBoundsOnClick: false,
      spiderfyOnMaxZoom: false,
      animate: true,
      iconCreateFunction: (cluster) => {
        const children = cluster.getAllChildMarkers() as PomMarker[];
        const members: Photo[] = [];
        for (const child of children) {
          if (!child.pomId) continue;
          const p = photosByIdRef.current.get(child.pomId);
          if (p) members.push(p);
        }
        const anySelected = members.some((p) =>
          selectedIdsRef.current.has(p.id),
        );
        const nextZ = anySelected ? 900 : 600;
        const clusterWithZ = cluster as L.MarkerCluster & {
          options: L.MarkerOptions;
          setZIndexOffset?: (offset: number) => void;
          _icon?: HTMLElement | null;
        };
        clusterWithZ.options.zIndexOffset = nextZ;
        if (
          clusterWithZ._icon &&
          typeof clusterWithZ.setZIndexOffset === "function"
        ) {
          clusterWithZ.setZIndexOffset(nextZ);
        }
        return clusterDivIcon(
          members,
          cluster.getChildCount(),
          selectedIdsRef.current,
        );
      },
    });
    clusters.addTo(map);
    clusterRef.current = clusters;

    clusters.on("clusterclick", (e) => {
      L.DomEvent.stopPropagation(e);
      if (performance.now() < suppressClusterClickUntilRef.current) return;
      const cluster = (e as L.LeafletMouseEvent & {
        layer: L.MarkerCluster;
      }).layer;
      const ids = cluster
        .getAllChildMarkers()
        .map((m: L.Marker) => (m as PomMarker).pomId)
        .filter((id: string | undefined): id is string => !!id);
      if (ids.length) onClusterClickRef.current(ids);
    });

    const cleanupClusterDragDom = (sess: ClusterDragSession) => {
      el.classList.remove("pom-cluster-dragging");
      sess.shellEl?.classList.remove("is-dragging");
      if (sess.shellEl) {
        sess.shellEl.style.transform = "";
      }
      sess.clusterEl.style.zIndex = sess.prevZIndex;
      if (sess.mapDraggingWasEnabled) {
        map.dragging.enable();
      }
    };

    const cancelClusterDrag = (skipWedgeSync = false) => {
      const sess = clusterDragRef.current;
      if (!sess) return;
      clusterDragRef.current = null;
      if (sess.active) {
        const now = performance.now();
        lastDragEndAtRef.current = now;
        suppressClusterClickUntilRef.current = now + 1000;
        cleanupClusterDragDom(sess);
        if (!skipWedgeSync) {
          try {
            syncAllWedges(
              map,
              wedgesRef.current,
              photosRef.current,
              selectedIdsRef.current,
              dragStateRef.current,
            );
          } catch {
            /* map tearing down */
          }
        }
      }
    };

    const markerPane = map.getPane("markerPane");

    const onContainerPointerDownCapture = (ev: PointerEvent) => {
      if (ev.button === 0) {
        suppressClusterClickUntilRef.current = 0;
        lastDragEndAtRef.current = 0;
      }
    };

    const onMarkerPanePointerDown = (ev: PointerEvent) => {
      if (ev.button !== 0 || getPlaceDrag()) return;
      const target = ev.target instanceof Element ? ev.target : null;
      const clusterEl = target?.closest<HTMLElement>(".pom-cluster-icon") ?? null;
      if (!clusterEl) return;
      clearLeafletMapMoved(map);
      if (ev.altKey || ev.ctrlKey) return;
      const cluster = findClusterByElement(clusters, clusterEl);
      if (!cluster) return;

      const memberIds = cluster
        .getAllChildMarkers()
        .map((m: L.Marker) => (m as PomMarker).pomId)
        .filter((id: string | undefined): id is string => !!id);
      if (memberIds.length === 0) return;

      const memberTargets: Array<{ id: string; gps: GpsPoint }> = [];
      for (const pid of memberIds) {
        const p = photosByIdRef.current.get(pid);
        if (p?.gps) memberTargets.push({ id: pid, gps: { ...p.gps } });
      }

      if (clusterDragRef.current) {
        cancelClusterDrag();
      }

      const ll = cluster.getLatLng();
      const startContainerPt = map.latLngToContainerPoint(ll);

      clusterDragRef.current = {
        pointerId: ev.pointerId,
        initialButtons: ev.buttons,
        clusterEl,
        shellEl: clusterEl.querySelector<HTMLElement>(".pom-cluster-shell"),
        prevZIndex: clusterEl.style.zIndex,
        startX: ev.clientX,
        startY: ev.clientY,
        startLatLng: { lat: ll.lat, lon: ll.lng },
        startContainerPt,
        memberIds,
        memberIdSet: new Set(memberIds),
        memberTargets,
        active: false,
        mapDraggingWasEnabled: false,
      };
    };

    const onMarkerPaneMouseDown = (ev: MouseEvent) => {
      if (ev.button !== 0 || getPlaceDrag()) return;
      const target = ev.target instanceof Element ? ev.target : null;
      if (!target?.closest(".pom-cluster-icon")) return;
      // Clear stale map.dragging._draggable._moved from any previous map pan before
      // stopping mousedown propagation so Leaflet never treats a cluster click as a pan.
      clearLeafletMapMoved(map);
      ev.stopPropagation();
    };

    const onMarkerPaneTouchStart = (ev: TouchEvent) => {
      if (ev.touches.length !== 1 || getPlaceDrag()) return;
      const target = ev.target instanceof Element ? ev.target : null;
      if (!target?.closest(".pom-cluster-icon")) return;
      clearLeafletMapMoved(map);
      ev.stopPropagation();
    };

    const onMarkerPaneDragStart = (ev: DragEvent) => {
      const target = ev.target instanceof Element ? ev.target : null;
      if (target?.closest(".pom-cluster-icon")) {
        ev.preventDefault();
      }
    };

    const onMarkerPaneContextMenu = (ev: MouseEvent) => {
      const target = ev.target instanceof Element ? ev.target : null;
      const clusterEl = target?.closest<HTMLElement>(".pom-cluster-icon") ?? null;
      if (!clusterEl) return;
      ev.preventDefault();
      ev.stopPropagation();
      const cluster = findClusterByElement(clusters, clusterEl);
      if (!cluster) return;
      const memberIds = cluster
        .getAllChildMarkers()
        .map((m: L.Marker) => (m as PomMarker).pomId)
        .filter((id: string | undefined): id is string => !!id);
      if (memberIds.length > 0) {
        onPinContextMenuRef.current?.(memberIds, ev.clientX, ev.clientY);
      }
    };

    const onClusterPointerMove = (ev: PointerEvent) => {
      const sess = clusterDragRef.current;
      if (!sess || ev.pointerId !== sess.pointerId) return;
      // Some WKWebView inputs report zero buttons even on pointerdown.
      if (sess.initialButtons !== 0 && ev.pointerType === "mouse" && ev.buttons === 0) {
        cancelClusterDrag();
        return;
      }
      if (!sess.clusterEl.isConnected) {
        cancelClusterDrag();
        return;
      }
      const dx = ev.clientX - sess.startX;
      const dy = ev.clientY - sess.startY;
      if (!sess.active) {
        if (
          dx * dx + dy * dy <
          CLUSTER_DRAG_THRESHOLD_PX * CLUSTER_DRAG_THRESHOLD_PX
        ) {
          return;
        }
        sess.active = true;
        sess.mapDraggingWasEnabled = map.dragging.enabled();
        if (sess.mapDraggingWasEnabled) {
          map.dragging.disable();
        }
        el.classList.add("pom-cluster-dragging");
        sess.shellEl?.classList.add("is-dragging");
        sess.clusterEl.style.zIndex = "10000";
      }

      if (sess.shellEl) {
        sess.shellEl.style.transform = `translate3d(${dx}px, ${dy}px, 0)`;
      }

      if (sess.memberTargets.length > 0) {
        const curTarget = map.containerPointToLatLng(
          L.point(sess.startContainerPt.x + dx, sess.startContainerPt.y + dy),
        );
        const moved = computeClusterMoveUpdates(
          sess.memberTargets,
          { lat: curTarget.lat, lon: curTarget.lng },
          sess.startLatLng,
        );
        for (const u of moved) {
          const p = photosByIdRef.current.get(u.id);
          if (p?.direction != null && selectedIdsRef.current.has(u.id)) {
            upsertWedge(map, wedgesRef.current, u.id, u.gps, p.direction);
          }
        }
      }
    };

    const onClusterPointerUp = (ev: PointerEvent) => {
      const sess = clusterDragRef.current;
      if (!sess || ev.pointerId !== sess.pointerId) return;
      clusterDragRef.current = null;
      const dx = ev.clientX - sess.startX;
      const dy = ev.clientY - sess.startY;
      if (!sess.active) {
        if (
          dx * dx + dy * dy <
          CLUSTER_DRAG_THRESHOLD_PX * CLUSTER_DRAG_THRESHOLD_PX
        ) {
          suppressClusterClickUntilRef.current = performance.now() + 250;
          onClusterClickRef.current(sess.memberIds);
        }
        return;
      }

      const targetLatLng = map.containerPointToLatLng(
        L.point(sess.startContainerPt.x + dx, sess.startContainerPt.y + dy),
      );

      cleanupClusterDragDom(sess);
      const now = performance.now();
      lastDragEndAtRef.current = now;
      suppressClusterClickUntilRef.current = now + 250;

      onClusterMoveRef.current(
        sess.memberIds,
        { lat: targetLatLng.lat, lon: targetLatLng.lng },
        sess.startLatLng,
      );
    };

    const onClusterPointerCancel = (ev: PointerEvent) => {
      const sess = clusterDragRef.current;
      if (sess && ev.pointerId === sess.pointerId) {
        cancelClusterDrag();
      }
    };

    // Intercept synthetic post-drag/post-pointerup click in capture phase so Leaflet /
    // markercluster never double-fires clusterclick or leaks into map.on("click").
    const onContainerClickCapture = (ev: MouseEvent) => {
      if (performance.now() < suppressClusterClickUntilRef.current) {
        suppressClusterClickUntilRef.current = 0;
        ev.stopImmediatePropagation();
        ev.preventDefault();
      }
    };

    el.addEventListener("pointerdown", onContainerPointerDownCapture, true);
    markerPane?.addEventListener("pointerdown", onMarkerPanePointerDown);
    markerPane?.addEventListener("mousedown", onMarkerPaneMouseDown);
    markerPane?.addEventListener("touchstart", onMarkerPaneTouchStart, {
      passive: true,
    });
    markerPane?.addEventListener("dragstart", onMarkerPaneDragStart);
    markerPane?.addEventListener("contextmenu", onMarkerPaneContextMenu);
    el.addEventListener("click", onContainerClickCapture, true);
    window.addEventListener("pointermove", onClusterPointerMove, true);
    window.addEventListener("pointerup", onClusterPointerUp, true);
    window.addEventListener("pointercancel", onClusterPointerCancel, true);

    map.on("click", (e) => {
      if (
        performance.now() - lastDragEndAtRef.current < 150 ||
        performance.now() < suppressClusterClickUntilRef.current
      ) {
        return;
      }
      const target =
        e.originalEvent?.target instanceof Element
          ? e.originalEvent.target
          : null;
      if (target?.closest(".pom-leaflet-pin, .pom-cluster-icon")) return;
      if (!placingRef.current && selectedIdsRef.current.size === 0) return;
      onMapClickRef.current({ lat: e.latlng.lat, lon: e.latlng.lng });
    });

    map.on("movestart", () => {
      cancelClusterDrag();
    });

    map.on("zoomstart", () => {
      isZoomingRef.current = true;
      cancelClusterDrag();
    });

    map.on("zoomend", () => {
      isZoomingRef.current = false;
      emitZoomBounds();
      try {
        syncAllWedges(
          map,
          wedgesRef.current,
          photosRef.current,
          selectedIdsRef.current,
          dragStateRef.current,
          clusterDragRef.current?.active
            ? clusterDragRef.current.memberIdSet
            : null,
        );
      } catch (err) {
        console.error("[MapViewFallback] zoomend wedge error", err);
      }
      if (pendingZoomDeltaRef.current !== 0) {
        const delta = pendingZoomDeltaRef.current;
        pendingZoomDeltaRef.current = 0;
        if (zoomDrainRafRef.current) {
          window.cancelAnimationFrame(zoomDrainRafRef.current);
        }
        zoomDrainRafRef.current = window.requestAnimationFrame(() => {
          zoomDrainRafRef.current = 0;
          if (!mapRef.current) return;
          const cur = map.getZoom();
          const target = Math.min(
            map.getMaxZoom(),
            Math.max(map.getMinZoom(), cur + delta),
          );
          if (target !== cur) {
            isZoomingRef.current = true;
            map.setZoom(target);
          }
        });
      }
    });

    const onKeyEvent = (ev: KeyboardEvent) => {
      altKeyRef.current = ev.altKey;
      if (
        ev.type === "keydown" &&
        ev.key === "Escape" &&
        clusterDragRef.current
      ) {
        const wasActive = clusterDragRef.current.active;
        cancelClusterDrag();
        if (wasActive) {
          ev.preventDefault();
          ev.stopPropagation();
        }
      }
    };
    const onPointerOrMouseDown = (ev: MouseEvent | PointerEvent) => {
      altKeyRef.current = ev.altKey;
    };
    const onWindowBlur = () => {
      altKeyRef.current = false;
      cancelClusterDrag();
    };
    window.addEventListener("keydown", onKeyEvent, true);
    window.addEventListener("keyup", onKeyEvent, true);
    window.addEventListener("pointerdown", onPointerOrMouseDown, true);
    window.addEventListener("mousedown", onPointerOrMouseDown, true);
    window.addEventListener("blur", onWindowBlur);

    // Pointer place-drag (primary path for macOS Tauri WKWebView).
    const onPointerUp = (ev: PointerEvent) => {
      if (!getPlaceDrag()) return;
      if (!isPointOverMap(el, ev.clientX, ev.clientY)) return;
      const sess = endPlaceDrag();
      if (!sess?.ids.length) return;
      const gps = clientToLatLng(map, el, ev.clientX, ev.clientY);
      onDropPhotosRef.current(sess.ids, gps);
    };
    const onPointerCancel = () => {
      if (getPlaceDrag()) cancelPlaceDrag();
    };
    window.addEventListener("pointerup", onPointerUp, true);
    window.addEventListener("pointercancel", onPointerCancel, true);

    mapRef.current = map;
    emitZoomBounds();

    const invalidate = () => map.invalidateSize({ pan: false });
    requestAnimationFrame(invalidate);
    const timers = [50, 200, 500, 1200].map((ms) =>
      window.setTimeout(invalidate, ms),
    );
    const ro =
      typeof ResizeObserver !== "undefined"
        ? new ResizeObserver(() => invalidate())
        : null;
    ro?.observe(el);

    return () => {
      if (zoomDrainRafRef.current) {
        window.cancelAnimationFrame(zoomDrainRafRef.current);
        zoomDrainRafRef.current = 0;
      }
      isZoomingRef.current = false;
      pendingZoomDeltaRef.current = 0;
      timers.forEach((t) => window.clearTimeout(t));
      ro?.disconnect();
      cancelClusterDrag(true);
      el.removeEventListener("pointerdown", onContainerPointerDownCapture, true);
      markerPane?.removeEventListener("pointerdown", onMarkerPanePointerDown);
      markerPane?.removeEventListener("mousedown", onMarkerPaneMouseDown);
      markerPane?.removeEventListener("touchstart", onMarkerPaneTouchStart);
      markerPane?.removeEventListener("dragstart", onMarkerPaneDragStart);
      markerPane?.removeEventListener("contextmenu", onMarkerPaneContextMenu);
      el.removeEventListener("click", onContainerClickCapture, true);
      window.removeEventListener("pointermove", onClusterPointerMove, true);
      window.removeEventListener("pointerup", onClusterPointerUp, true);
      window.removeEventListener("pointercancel", onClusterPointerCancel, true);
      window.removeEventListener("keydown", onKeyEvent, true);
      window.removeEventListener("keyup", onKeyEvent, true);
      window.removeEventListener("pointerdown", onPointerOrMouseDown, true);
      window.removeEventListener("mousedown", onPointerOrMouseDown, true);
      window.removeEventListener("blur", onWindowBlur);
      window.removeEventListener("pointerup", onPointerUp, true);
      window.removeEventListener("pointercancel", onPointerCancel, true);
      dragStateRef.current.clear();
      markersRef.current.clear();
      wedgesRef.current.clear();
      trailRef.current = null;
      gpxTrackRef.current = null;
      clusterRef.current = null;
      map.remove();
      mapRef.current = null;
      layerRef.current = null;
      baseMapRef.current = null;
    };
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (baseMapRef.current === baseMap && layerRef.current) {
      map.invalidateSize();
      return;
    }
    if (layerRef.current) map.removeLayer(layerRef.current);
    const next = layerFor(baseMap);
    next.addTo(map);
    layerRef.current = next;
    baseMapRef.current = baseMap;
    map.invalidateSize();
  }, [baseMap]);

  useEffect(() => {
    const map = mapRef.current;
    const clusters = clusterRef.current;
    if (!map || !clusters) return;

    try {
      const keep = new Set<string>();
      for (const p of photos) {
        if (p.gps) keep.add(p.id);
      }

      const draggingClusterIds = clusterDragRef.current?.active
        ? clusterDragRef.current.memberIdSet
        : null;

      const toRemove: PomMarker[] = [];
      for (const [id, m] of markersRef.current) {
        if (dragStateRef.current.has(id) || draggingClusterIds?.has(id)) continue;
        if (!keep.has(id)) {
          toRemove.push(m);
          markersRef.current.delete(id);
          removeWedge(map, wedgesRef.current, id);
        }
      }
      if (toRemove.length > 0) {
        clusters.removeLayers(toRemove);
      }

      const makeIcon = (html: string) =>
        L.divIcon({
          className: "pom-leaflet-pin",
          html,
          iconSize: [SINGLE_PIN_WIDTH, SINGLE_PIN_HEIGHT],
          iconAnchor: SINGLE_PIN_ANCHOR,
        });

      const toAdd: PomMarker[] = [];
      const toReindex: Array<{ marker: PomMarker; latlng: L.LatLng }> = [];
      const dirtyClusterMarkers: PomMarker[] = [];

      for (const photo of photos) {
        if (!photo.gps) continue;
        const id = photo.id;
        if (dragStateRef.current.has(id) || draggingClusterIds?.has(id)) continue;

        const selected = selectedIds.has(id);
        const latlng = L.latLng(photo.gps.lat, photo.gps.lon);

        let marker = markersRef.current.get(id);
        const onMap = marker != null && clusters.hasLayer(marker);

        if (!marker || !onMap) {
          if (marker) {
            try {
              clusters.removeLayer(marker);
            } catch {
              /* orphaned */
            }
          }
          const html = singlePinHtml(photo, selected);
          const nextZ = selected ? 800 : 400;
          const created = L.marker(latlng, {
            icon: makeIcon(html),
            draggable: true,
            keyboard: false,
            riseOnHover: true,
            zIndexOffset: nextZ,
            title: photo.name,
          }) as PomMarker;
          created.pomId = id;
          created.pomHtml = html;
          created.pomPhoto = photo;
          created.pomSelected = selected;
          created.pomZIndex = nextZ;
          created.on("click", (e) => {
            L.DomEvent.stopPropagation(e);
            if (performance.now() - lastDragEndAtRef.current < 150) return;
            const oe = e.originalEvent as MouseEvent;
            onPinClickRef.current(id, oe.metaKey || oe.ctrlKey);
          });
          created.on("contextmenu", (e) => {
            L.DomEvent.preventDefault(e.originalEvent);
            L.DomEvent.stopPropagation(e);
            const oe = e.originalEvent as MouseEvent;
            onPinContextMenuRef.current?.([id], oe.clientX, oe.clientY);
          });
          created.on("dragstart", (e) => {
            const cur = photosByIdRef.current.get(id);
            if (!cur?.gps) return;
            const oe = (e as { originalEvent?: MouseEvent }).originalEvent;
            const isAlt = Boolean(oe?.altKey || altKeyRef.current);
            const ll = created.getLatLng();
            dragStateRef.current.set(id, {
              mode: isAlt ? "direction" : "move",
              origin: { lat: ll.lat, lon: ll.lng },
              bearing: cur.direction ?? null,
            });
          });
          created.on("drag", (e) => {
            const st = dragStateRef.current.get(id);
            if (!st) return;
            const ll =
              (e as L.LeafletMouseEvent).latlng ?? created.getLatLng();
            if (st.mode === "move") {
              const cur = photosByIdRef.current.get(id);
              if (cur?.direction != null && selectedIdsRef.current.has(id)) {
                upsertWedge(
                  map,
                  wedgesRef.current,
                  id,
                  { lat: ll.lat, lon: ll.lng },
                  cur.direction,
                );
              }
              return;
            }
            const bearing = bearingBetween(st.origin, {
              lat: ll.lat,
              lon: ll.lng,
            });
            st.bearing = bearing;
            created.setLatLng([st.origin.lat, st.origin.lon]);
            upsertWedge(map, wedgesRef.current, id, st.origin, bearing);
          });
          created.on("dragend", () => {
            const st = dragStateRef.current.get(id);
            const cur = photosByIdRef.current.get(id);
            dragStateRef.current.delete(id);
            lastDragEndAtRef.current = performance.now();
            if (!st) return;
            if (st.mode === "move") {
              // Do not call clusters.removeLayer/addLayer here:
              // leaflet.markercluster's _childMarkerDragStart/_childMarkerDragEnd
              // re-indexes the marker cleanly using its saved __dragStart position.
              const ll = created.getLatLng();
              onPinMoveRef.current(id, { lat: ll.lat, lon: ll.lng });
            } else {
              if (!cur?.gps) {
                try {
                  clusters.removeLayer(created);
                } catch {
                  /* */
                }
                markersRef.current.delete(id);
                removeWedge(map, wedgesRef.current, id);
                return;
              }
              const origin = cur.gps;
              const curLl = created.getLatLng();
              if (
                Math.abs(curLl.lat - origin.lat) > 1e-9 ||
                Math.abs(curLl.lng - origin.lon) > 1e-9
              ) {
                created.setLatLng([origin.lat, origin.lon]);
              }
              if (st.bearing != null) {
                onDirectionChangeRef.current(id, st.bearing);
              } else if (
                !selectedIdsRef.current.has(id) ||
                cur.direction == null
              ) {
                removeWedge(map, wedgesRef.current, id);
              }
            }
          });
          toAdd.push(created);
          markersRef.current.set(id, created);
          marker = created;
        } else {
          const cur = marker.getLatLng();
          let moved = false;
          if (
            Math.abs(cur.lat - photo.gps.lat) > 1e-9 ||
            Math.abs(cur.lng - photo.gps.lon) > 1e-9
          ) {
            // Move through cluster group in batch so stacks recompute cleanly.
            toReindex.push({ marker, latlng });
            moved = true;
          }
          const prevPhoto = marker.pomPhoto;
          const prevSelected = marker.pomSelected;
          if (prevPhoto !== photo || prevSelected !== selected) {
            const html = singlePinHtml(photo, selected);
            if (marker.pomHtml !== html) {
              marker.setIcon(makeIcon(html));
              marker.pomHtml = html;
            }
            if (
              !moved &&
              (prevSelected !== selected ||
                prevPhoto?.thumbUrl !== photo.thumbUrl ||
                prevPhoto?.format !== photo.format)
            ) {
              dirtyClusterMarkers.push(marker);
            }
            marker.pomPhoto = photo;
            marker.pomSelected = selected;
          }
          const nextZ = selected ? 800 : 400;
          if (marker.pomZIndex !== nextZ) {
            marker.setZIndexOffset(nextZ);
            marker.pomZIndex = nextZ;
          }
        }

        if (selected && photo.direction != null) {
          upsertWedge(map, wedgesRef.current, id, photo.gps, photo.direction);
        } else {
          removeWedge(map, wedgesRef.current, id);
        }
      }

      if (toReindex.length > 0) {
        const reindexMarkers = toReindex.map((item) => item.marker);
        clusters.removeLayers(reindexMarkers);
        for (const item of toReindex) {
          item.marker.setLatLng(item.latlng);
        }
        clusters.addLayers(
          toAdd.length > 0 ? [...toAdd, ...reindexMarkers] : reindexMarkers,
        );
      } else if (toAdd.length > 0) {
        clusters.addLayers(toAdd);
      }

      if (dirtyClusterMarkers.length > 0) {
        clusters.refreshClusters(dirtyClusterMarkers);
      }
    } catch (err) {
      console.error("[MapViewFallback] marker sync error", err);
    }
  }, [photos, selectedIds]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (trailRef.current) {
      map.removeLayer(trailRef.current);
      trailRef.current = null;
    }
    if (!showBreadcrumb) return;
    const coords = breadcrumbCoords(photos);
    if (coords.length < 2) return;
    trailRef.current = L.polyline(
      coords.map((c) => [c.lat, c.lon] as [number, number]),
      {
        color: "#f0a324",
        weight: 2,
        opacity: 0.85,
        dashArray: "6 8",
        lineCap: "round",
        interactive: false,
      },
    ).addTo(map);
  }, [photos, showBreadcrumb]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (gpxTrackRef.current) {
      map.removeLayer(gpxTrackRef.current);
      gpxTrackRef.current = null;
    }
    const validSegs = (gpxSegments ?? []).filter((seg) => seg.length >= 2);
    const latlngs: L.LatLngExpression[][] =
      validSegs.length > 0
        ? validSegs.map((seg) =>
            seg.map((c) => [c.lat, c.lon] as [number, number]),
          )
        : gpxLine && gpxLine.length >= 2
          ? [gpxLine.map((c) => [c.lat, c.lon] as [number, number])]
          : [];
    if (latlngs.length === 0) return;
    gpxTrackRef.current = L.polyline(latlngs, {
      color: "#378ef0",
      weight: 2.5,
      opacity: 0.85,
      lineCap: "round",
      lineJoin: "round",
      interactive: false,
    }).addTo(map);
  }, [gpxLine, gpxSegments]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !gpxLine || gpxLine.length === 0) {
      fittedGpxRef.current = null;
      return;
    }
    if (fittedGpxRef.current === gpxLine) return;
    fittedGpxRef.current = gpxLine;
    pendingZoomDeltaRef.current = 0;
    if (zoomDrainRafRef.current) {
      window.cancelAnimationFrame(zoomDrainRafRef.current);
      zoomDrainRafRef.current = 0;
    }
    const bounds = L.latLngBounds(
      gpxLine.map((c) => [c.lat, c.lon] as [number, number]),
    );
    if (bounds.isValid()) {
      map.fitBounds(bounds, clampFitPadding(map, fitPaddingRef.current));
    }
  }, [gpxLine]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !zoomRequest) return;
    if (isZoomingRef.current) {
      pendingZoomDeltaRef.current += zoomRequest.delta;
      return;
    }
    const cur = map.getZoom();
    const target = Math.min(
      map.getMaxZoom(),
      Math.max(map.getMinZoom(), cur + zoomRequest.delta),
    );
    if (target === cur) return;
    isZoomingRef.current = true;
    map.setZoom(target);
  }, [zoomRequest]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !flyToRequest) return;
    pendingZoomDeltaRef.current = 0;
    if (zoomDrainRafRef.current) {
      window.cancelAnimationFrame(zoomDrainRafRef.current);
      zoomDrainRafRef.current = 0;
    }
    map.stop();
    map.invalidateSize({ pan: false });
    const size = map.getSize();
    const target = L.latLng(flyToRequest.gps.lat, flyToRequest.gps.lon);
    const targetScreenPt = map.latLngToContainerPoint(target);
    const plan = planMapFlyTo({
      mode: flyToRequest.mode,
      currentZoom: map.getZoom(),
      minZoom: map.getMinZoom(),
      maxZoom: map.getMaxZoom(),
      containerWidth: size.x,
      containerHeight: size.y,
      padding: fitPaddingRef.current,
      targetScreenPt,
      photoMinZoom: LEAFLET_PHOTO_MIN_ZOOM,
      searchMinZoom: LEAFLET_SEARCH_MIN_ZOOM,
    });

    if (plan.kind === "none") return;

    if (plan.kind === "nudge") {
      const nextCenter = map.containerPointToLatLng(
        L.point(size.x / 2 + plan.panDeltaX, size.y / 2 + plan.panDeltaY),
      );
      map.panTo(nextCenter, {
        animate: true,
        duration: plan.durationMs / 1000,
        easeLinearity: 0.25,
      });
      return;
    }

    const adjustedCenterAtZoom = (zoom: number) => {
      const targetWorldPx = map.project(target, zoom);
      return map.unproject(
        L.point(
          targetWorldPx.x - plan.safeCenterOffsetX,
          targetWorldPx.y - plan.safeCenterOffsetY,
        ),
        zoom,
      );
    };

    if (plan.kind === "pan") {
      const adjusted = adjustedCenterAtZoom(map.getZoom());
      map.panTo(adjusted, {
        animate: true,
        duration: plan.durationMs / 1000,
        easeLinearity: 0.25,
      });
      return;
    }

    const adjusted = adjustedCenterAtZoom(plan.zoom);
    try {
      map.flyTo(adjusted, plan.zoom, {
        duration: plan.durationMs / 1000,
        easeLinearity: 0.25,
      });
    } catch {
      map.setView(adjusted, plan.zoom, { animate: true });
    }
  }, [flyToRequest]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !fitRequest || fitRequest.points.length === 0) return;
    pendingZoomDeltaRef.current = 0;
    if (zoomDrainRafRef.current) {
      window.cancelAnimationFrame(zoomDrainRafRef.current);
      zoomDrainRafRef.current = 0;
    }
    map.invalidateSize({ pan: false });
    if (fitRequest.points.length === 1) {
      const pt = fitRequest.points[0];
      const target = L.latLng(pt.lat, pt.lon);
      const size = map.getSize();
      const safe = getSafeViewport(size.x, size.y, fitPaddingRef.current);
      const targetWorldPx = map.project(target, LEAFLET_SINGLE_FIT_ZOOM);
      const adjusted = map.unproject(
        L.point(
          targetWorldPx.x - (safe.centerX - size.x / 2),
          targetWorldPx.y - (safe.centerY - size.y / 2),
        ),
        LEAFLET_SINGLE_FIT_ZOOM,
      );
      try {
        map.flyTo(adjusted, LEAFLET_SINGLE_FIT_ZOOM, {
          duration: 0.75,
          easeLinearity: 0.25,
        });
      } catch {
        map.setView(adjusted, LEAFLET_SINGLE_FIT_ZOOM);
      }
    } else {
      const bounds = L.latLngBounds(
        fitRequest.points.map((p) => [p.lat, p.lon] as [number, number]),
      );
      if (bounds.isValid()) {
        map.fitBounds(bounds, {
          ...clampFitPadding(map, fitPaddingRef.current),
          maxZoom: 16,
        });
      }
    }
  }, [fitRequest]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    el.style.cursor = placeDragging ? "copy" : placing ? "crosshair" : "";
  }, [placing, placeDragging]);

  return (
    <div
      ref={containerRef}
      data-testid="pom-map"
      className="pom-leaflet absolute inset-0 z-0"
    />
  );
}
