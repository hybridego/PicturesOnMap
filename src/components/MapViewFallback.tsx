import { useEffect, useRef } from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { breadcrumbCoords } from "../lib/timeAbsorb";
import { bearingBetween, fovWedgeLatLngs } from "../lib/directionWedge";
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

const STREET_URL =
  "https://{s}.basemaps.cartocdn.com/light_all/{z}/{x}/{y}.png";
const SAT_URL =
  "https://services.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}";

function layerFor(mode: BaseMapMode): L.TileLayer {
  if (mode === "satellite") {
    return L.tileLayer(SAT_URL, {
      attribution:
        "Tiles © Esri — Source: Esri, Maxar, Earthstar Geographics, and the GIS User Community",
      maxZoom: 19,
      crossOrigin: true,
    });
  }
  return L.tileLayer(STREET_URL, {
    subdomains: "abcd",
    attribution:
      '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> © <a href="https://carto.com/attributions">CARTO</a>',
    maxZoom: 20,
    crossOrigin: true,
  });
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
    map.on("click", (e) => {
      if (!placingRef.current) return;
      onMapClickRef.current({ lat: e.latlng.lat, lon: e.latlng.lng });
    });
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
    if (!map) return;
    const keep = new Set(photos.filter((p) => p.gps).map((p) => p.id));
    for (const [id, m] of markersRef.current) {
      if (!keep.has(id)) {
        m.remove();
        markersRef.current.delete(id);
        wedgesRef.current.get(id)?.remove();
        wedgesRef.current.delete(id);
      }
    }
    for (const photo of photos) {
      if (!photo.gps) continue;
      const selected = selectedIds.has(photo.id);
      let marker = markersRef.current.get(photo.id);
      const html = `<div style="width:48px;height:48px;border-radius:999px;overflow:hidden;border:3px solid ${selected ? "#2f9e9a" : "#fff"};box-shadow:0 8px 16px rgba(26,35,48,.18);background:#fff">${
        photo.thumbDataUrl
          ? `<img src="${photo.thumbDataUrl}" style="width:100%;height:100%;object-fit:cover"/>`
          : ""
      }</div>`;
      const icon = L.divIcon({
        className: "pom-leaflet-pin",
        html,
        iconSize: [48, 48],
        iconAnchor: [24, 48],
      });
      if (!marker) {
        marker = L.marker([photo.gps.lat, photo.gps.lon], {
          icon,
          draggable: true,
        }).addTo(map);
        marker.on("click", (e) => {
          L.DomEvent.stopPropagation(e);
          const oe = e.originalEvent as MouseEvent;
          onPinClickRef.current(photo.id, oe.metaKey || oe.ctrlKey);
        });
        marker.on("dragstart", () => {
          const ll = marker!.getLatLng();
          dragOriginRef.current.set(photo.id, { lat: ll.lat, lon: ll.lng });
        });
        marker.on("drag", () => {
          const origin = dragOriginRef.current.get(photo.id);
          const ll = marker!.getLatLng();
          if (!origin) return;
          // Drag away from pin = set look direction (FOV wedge), pin snaps back
          const bearing = bearingBetween(origin, {
            lat: ll.lat,
            lon: ll.lng,
          });
          onDirectionChangeRef.current(photo.id, bearing);
        });
        marker.on("dragend", () => {
          const origin = dragOriginRef.current.get(photo.id);
          if (origin) marker!.setLatLng([origin.lat, origin.lon]);
          dragOriginRef.current.delete(photo.id);
        });
        markersRef.current.set(photo.id, marker);
      } else {
        const dragging = dragOriginRef.current.has(photo.id);
        if (!dragging) marker.setLatLng([photo.gps.lat, photo.gps.lon]);
        marker.setIcon(icon);
      }

      // FOV wedge when direction set
      const existing = wedgesRef.current.get(photo.id);
      if (photo.direction != null) {
        const latlngs = fovWedgeLatLngs(photo.gps, photo.direction);
        if (existing) {
          existing.setLatLngs(latlngs);
        } else {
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
        existing.remove();
        wedgesRef.current.delete(photo.id);
      }
    }
  }, [photos, selectedIds]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    trailRef.current?.remove();
    trailRef.current = null;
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
        if (e.dataTransfer.types.includes("application/x-pom-photos")) {
          e.preventDefault();
          e.dataTransfer.dropEffect = "copy";
        }
      }}
      onDrop={(e) => {
        const raw = e.dataTransfer.getData("application/x-pom-photos");
        const map = mapRef.current;
        if (!raw || !map) return;
        e.preventDefault();
        try {
          const ids = JSON.parse(raw) as string[];
          const ll = map.mouseEventToLatLng(e.nativeEvent);
          onDropPhotosRef.current(ids, { lat: ll.lat, lon: ll.lng });
        } catch {
          /* ignore */
        }
      }}
    />
  );
}
