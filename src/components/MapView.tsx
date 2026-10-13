import { useEffect, useRef } from "react";
import maplibregl, {
  type GeoJSONSource,
  type Map as MlMap,
  type MapMouseEvent,
} from "maplibre-gl";
import type { BaseMapMode, GpsPoint, Photo } from "../lib/types";
import { STREET_STYLE, satelliteStyle } from "../lib/mapStyles";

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
          thumb: p.thumbDataUrl ?? "",
          name: p.name,
        } satisfies FeatureProps,
        geometry: {
          type: "Point" as const,
          coordinates: [p.gps!.lon, p.gps!.lat],
        },
      })),
  };
}

export function MapView({
  photos,
  selectedIds,
  baseMap,
  flyToRequest,
  placing,
  onMapClick,
  onClusterClick,
  onPinClick,
  onDropPhotos,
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
  const onFatalMapErrorRef = useRef(onFatalMapError);
  const placingRef = useRef(placing);
  const selectedIdsRef = useRef(selectedIds);

  useEffect(() => {
    onMapClickRef.current = onMapClick;
    onClusterClickRef.current = onClusterClick;
    onPinClickRef.current = onPinClick;
    onDropPhotosRef.current = onDropPhotos;
    onFatalMapErrorRef.current = onFatalMapError;
    placingRef.current = placing;
    selectedIdsRef.current = selectedIds;
  });

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    const map = new maplibregl.Map({
      container: containerRef.current,
      style: STREET_STYLE,
      center: [127.0, 36.5],
      zoom: 6.2,
      attributionControl: { compact: true },
    });
    map.addControl(new maplibregl.NavigationControl({ visualizePitch: false }), "top-right");
    mapRef.current = map;

    map.on("error", (e) => {
      const msg = String(e.error ?? e);
      if (/webgl|context|shader|framebuffer/i.test(msg)) {
        onFatalMapErrorRef.current?.();
      }
    });

    map.on("load", () => {
      map.addSource("photos", {
        type: "geojson",
        data: toFeatureCollection([], new Set()),
        cluster: true,
        clusterMaxZoom: 14,
        clusterRadius: 52,
      });

      map.addLayer({
        id: "clusters",
        type: "circle",
        source: "photos",
        filter: ["has", "point_count"],
        paint: {
          "circle-color": "#2f9e9a",
          "circle-radius": [
            "step",
            ["get", "point_count"],
            18,
            10,
            22,
            30,
            28,
          ],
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
          "text-font": ["Noto Sans Regular"],
        },
        paint: {
          "text-color": "#ffffff",
        },
      });

      // Invisible hit layer for unclustered points — visual pins are HTML markers
      map.addLayer({
        id: "unclustered-hit",
        type: "circle",
        source: "photos",
        filter: ["!", ["has", "point_count"]],
        paint: {
          "circle-radius": 22,
          "circle-opacity": 0,
        },
      });
    });

    map.on("click", "clusters", async (e) => {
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
      const feats = (e as MapMouseEvent & { features?: Array<{ properties?: { id?: string } }> })
        .features;
      const id = feats?.[0]?.properties?.id;
      if (!id) return;
      e.originalEvent.stopPropagation();
      onPinClickRef.current(id, e.originalEvent.metaKey || e.originalEvent.ctrlKey);
    });

    map.on("click", (e) => {
      if (!placingRef.current) return;
      // Ignore clicks that hit a feature layer handled above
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

    return () => {
      markersRef.current.forEach((m) => m.remove());
      markersRef.current.clear();
      map.remove();
      mapRef.current = null;
    };
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const apply = () => {
      const style = baseMap === "map" ? STREET_STYLE : satelliteStyle();
      const center = map.getCenter();
      const zoom = map.getZoom();
      map.setStyle(style as never);
      map.once("styledata", () => {
        // Re-add sources/layers after style swap
        if (!map.getSource("photos")) {
          map.addSource("photos", {
            type: "geojson",
            data: toFeatureCollection(photos, selectedIds),
            cluster: true,
            clusterMaxZoom: 14,
            clusterRadius: 52,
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
        map.jumpTo({ center, zoom });
      });
    };
    if (map.isStyleLoaded()) apply();
    else map.once("load", apply);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only remap when basemap flips
  }, [baseMap]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const pushData = () => {
      const source = map.getSource("photos") as GeoJSONSource | undefined;
      if (source) {
        source.setData(toFeatureCollection(photos, selectedIds) as never);
      }
      syncHtmlMarkers(map, photos, selectedIds, markersRef.current, (id, additive) =>
        onPinClickRef.current(id, additive),
      );
    };
    const refreshMarkerVisibility = () => {
      syncHtmlMarkers(map, photos, selectedIds, markersRef.current, (id, additive) =>
        onPinClickRef.current(id, additive),
      );
    };
    if (map.isStyleLoaded() && map.getSource("photos")) pushData();
    else map.once("idle", pushData);
    map.on("moveend", refreshMarkerVisibility);
    map.on("zoomend", refreshMarkerVisibility);
    return () => {
      map.off("moveend", refreshMarkerVisibility);
      map.off("zoomend", refreshMarkerVisibility);
    };
  }, [photos, selectedIds]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !flyToRequest) return;
    map.flyTo({
      center: [flyToRequest.gps.lon, flyToRequest.gps.lat],
      zoom: Math.max(map.getZoom(), 13),
      essential: true,
      duration: 900,
    });
  }, [flyToRequest]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    map.getCanvas().style.cursor = placing ? "crosshair" : "";
  }, [placing]);

  return (
    <div
      ref={containerRef}
      className="absolute inset-0"
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes("application/x-pom-photos")) {
          e.preventDefault();
          e.dataTransfer.dropEffect = "copy";
        }
      }}
      onDrop={(e) => {
        const raw = e.dataTransfer.getData("application/x-pom-photos");
        if (!raw || !mapRef.current) return;
        e.preventDefault();
        try {
          const ids = JSON.parse(raw) as string[];
          const lngLat = mapRef.current.unproject([e.clientX, e.clientY]);
          // clientX/Y are viewport; need map container-relative
          const rect = mapRef.current.getCanvas().getBoundingClientRect();
          const point = mapRef.current.unproject([
            e.clientX - rect.left,
            e.clientY - rect.top,
          ]);
          void lngLat;
          onDropPhotosRef.current(ids, { lat: point.lat, lon: point.lng });
        } catch {
          /* ignore */
        }
      }}
    />
  );
}

function syncHtmlMarkers(
  map: MlMap,
  photos: Photo[],
  selectedIds: Set<string>,
  markers: globalThis.Map<string, maplibregl.Marker>,
  onPinClick: (id: string, additive: boolean) => void,
) {
  const placed = photos.filter((p) => p.gps);
  const keep = new Set(placed.map((p) => p.id));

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
    for (const p of placed) unclusteredIds.add(p.id);
  }

  for (const photo of placed) {
    const selected = selectedIds.has(photo.id);
    const visible = unclusteredIds.has(photo.id);
    let marker = markers.get(photo.id);
    if (!marker) {
      const el = document.createElement("button");
      el.type = "button";
      el.className = "pom-pin";
      el.style.cssText =
        "border:0;background:transparent;padding:0;cursor:pointer;filter:drop-shadow(0 8px 16px rgba(26,35,48,.18));";
      el.addEventListener("click", (ev) => {
        ev.stopPropagation();
        onPinClick(photo.id, ev.metaKey || ev.ctrlKey);
      });
      marker = new maplibregl.Marker({ element: el, anchor: "bottom" })
        .setLngLat([photo.gps!.lon, photo.gps!.lat])
        .addTo(map);
      markers.set(photo.id, marker);
    } else {
      marker.setLngLat([photo.gps!.lon, photo.gps!.lat]);
    }

    const el = marker.getElement();
    el.style.display = visible ? "block" : "none";
    if (visible) el.innerHTML = pinHtml(photo, selected);
  }
}

function pinHtml(photo: Photo, selected: boolean) {
  const border = selected ? "3px solid #2f9e9a" : "3px solid #fff";
  const thumb = photo.thumbDataUrl
    ? `<img src="${photo.thumbDataUrl}" alt="" style="width:100%;height:100%;object-fit:cover;border-radius:999px;" />`
    : `<div style="width:100%;height:100%;border-radius:999px;background:#d8e2e8;display:grid;place-items:center;font-size:10px;color:#6b7a88;">IMG</div>`;
  return `<div style="display:flex;flex-direction:column;align-items:center;">
    <div style="width:52px;height:52px;border-radius:999px;overflow:hidden;border:${border};background:#fff;">${thumb}</div>
    <div style="width:0;height:0;border-left:7px solid transparent;border-right:7px solid transparent;border-top:10px solid ${selected ? "#2f9e9a" : "#fff"};margin-top:-1px;"></div>
    <div style="width:8px;height:8px;border-radius:999px;background:#2f9e9a;margin-top:2px;"></div>
  </div>`;
}
