import { useEffect, useRef } from "react";
import maplibregl, {
  type GeoJSONSource,
  type Map as MlMap,
  type MapMouseEvent,
} from "maplibre-gl";
import type { BaseMapMode, GpsPoint, Photo } from "../lib/types";
import { styleForBaseMap } from "../lib/mapStyles";
import { breadcrumbCoords } from "../lib/timeAbsorb";
import { bearingBetween, fovWedgeRing } from "../lib/directionWedge";
import { stackInfoById } from "../lib/markerLayout";
import {
  cancelPlaceDrag,
  endPlaceDrag,
  getPlaceDrag,
  POM_PHOTO_DRAG_MIME,
  readPhotoDragIds,
} from "../lib/placeDrag";
import { mapCanvasLooksBlank } from "../lib/webgl";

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
  onFatalMapError?: () => void;
};

type FeatureProps = {
  id: string;
  selected: boolean;
  thumb: string;
  name: string;
};

function toFeatureCollection(photos: Photo[], selectedIds: Set<string>) {
  return {
    type: "FeatureCollection" as const,
    features: photos
      .filter((p) => p.gps)
      .map((p) => ({
        type: "Feature" as const,
        properties: {
          id: p.id,
          selected: selectedIds.has(p.id),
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
  placing,
  showBreadcrumb,
  gpxLine,
  onMapClick,
  onClusterClick,
  onPinClick,
  onDropPhotos,
  onDirectionChange,
  onFatalMapError,
}: Props) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MlMap | null>(null);
  const markersRef = useRef<globalThis.Map<string, maplibregl.Marker>>(
    new globalThis.Map(),
  );
  const onMapClickRef = useRef(onMapClick);
  const onClusterClickRef = useRef(onClusterClick);
  const onPinClickRef = useRef(onPinClick);
  const onDropPhotosRef = useRef(onDropPhotos);
  const onDirectionChangeRef = useRef(onDirectionChange);
  const onFatalMapErrorRef = useRef(onFatalMapError);
  const placingRef = useRef(placing);
  const styleReadyRef = useRef(false);
  const fatalFiredRef = useRef(false);
  const fittedGpxRef = useRef<GpsPoint[] | null>(null);
  const dragOriginRef = useRef<globalThis.Map<string, GpsPoint>>(new globalThis.Map());

  useEffect(() => {
    onMapClickRef.current = onMapClick;
    onClusterClickRef.current = onClusterClick;
    onPinClickRef.current = onPinClick;
    onDropPhotosRef.current = onDropPhotos;
    onDirectionChangeRef.current = onDirectionChange;
    onFatalMapErrorRef.current = onFatalMapError;
    placingRef.current = placing;
  });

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
      attributionControl: { compact: true },
    });
    map.addControl(
      new maplibregl.NavigationControl({ visualizePitch: false }),
      "top-right",
    );
    mapRef.current = map;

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
      const feature = e.features?.[0];
      if (!feature || feature.geometry.type !== "Point") return;
      const source = map.getSource("photos") as GeoJSONSource;
      const clusterId = feature.properties?.cluster_id as number;
      const leaves = await source.getClusterLeaves(clusterId, 200, 0);
      const ids = leaves
        .map((f) => String(f.properties?.id ?? ""))
        .filter(Boolean);
      onClusterClickRef.current(ids);
    });

    map.on("click", "unclustered-hit", (e) => {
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
      if (!placingRef.current) return;
      const hits = map.queryRenderedFeatures(e.point, {
        layers: ["clusters", "unclustered-hit"].filter((id) => map.getLayer(id)),
      });
      if (hits.length) return;
      onMapClickRef.current({ lat: e.lngLat.lat, lon: e.lngLat.lng });
    });

    map.on("mouseenter", "clusters", () => {
      map.getCanvas().style.cursor = "pointer";
    });
    map.on("mouseleave", "clusters", () => {
      map.getCanvas().style.cursor = placingRef.current ? "crosshair" : "";
    });

    const el = containerRef.current;
    const onPointerUp = (ev: PointerEvent) => {
      if (!getPlaceDrag() || !el || !mapRef.current) return;
      const rect = el.getBoundingClientRect();
      const over =
        ev.clientX >= rect.left &&
        ev.clientX <= rect.right &&
        ev.clientY >= rect.top &&
        ev.clientY <= rect.bottom;
      if (!over) return;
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
      window.clearTimeout(watchdog);
      resizeTimers.forEach((t) => window.clearTimeout(t));
      ro?.disconnect();
      window.removeEventListener("pointerup", onPointerUp, true);
      window.removeEventListener("pointercancel", onPointerCancel, true);
      markersRef.current.forEach((m) => m.remove());
      markersRef.current.clear();
      map.remove();
      mapRef.current = null;
    };
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || fatalFiredRef.current) return;
    const apply = () => {
      const style = styleForBaseMap(baseMap);
      const center = map.getCenter();
      const zoom = map.getZoom();
      styleReadyRef.current = false;
      map.setStyle(style as never);
      map.once("styledata", () => {
        ensurePhotoLayers(map);
        ensureOverlayLayers(map);
        map.jumpTo({ center, zoom });
        map.resize();
        styleReadyRef.current = true;
      });
    };
    if (map.isStyleLoaded()) apply();
    else map.once("load", apply);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [baseMap]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || fatalFiredRef.current) return;
    const pushData = () => {
      const source = map.getSource("photos") as GeoJSONSource | undefined;
      if (source) {
        source.setData(toFeatureCollection(photos, selectedIds) as never);
      }
      syncHtmlMarkers(
        map,
        photos,
        selectedIds,
        markersRef.current,
        dragOriginRef.current,
        (id, additive) => onPinClickRef.current(id, additive),
        (ids) => onClusterClickRef.current(ids),
        (id, deg) => onDirectionChangeRef.current(id, deg),
      );
      syncOverlays(map, photos, showBreadcrumb, gpxLine);
    };
    const refresh = () => {
      syncHtmlMarkers(
        map,
        photos,
        selectedIds,
        markersRef.current,
        dragOriginRef.current,
        (id, additive) => onPinClickRef.current(id, additive),
        (ids) => onClusterClickRef.current(ids),
        (id, deg) => onDirectionChangeRef.current(id, deg),
      );
    };
    if (map.isStyleLoaded() && map.getSource("photos")) pushData();
    else map.once("idle", pushData);
    map.on("moveend", refresh);
    map.on("zoomend", refresh);
    return () => {
      map.off("moveend", refresh);
      map.off("zoomend", refresh);
    };
  }, [photos, selectedIds, showBreadcrumb, gpxLine]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !gpxLine || gpxLine.length === 0 || fatalFiredRef.current) {
      fittedGpxRef.current = null;
      return;
    }
    if (fittedGpxRef.current === gpxLine) return;
    fittedGpxRef.current = gpxLine;
    const bounds = new maplibregl.LngLatBounds();
    for (const pt of gpxLine) {
      bounds.extend([pt.lon, pt.lat]);
    }
    if (!bounds.isEmpty()) {
      map.fitBounds(bounds, { padding: 60 });
    }
  }, [gpxLine]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !flyToRequest || fatalFiredRef.current) return;
    map.flyTo({
      center: [flyToRequest.gps.lon, flyToRequest.gps.lat],
      zoom: Math.max(map.getZoom(), 13),
      essential: true,
      duration: 900,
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
    if (fitRequest.points.length === 1) {
      const pt = fitRequest.points[0];
      map.flyTo({
        center: [pt.lon, pt.lat],
        zoom: 15,
        essential: true,
        duration: 900,
      });
    } else {
      const bounds = new maplibregl.LngLatBounds();
      for (const pt of fitRequest.points) {
        bounds.extend([pt.lon, pt.lat]);
      }
      if (!bounds.isEmpty()) {
        map.fitBounds(bounds, {
          padding: { top: 60, bottom: 170, left: 60, right: 60 },
          maxZoom: 16,
          duration: 900,
        });
      }
    }
  }, [fitRequest]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    map.getCanvas().style.cursor = placing ? "crosshair" : "";
  }, [placing]);

  return (
    <div
      ref={containerRef}
      className="absolute inset-0 z-0 bg-[#e8eef2]"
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
        const ids = readPhotoDragIds(e.dataTransfer);
        if (!ids?.length || !mapRef.current) return;
        e.preventDefault();
        const rect = mapRef.current.getCanvas().getBoundingClientRect();
        const point = mapRef.current.unproject([
          e.clientX - rect.left,
          e.clientY - rect.top,
        ]);
        onDropPhotosRef.current(ids, { lat: point.lat, lon: point.lng });
      }}
    />
  );
}

function ensurePhotoLayers(map: MlMap) {
  if (map.getSource("photos")) return;
  map.addSource("photos", {
    type: "geojson",
    data: toFeatureCollection([], new Set()),
    cluster: true,
    // Keep same/near spots clustered until very close — no fake spiral offsets.
    clusterMaxZoom: 18,
    clusterRadius: 56,
  });
  map.addLayer({
    id: "clusters",
    type: "circle",
    source: "photos",
    filter: ["has", "point_count"],
    paint: {
      "circle-color": "#2f9e9a",
      "circle-radius": ["step", ["get", "point_count"], 18, 10, 22, 30, 28],
      "circle-opacity": 0.92,
      "circle-stroke-width": 3,
      "circle-stroke-color": "#ffffff",
    },
  });
  map.addLayer({
    id: "cluster-count",
    type: "symbol",
    source: "photos",
    filter: ["has", "point_count"],
    layout: {
      "text-field": "{point_count_abbreviated}",
      "text-size": 13,
    },
    paint: { "text-color": "#ffffff" },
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
        "line-color": "#2f9e9a",
        "line-width": 2,
        "line-opacity": 0.75,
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
        "fill-color": "#2f9e9a",
        "fill-opacity": 0.18,
      },
    });
    map.addLayer({
      id: "fov-line",
      type: "line",
      source: "fov",
      paint: {
        "line-color": "#2f9e9a",
        "line-width": 1,
        "line-opacity": 0.55,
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
        "line-color": "#2f9e9a",
        "line-width": 2.5,
        "line-opacity": 0.7,
      },
    });
  }
}

function syncOverlays(
  map: MlMap,
  photos: Photo[],
  showBreadcrumb: boolean,
  gpxLine?: GpsPoint[] | null,
) {
  ensureOverlayLayers(map);
  const trail = breadcrumbCoords(photos);
  const breadcrumb = map.getSource("breadcrumb") as GeoJSONSource | undefined;
  breadcrumb?.setData({
    type: "FeatureCollection",
    features:
      showBreadcrumb && trail.length >= 2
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

  const gpxSource = map.getSource("gpx-track") as GeoJSONSource | undefined;
  gpxSource?.setData({
    type: "FeatureCollection",
    features:
      gpxLine && gpxLine.length >= 2
        ? [
            {
              type: "Feature",
              properties: {},
              geometry: {
                type: "LineString",
                coordinates: gpxLine.map((c) => [c.lon, c.lat]),
              },
            },
          ]
        : [],
  } as never);

  const fov = map.getSource("fov") as GeoJSONSource | undefined;
  const features = photos
    .filter((p) => p.gps && p.direction != null)
    .map((p) => ({
      type: "Feature" as const,
      properties: { id: p.id },
      geometry: {
        type: "Polygon" as const,
        coordinates: [fovWedgeRing(p.gps!, p.direction!)],
      },
    }));
  fov?.setData({ type: "FeatureCollection", features } as never);
}

function syncHtmlMarkers(
  map: MlMap,
  photos: Photo[],
  selectedIds: Set<string>,
  markers: globalThis.Map<string, maplibregl.Marker>,
  dragOrigins: globalThis.Map<string, GpsPoint>,
  onPinClick: (id: string, additive: boolean) => void,
  onClusterClick: (ids: string[]) => void,
  onDirectionChange: (id: string, degrees: number) => void,
) {
  const placed = photos.filter((p) => p.gps);
  const stacks = stackInfoById(photos);

  // One HTML pin per identical GPS (lead of stack). Never spiral-offset.
  const leads = placed.filter((p) => (stacks.get(p.id)?.index ?? 0) === 0);
  const keep = new Set(leads.map((p) => p.id));

  for (const [id, marker] of markers) {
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
    const stack = stacks.get(photo.id)!;
    const peerIds = stack.peers.map((p) => p.id);
    const selected = peerIds.some((id) => selectedIds.has(id));
    // Show HTML thumb only when geo-cluster released this lead (or stack).
    const visible = peerIds.some((id) => unclusteredIds.has(id));
    const shown: [number, number] = [photo.gps!.lon, photo.gps!.lat];
    let marker = markers.get(photo.id);
    if (!marker) {
      const el = document.createElement("button");
      el.type = "button";
      el.className = "pom-pin";
      el.style.cssText =
        "border:0;background:transparent;padding:0;cursor:grab;filter:drop-shadow(0 8px 16px rgba(26,35,48,.18));";
      el.addEventListener("click", (ev) => {
        ev.stopPropagation();
        if (peerIds.length > 1) onClusterClick(peerIds);
        else onPinClick(photo.id, ev.metaKey || ev.ctrlKey);
      });
      marker = new maplibregl.Marker({
        element: el,
        anchor: "bottom",
        draggable: true,
      })
        .setLngLat(shown)
        .addTo(map);
      marker.on("dragstart", () => {
        dragOrigins.set(photo.id, { ...photo.gps! });
      });
      marker.on("drag", () => {
        const origin = dragOrigins.get(photo.id);
        const ll = marker!.getLngLat();
        if (!origin) return;
        onDirectionChange(
          photo.id,
          bearingBetween(origin, { lat: ll.lat, lon: ll.lng }),
        );
      });
      marker.on("dragend", () => {
        marker!.setLngLat([photo.gps!.lon, photo.gps!.lat]);
        dragOrigins.delete(photo.id);
      });
      markers.set(photo.id, marker);
    } else if (!dragOrigins.has(photo.id)) {
      marker.setLngLat(shown);
    }

    const el = marker.getElement();
    el.style.display = visible ? "block" : "none";
    if (visible) el.innerHTML = pinHtml(photo, selected, stack.total);
  }
}

function pinHtml(photo: Photo, selected: boolean, stackCount: number) {
  const border = selected ? "3px solid #2f9e9a" : "3px solid #fff";
  const label = photo.format.toUpperCase();
  const thumb = photo.thumbUrl
    ? `<img src="${photo.thumbUrl}" alt="" style="width:100%;height:100%;object-fit:cover;border-radius:999px;max-width:none;max-height:none;" onerror="this.style.display='none';this.nextElementSibling.style.display='grid';" /><div style="display:none;width:100%;height:100%;border-radius:999px;background:#d8e2e8;place-items:center;font-size:10px;font-weight:600;color:#6b7a88;">${label}</div>`
    : `<div style="width:100%;height:100%;border-radius:999px;background:#d8e2e8;display:grid;place-items:center;font-size:10px;font-weight:600;color:#6b7a88;">${label}</div>`;
  const badge =
    stackCount > 1
      ? `<span style="position:absolute;top:-4px;right:-4px;min-width:18px;height:18px;padding:0 4px;border-radius:999px;background:#2f9e9a;color:#fff;font-size:10px;font-weight:700;display:grid;place-items:center;border:2px solid #fff;">${stackCount}</span>`
      : "";
  return `<div style="display:flex;flex-direction:column;align-items:center;">
    <div style="position:relative;width:52px;height:52px;border-radius:999px;overflow:visible;border:${border};background:#fff;">${thumb}${badge}</div>
    <div style="width:0;height:0;border-left:7px solid transparent;border-right:7px solid transparent;border-top:10px solid ${selected ? "#2f9e9a" : "#fff"};margin-top:-1px;"></div>
    <div style="width:8px;height:8px;border-radius:999px;background:#2f9e9a;margin-top:2px;"></div>
  </div>`;
}
