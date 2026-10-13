import { useEffect, useRef } from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import type { BaseMapMode, GpsPoint, Photo } from "../lib/types";

type Props = {
  photos: Photo[];
  selectedIds: Set<string>;
  baseMap: BaseMapMode;
  flyToRequest: { gps: GpsPoint; nonce: number } | null;
  placing: boolean;
  onMapClick: (gps: GpsPoint) => void;
  onPinClick: (id: string, additive: boolean) => void;
  onDropPhotos: (ids: string[], gps: GpsPoint) => void;
};

const STREET =
  "https://tile.openstreetmap.org/{z}/{x}/{y}.png";
const SAT =
  "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}";

/**
 * DOM/CSS-tile fallback when WebGL (MapLibre) is unavailable — e.g. some cloud VMs.
 * Keeps pan/zoom, pins, click-to-place, and drag-drop working for demos.
 */
export function MapViewFallback({
  photos,
  selectedIds,
  baseMap,
  flyToRequest,
  placing,
  onMapClick,
  onPinClick,
  onDropPhotos,
}: Props) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<L.Map | null>(null);
  const layerRef = useRef<L.TileLayer | null>(null);
  const markersRef = useRef<Map<string, L.Marker>>(new Map());
  const onMapClickRef = useRef(onMapClick);
  const onPinClickRef = useRef(onPinClick);
  const onDropPhotosRef = useRef(onDropPhotos);
  const placingRef = useRef(placing);

  useEffect(() => {
    onMapClickRef.current = onMapClick;
    onPinClickRef.current = onPinClick;
    onDropPhotosRef.current = onDropPhotos;
    placingRef.current = placing;
  });

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;
    const map = L.map(containerRef.current, {
      center: [36.5, 127.0],
      zoom: 6,
      zoomControl: true,
    });
    layerRef.current = L.tileLayer(STREET, {
      attribution: "© OpenStreetMap",
      maxZoom: 19,
    }).addTo(map);
    map.on("click", (e) => {
      if (!placingRef.current) return;
      onMapClickRef.current({ lat: e.latlng.lat, lon: e.latlng.lng });
    });
    mapRef.current = map;
    return () => {
      map.remove();
      mapRef.current = null;
    };
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !layerRef.current) return;
    map.removeLayer(layerRef.current);
    layerRef.current = L.tileLayer(baseMap === "map" ? STREET : SAT, {
      attribution:
        baseMap === "map"
          ? "© OpenStreetMap"
          : "Tiles © Esri — Source: Esri, Maxar, Earthstar Geographics",
      maxZoom: 19,
    }).addTo(map);
  }, [baseMap]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const keep = new Set(photos.filter((p) => p.gps).map((p) => p.id));
    for (const [id, m] of markersRef.current) {
      if (!keep.has(id)) {
        m.remove();
        markersRef.current.delete(id);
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
        className: "",
        html,
        iconSize: [48, 48],
        iconAnchor: [24, 48],
      });
      if (!marker) {
        marker = L.marker([photo.gps.lat, photo.gps.lon], { icon }).addTo(map);
        marker.on("click", (e) => {
          L.DomEvent.stopPropagation(e);
          const oe = e.originalEvent as MouseEvent;
          onPinClickRef.current(photo.id, oe.metaKey || oe.ctrlKey);
        });
        markersRef.current.set(photo.id, marker);
      } else {
        marker.setLatLng([photo.gps.lat, photo.gps.lon]);
        marker.setIcon(icon);
      }
    }
  }, [photos, selectedIds]);

  useEffect(() => {
    if (!mapRef.current || !flyToRequest) return;
    mapRef.current.flyTo(
      [flyToRequest.gps.lat, flyToRequest.gps.lon],
      Math.max(mapRef.current.getZoom(), 13),
      { duration: 0.9 },
    );
  }, [flyToRequest]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    el.style.cursor = placing ? "crosshair" : "";
  }, [placing]);

  return (
    <div
      ref={containerRef}
      className="absolute inset-0 z-0"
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
