import { useEffect, useRef } from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { breadcrumbCoords } from "../lib/timeAbsorb";
import { bearingBetween, fovWedgeLatLngs } from "../lib/directionWedge";
import { stackInfoById, stackPixelOffset } from "../lib/markerLayout";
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
  placing: boolean;
  showBreadcrumb: boolean;
  onMapClick: (gps: GpsPoint) => void;
  onPinClick: (id: string, additive: boolean) => void;
  onDropPhotos: (ids: string[], gps: GpsPoint) => void;
  onDirectionChange: (id: string, degrees: number) => void;
};

/** Prefer text/plain — WKWebView/Safari often blanks custom MIME getData(). */
export const POM_PHOTO_DRAG_MIME = "application/x-pom-photos";

export function readPhotoDragIds(dt: DataTransfer): string[] | null {
  const raw =
    dt.getData(POM_PHOTO_DRAG_MIME) ||
    dt.getData("text/plain") ||
    dt.getData("Text");
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return null;
    return parsed.map(String).filter(Boolean);
  } catch {
    return null;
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

function pinHtml(photo: Photo, selected: boolean, stackCount: number) {
  const border = selected ? "#2f9e9a" : "#ffffff";
  const thumb = photo.thumbDataUrl
    ? `<img class="pom-leaflet-pin-img" src="${photo.thumbDataUrl}" alt="" draggable="false" />`
    : `<div class="pom-leaflet-pin-fallback">${escapeHtml(photo.name.slice(0, 3))}</div>`;
  const badge =
    stackCount > 1
      ? `<span class="pom-leaflet-stack-badge">${stackCount}</span>`
      : "";
  return `<div class="pom-leaflet-pin-inner" style="border-color:${border}">${thumb}${badge}<span class="pom-leaflet-pin-dot"></span></div>`;
}

function escapeHtml(s: string) {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function MapViewFallback({
  photos,
  selectedIds,
  baseMap,
  flyToRequest,
  placing,
  showBreadcrumb,
  onMapClick,
  onPinClick,
  onDropPhotos,
  onDirectionChange,
}: Props) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<L.Map | null>(null);
  const layerRef = useRef<L.TileLayer | null>(null);
  const markerGroupRef = useRef<L.LayerGroup | null>(null);
  const markersRef = useRef<Map<string, L.Marker>>(new Map());
  const trailRef = useRef<L.Polyline | null>(null);
  const wedgesRef = useRef<Map<string, L.Polygon>>(new Map());
  const baseMapRef = useRef<BaseMapMode | null>(null);
  const onMapClickRef = useRef(onMapClick);
  const onPinClickRef = useRef(onPinClick);
  const onDropPhotosRef = useRef(onDropPhotos);
  const onDirectionChangeRef = useRef(onDirectionChange);
  const placingRef = useRef(placing);
  const dragOriginRef = useRef<Map<string, GpsPoint>>(new Map());

  useEffect(() => {
    onMapClickRef.current = onMapClick;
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
      zoomControl: true,
    });
    const layer = layerFor("map");
    layer.addTo(map);
    layerRef.current = layer;
    baseMapRef.current = "map";

    const markerGroup = L.layerGroup().addTo(map);
    markerGroupRef.current = markerGroup;

    map.on("click", (e) => {
      if (!placingRef.current) return;
      onMapClickRef.current({ lat: e.latlng.lat, lon: e.latlng.lng });
    });

    const onDragOver = (ev: DragEvent) => {
      // Always allow drop on the map while dragging files/photos from the strip.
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
      markersRef.current.clear();
      wedgesRef.current.clear();
      trailRef.current = null;
      markerGroupRef.current = null;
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
    const group = markerGroupRef.current;
    if (!map || !group) return;

    const keep = new Set(photos.filter((p) => p.gps).map((p) => p.id));
    const stacks = stackInfoById(photos);

    const shownLatLng = (photo: Photo): L.LatLng => {
      const gps = photo.gps!;
      const info = stacks.get(photo.id);
      if (!info || info.total <= 1) return L.latLng(gps.lat, gps.lon);
      const pt = map.latLngToLayerPoint([gps.lat, gps.lon]);
      const off = stackPixelOffset(info.index, info.total);
      return map.layerPointToLatLng(L.point(pt.x + off.x, pt.y + off.y));
    };

    for (const [id, m] of markersRef.current) {
      if (!keep.has(id)) {
        group.removeLayer(m);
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
      const shown = shownLatLng(photo);
      const stack = stacks.get(photo.id)?.total ?? 1;
      const icon = L.divIcon({
        className: "pom-leaflet-pin",
        html: pinHtml(photo, selected, stack),
        iconSize: [52, 64],
        iconAnchor: [26, 64],
      });

      let marker = markersRef.current.get(photo.id);
      const onMap = marker != null && group.hasLayer(marker);

      if (!marker || !onMap) {
        if (marker) {
          try {
            group.removeLayer(marker);
          } catch {
            /* orphaned */
          }
        }
        marker = L.marker(shown, {
          icon,
          draggable: true,
          keyboard: false,
          riseOnHover: true,
          zIndexOffset: selected ? 800 : 400,
          title:
            stack > 1
              ? `${photo.name} · 같은 좌표 ${stack}장`
              : photo.name,
        });
        marker.addTo(group);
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
          marker!.setLatLng(shownLatLng(photo));
          dragOriginRef.current.delete(photo.id);
        });
        markersRef.current.set(photo.id, marker);
      } else {
        const dragging = dragOriginRef.current.has(photo.id);
        if (!dragging) marker.setLatLng(shown);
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

    map.invalidateSize({ pan: false });

    const reposition = () => {
      const stacksNow = stackInfoById(photos);
      for (const photo of photos) {
        if (!photo.gps) continue;
        const marker = markersRef.current.get(photo.id);
        if (!marker || dragOriginRef.current.has(photo.id)) continue;
        const info = stacksNow.get(photo.id);
        const gps = photo.gps;
        if (!info || info.total <= 1) {
          marker.setLatLng([gps.lat, gps.lon]);
          continue;
        }
        const pt = map.latLngToLayerPoint([gps.lat, gps.lon]);
        const off = stackPixelOffset(info.index, info.total);
        marker.setLatLng(
          map.layerPointToLatLng(L.point(pt.x + off.x, pt.y + off.y)),
        );
      }
    };
    map.on("zoomend", reposition);
    map.on("moveend", reposition);
    return () => {
      map.off("zoomend", reposition);
      map.off("moveend", reposition);
    };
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
