import { useEffect, useRef } from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import "leaflet.markercluster";
import "leaflet.markercluster/dist/MarkerCluster.css";
import "leaflet.markercluster/dist/MarkerCluster.Default.css";
import { breadcrumbCoords } from "../lib/timeAbsorb";
import { bearingBetween, fovWedgeLatLngs } from "../lib/directionWedge";
import {
  cancelPlaceDrag,
  endPlaceDrag,
  getPlaceDrag,
  POM_PHOTO_DRAG_MIME,
  readPhotoDragIds,
} from "../lib/placeDrag";
import {
  ESRI_SAT_ATTRIBUTION,
  ESRI_SAT_URL,
  OSM_ATTRIBUTION,
  OSM_STREET_URL_SUBDOMAINS,
} from "../lib/tileSources";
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

type PomMarker = L.Marker & { pomId?: string };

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

function pinHtml(photo: Photo, selected: boolean) {
  const border = selected ? "#2f9e9a" : "#ffffff";
  const label = escapeHtml(photo.format.toUpperCase());
  const thumb = photo.thumbUrl
    ? `<img class="pom-leaflet-pin-img" src="${photo.thumbUrl}" alt="" draggable="false" onerror="this.style.display='none';this.nextElementSibling.style.display='grid';" /><div class="pom-leaflet-pin-fallback" style="display:none">${label}</div>`
    : `<div class="pom-leaflet-pin-fallback">${label}</div>`;
  return `<div class="pom-leaflet-pin-inner" style="border-color:${border}">${thumb}<span class="pom-leaflet-pin-dot"></span></div>`;
}

function escapeHtml(s: string) {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function clusterIcon(count: number): L.DivIcon {
  const size = count >= 30 ? 48 : count >= 10 ? 42 : 36;
  return L.divIcon({
    html: `<div class="pom-cluster-badge" style="width:${size}px;height:${size}px">${count}</div>`,
    className: "pom-cluster-icon",
    iconSize: L.point(size, size),
    iconAnchor: L.point(size / 2, size / 2),
  });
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
  placing,
  showBreadcrumb,
  gpxLine,
  onMapClick,
  onClusterClick,
  onPinClick,
  onDropPhotos,
  onDirectionChange,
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
  const onPinClickRef = useRef(onPinClick);
  const onDropPhotosRef = useRef(onDropPhotos);
  const onDirectionChangeRef = useRef(onDirectionChange);
  const placingRef = useRef(placing);
  const dragOriginRef = useRef<Map<string, GpsPoint>>(new Map());

  useEffect(() => {
    onMapClickRef.current = onMapClick;
    onClusterClickRef.current = onClusterClick;
    onPinClickRef.current = onPinClick;
    onDropPhotosRef.current = onDropPhotos;
    onDirectionChangeRef.current = onDirectionChange;
    placingRef.current = placing;
  });

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;
    const el = containerRef.current;
    const map = L.map(el, {
      center: [36.5, 127.0],
      zoom: 6,
      maxZoom: 19,
      zoomControl: true,
    });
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
      iconCreateFunction: (cluster) =>
        clusterIcon(cluster.getChildCount()),
    });
    clusters.addTo(map);
    clusterRef.current = clusters;

    clusters.on("clusterclick", (e) => {
      const cluster = (e as L.LeafletMouseEvent & {
        layer: L.MarkerCluster;
      }).layer;
      L.DomEvent.stopPropagation(e);
      const ids = cluster
        .getAllChildMarkers()
        .map((m: L.Marker) => (m as PomMarker).pomId)
        .filter((id: string | undefined): id is string => !!id);
      if (ids.length) onClusterClickRef.current(ids);
    });

    map.on("click", (e) => {
      if (!placingRef.current) return;
      onMapClickRef.current({ lat: e.latlng.lat, lon: e.latlng.lng });
    });

    const onDragOver = (ev: DragEvent) => {
      ev.preventDefault();
      if (ev.dataTransfer) ev.dataTransfer.dropEffect = "copy";
    };
    const onDrop = (ev: DragEvent) => {
      if (!ev.dataTransfer) return;
      const ids = readPhotoDragIds(ev.dataTransfer);
      if (!ids?.length) return;
      ev.preventDefault();
      ev.stopPropagation();
      const ll = map.mouseEventToLatLng(ev);
      onDropPhotosRef.current(ids, { lat: ll.lat, lon: ll.lng });
    };
    el.addEventListener("dragover", onDragOver);
    el.addEventListener("drop", onDrop);

    // Pointer place-drag (primary path for macOS Tauri WKWebView).
    const onPointerUp = (ev: PointerEvent) => {
      if (!getPlaceDrag()) return;
      const rect = el.getBoundingClientRect();
      const over =
        ev.clientX >= rect.left &&
        ev.clientX <= rect.right &&
        ev.clientY >= rect.top &&
        ev.clientY <= rect.bottom;
      if (!over) return;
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
      timers.forEach((t) => window.clearTimeout(t));
      ro?.disconnect();
      el.removeEventListener("dragover", onDragOver);
      el.removeEventListener("drop", onDrop);
      window.removeEventListener("pointerup", onPointerUp, true);
      window.removeEventListener("pointercancel", onPointerCancel, true);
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

    const keep = new Set(photos.filter((p) => p.gps).map((p) => p.id));

    for (const [id, m] of markersRef.current) {
      if (!keep.has(id)) {
        clusters.removeLayer(m);
        markersRef.current.delete(id);
        const w = wedgesRef.current.get(id);
        if (w) {
          map.removeLayer(w);
          wedgesRef.current.delete(id);
        }
      }
    }

    for (const photo of photos) {
      if (!photo.gps) continue;
      const selected = selectedIds.has(photo.id);
      const latlng = L.latLng(photo.gps.lat, photo.gps.lon);
      const icon = L.divIcon({
        className: "pom-leaflet-pin",
        html: pinHtml(photo, selected),
        iconSize: [52, 64],
        iconAnchor: [26, 64],
      });

      let marker = markersRef.current.get(photo.id);
      const onMap = marker != null && clusters.hasLayer(marker);

      if (!marker || !onMap) {
        if (marker) {
          try {
            clusters.removeLayer(marker);
          } catch {
            /* orphaned */
          }
        }
        marker = L.marker(latlng, {
          icon,
          draggable: true,
          keyboard: false,
          riseOnHover: true,
          zIndexOffset: selected ? 800 : 400,
          title: photo.name,
        }) as PomMarker;
        marker.pomId = photo.id;
        clusters.addLayer(marker);
        marker.on("click", (e) => {
          L.DomEvent.stopPropagation(e);
          const oe = e.originalEvent as MouseEvent;
          onPinClickRef.current(photo.id, oe.metaKey || oe.ctrlKey);
        });
        marker.on("dragstart", () => {
          dragOriginRef.current.set(photo.id, { ...photo.gps! });
        });
        marker.on("drag", () => {
          const origin = dragOriginRef.current.get(photo.id);
          const ll = marker!.getLatLng();
          if (!origin) return;
          onDirectionChangeRef.current(
            photo.id,
            bearingBetween(origin, { lat: ll.lat, lon: ll.lng }),
          );
        });
        marker.on("dragend", () => {
          // Snap back — direction-only drag; relocate via filmstrip drop.
          const gps = photo.gps;
          if (gps) marker!.setLatLng([gps.lat, gps.lon]);
          dragOriginRef.current.delete(photo.id);
          clusters.refreshClusters(marker!);
        });
        markersRef.current.set(photo.id, marker);
      } else {
        const dragging = dragOriginRef.current.has(photo.id);
        if (!dragging) {
          const cur = marker.getLatLng();
          if (
            Math.abs(cur.lat - photo.gps.lat) > 1e-9 ||
            Math.abs(cur.lng - photo.gps.lon) > 1e-9
          ) {
            // Move through cluster group so stacks recompute.
            clusters.removeLayer(marker);
            marker.setLatLng(latlng);
            clusters.addLayer(marker);
          }
        }
        marker.setIcon(icon);
        marker.setZIndexOffset(selected ? 800 : 400);
      }

      const existing = wedgesRef.current.get(photo.id);
      if (photo.direction != null) {
        const latlngs = fovWedgeLatLngs(photo.gps, photo.direction);
        if (existing && map.hasLayer(existing)) {
          existing.setLatLngs(latlngs);
        } else {
          if (existing) {
            try {
              map.removeLayer(existing);
            } catch {
              /* */
            }
          }
          const poly = L.polygon(latlngs, {
            color: "#2f9e9a",
            weight: 1,
            fillColor: "#2f9e9a",
            fillOpacity: 0.18,
            interactive: false,
          }).addTo(map);
          wedgesRef.current.set(photo.id, poly);
        }
      } else if (existing) {
        map.removeLayer(existing);
        wedgesRef.current.delete(photo.id);
      }
    }

    clusters.refreshClusters();
    map.invalidateSize({ pan: false });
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
        color: "#2f9e9a",
        weight: 2,
        opacity: 0.75,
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
    if (!gpxLine || gpxLine.length < 2) return;
    gpxTrackRef.current = L.polyline(
      gpxLine.map((c) => [c.lat, c.lon] as [number, number]),
      {
        color: "#2f9e9a",
        weight: 2.5,
        opacity: 0.7,
        lineCap: "round",
        lineJoin: "round",
        interactive: false,
      },
    ).addTo(map);
  }, [gpxLine]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !gpxLine || gpxLine.length === 0) {
      fittedGpxRef.current = null;
      return;
    }
    if (fittedGpxRef.current === gpxLine) return;
    fittedGpxRef.current = gpxLine;
    const bounds = L.latLngBounds(
      gpxLine.map((c) => [c.lat, c.lon] as [number, number]),
    );
    if (bounds.isValid()) {
      map.fitBounds(bounds, { padding: [60, 60] });
    }
  }, [gpxLine]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !flyToRequest) return;
    map.invalidateSize();
    const target = L.latLng(flyToRequest.gps.lat, flyToRequest.gps.lon);
    const zoom = Math.max(map.getZoom(), 12);
    try {
      map.flyTo(target, zoom, { duration: 0.9, easeLinearity: 0.25 });
    } catch {
      map.setView(target, zoom, { animate: true });
    }
  }, [flyToRequest]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !fitRequest || fitRequest.points.length === 0) return;
    map.invalidateSize();
    if (fitRequest.points.length === 1) {
      const pt = fitRequest.points[0];
      const target = L.latLng(pt.lat, pt.lon);
      try {
        map.flyTo(target, 15, { duration: 0.9, easeLinearity: 0.25 });
      } catch {
        map.setView(target, 15);
      }
    } else {
      const bounds = L.latLngBounds(
        fitRequest.points.map((p) => [p.lat, p.lon] as [number, number]),
      );
      if (bounds.isValid()) {
        map.fitBounds(bounds, {
          paddingTopLeft: [60, 60],
          paddingBottomRight: [60, 170],
          maxZoom: 16,
        });
      }
    }
  }, [fitRequest]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    el.style.cursor = placing ? "crosshair" : "";
  }, [placing]);

  return (
    <div
      ref={containerRef}
      className="pom-leaflet absolute inset-0 z-0"
      onDragOver={(e) => {
        const types = e.dataTransfer.types;
        if (
          types.includes(POM_PHOTO_DRAG_MIME) ||
          types.includes("text/plain")
        ) {
          e.preventDefault();
          e.dataTransfer.dropEffect = "copy";
        }
      }}
      onDrop={(e) => {
        const map = mapRef.current;
        const ids = readPhotoDragIds(e.dataTransfer);
        if (!ids?.length || !map) return;
        e.preventDefault();
        const ll = map.mouseEventToLatLng(e.nativeEvent);
        onDropPhotosRef.current(ids, { lat: ll.lat, lon: ll.lng });
      }}
    />
  );
}
