import { useCallback, useEffect, useMemo, useState } from "react";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { Header } from "./components/Header";
import { AddressSearch } from "./components/AddressSearch";
import { MapCanvas } from "./components/MapCanvas";
import { Filmstrip } from "./components/Filmstrip";
import { EmptyState } from "./components/EmptyState";
import { SaveModal } from "./components/SaveModal";
import { GpxPanel } from "./components/GpxPanel";
import { QuickView } from "./components/QuickView";
import { AbsorbDialog } from "./components/AbsorbDialog";
import { PlaceDragGhost } from "./components/PlaceDragGhost";
import { usePhotos } from "./hooks/usePhotos";
import { loadSettings, saveSettings } from "./lib/settings";
import { proposeTimeAbsorb } from "./lib/timeAbsorb";
import { cancelPlaceDrag, getPlaceDrag } from "./lib/placeDrag";
import {
  checkBackend,
  isTauri,
  loadGpxTrack,
  matchGpx,
  pickFolder,
  pickGpx,
  pickPhotosOrFolder,
} from "./lib/tauriApi";
import type {
  AbsorbProposal,
  AppSettings,
  BaseMapMode,
  GpsPoint,
  GpxTrack,
  MatchSuggestion,
} from "./lib/types";

function isTypingTarget(el: EventTarget | null) {
  if (!(el instanceof HTMLElement)) return false;
  const tag = el.tagName;
  return (
    tag === "INPUT" ||
    tag === "TEXTAREA" ||
    tag === "SELECT" ||
    el.isContentEditable
  );
}

export default function App() {
  const photosApi = usePhotos();
  const [baseMap, setBaseMap] = useState<BaseMapMode>("map");
  const [flyToRequest, setFlyToRequest] = useState<{
    gps: GpsPoint;
    nonce: number;
  } | null>(null);
  const [backendOk, setBackendOk] = useState<boolean | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [gpxTrack, setGpxTrack] = useState<GpxTrack | null>(null);
  const [gpxSuggestions, setGpxSuggestions] = useState<MatchSuggestion[] | null>(
    null,
  );
  const [gpxMatching, setGpxMatching] = useState(false);
  const [settings, setSettings] = useState<AppSettings>(() => loadSettings());
  const [quickViewOpen, setQuickViewOpen] = useState(false);
  const [absorbOpen, setAbsorbOpen] = useState(false);
  const [absorbProposals, setAbsorbProposals] = useState<AbsorbProposal[]>([]);

  const placing = photosApi.selectedIds.size > 0;

  const patchSettings = useCallback((patch: Partial<AppSettings>) => {
    setSettings((prev) => {
      const next = { ...prev, ...patch };
      saveSettings(next);
      return next;
    });
  }, []);

  useEffect(() => {
    if (!isTauri()) {
      setBackendOk(false);
      setToast("Tauri 셸에서 실행해야 파일·EXIF 기능이 동작합니다.");
      return;
    }
    checkBackend()
      .then((b) => {
        setBackendOk(b.exiftool);
        if (!b.exiftool) {
          setToast("exiftool이 없습니다. GPS 읽기/쓰기가 불가합니다.");
        }
      })
      .catch((e) => {
        setBackendOk(false);
        setToast(String(e));
      });
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = window.setTimeout(() => setToast(null), 4200);
    return () => window.clearTimeout(t);
  }, [toast]);

  useEffect(() => {
    if (!isTauri()) return;
    let unlisten: (() => void) | undefined;
    (async () => {
      try {
        const webview = getCurrentWebview();
        unlisten = await webview.onDragDropEvent((event) => {
          if (event.payload.type === "drop") {
            const paths = event.payload.paths;
            if (paths?.length) void photosApi.importFromPaths(paths);
          }
        });
      } catch {
        /* web preview */
      }
    })();
    return () => unlisten?.();
  }, [photosApi]);

  // Escape / drop-outside-map cancels pointer place-drag.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && getPlaceDrag()) cancelPlaceDrag();
    };
    const onUp = () => {
      // Map capture handlers place first; leftover session = missed the map.
      queueMicrotask(() => {
        if (getPlaceDrag()) cancelPlaceDrag();
      });
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("pointerup", onUp);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("pointerup", onUp);
    };
  }, []);

  // Keyboard: copy/paste GPS, Space quickview
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (isTypingTarget(e.target)) return;
      const mod = e.metaKey || e.ctrlKey;

      if (mod && e.shiftKey && e.key.toLowerCase() === "c") {
        e.preventDefault();
        const gps = photosApi.copyGpsFromSelection();
        setToast(
          gps
            ? `좌표 복사 ${gps.lat.toFixed(5)}, ${gps.lon.toFixed(5)}`
            : "GPS가 있는 사진을 선택하세요",
        );
        return;
      }
      if (mod && e.shiftKey && e.key.toLowerCase() === "v") {
        e.preventDefault();
        const n = photosApi.pasteGpsToSelection();
        setToast(
          n > 0
            ? `${n}장에 좌표 붙여넣기`
            : photosApi.gpsClipboard
              ? "붙여넣을 사진을 선택하세요"
              : "먼저 좌표를 복사하세요 (⌘/Ctrl+Shift+C)",
        );
        return;
      }

      if (e.code === "Space" && !e.repeat) {
        if (photosApi.selectedPhotos.length === 0) return;
        e.preventDefault();
        setQuickViewOpen(true);
        return;
      }

      if (e.key === "Delete" || e.key === "Backspace") {
        const placed = photosApi.selectedPhotos.filter((p) => p.gps);
        if (placed.length === 0) return;
        e.preventDefault();
        photosApi.clearLocationForIds(placed.map((p) => p.id));
        setToast(
          placed.length === 1
            ? "위치 지움 · 필요하면 GPS 저장으로 파일에도 반영"
            : `${placed.length}장 위치 지움`,
        );
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === "Space") setQuickViewOpen(false);
    };
    const onBlur = () => setQuickViewOpen(false);
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("blur", onBlur);
    };
  }, [photosApi]);

  const openFiles = useCallback(async () => {
    const paths = await pickPhotosOrFolder();
    if (paths) await photosApi.importFromPaths(paths);
  }, [photosApi]);

  const openFolder = useCallback(async () => {
    const paths = await pickFolder();
    if (paths) await photosApi.importFromPaths(paths);
  }, [photosApi]);

  const openGpx = useCallback(async () => {
    const path = await pickGpx();
    if (!path) return;
    try {
      const track = await loadGpxTrack(path);
      setGpxTrack(track);
      setGpxSuggestions(null);
      setToast(`GPX 로드: ${track.pointCount}포인트`);
    } catch (e) {
      setToast(e instanceof Error ? e.message : String(e));
    }
  }, []);

  const openAbsorb = useCallback(() => {
    const proposals = proposeTimeAbsorb(
      photosApi.photos,
      settings.absorbWindowMinutes,
    );
    setAbsorbProposals(proposals);
    setAbsorbOpen(true);
  }, [photosApi.photos, settings.absorbWindowMinutes]);

  const handleMapClick = useCallback(
    (gps: GpsPoint) => {
      if (photosApi.selectedIds.size === 0) return;
      photosApi.placeSelectedAt(gps);
    },
    [photosApi],
  );

  const handleDropPhotos = useCallback(
    (ids: string[], gps: GpsPoint) => {
      photosApi.placeIdsAt(ids, gps);
      photosApi.selectMany(ids);
    },
    [photosApi],
  );

  const handleFlyTo = useCallback(
    (id: string) => {
      const photo = photosApi.photos.find((p) => p.id === id);
      if (!photo?.gps) return;
      setFlyToRequest({ gps: photo.gps, nonce: Date.now() });
    },
    [photosApi.photos],
  );

  const handleSave = useCallback(async () => {
    if (photosApi.dirtyCount === 0) return;
    await photosApi.saveDirtyGps(settings.preserveMtime);
  }, [photosApi, settings.preserveMtime]);

  const quickViewPhoto = useMemo(() => {
    if (photosApi.selectedPhotos.length === 0) return null;
    return photosApi.selectedPhotos[photosApi.selectedPhotos.length - 1];
  }, [photosApi.selectedPhotos]);

  const statusHint = useMemo(() => {
    if (photosApi.importing) return "사진을 가져오는 중…";
    if (placing) {
      return `선택 ${photosApi.selectedIds.size}장 · 지도 클릭 배치 · 필름 드래그=바로 배치 · Delete 위치 지움`;
    }
    if (photosApi.photos.length) {
      return "필름→지도 드래그로 바로 배치 · 같은 좌표는 숫자 배지 클러스터 · ⌘⇧C/V · Space · Delete";
    }
    return null;
  }, [photosApi.importing, photosApi.photos.length, photosApi.selectedIds.size, placing]);

  return (
    <div className="relative h-full w-full overflow-hidden">
      <MapCanvas
        photos={photosApi.photos}
        selectedIds={photosApi.selectedIds}
        baseMap={baseMap}
        flyToRequest={flyToRequest}
        placing={placing}
        showBreadcrumb={settings.showBreadcrumb}
        onMapClick={handleMapClick}
        onClusterClick={(ids) => photosApi.selectMany(ids)}
        onPinClick={(id, additive) =>
          photosApi.selectPhoto(id, { additive })
        }
        onDropPhotos={handleDropPhotos}
        onDirectionChange={photosApi.setDirectionForId}
      />

      <div className="pointer-events-none absolute inset-x-0 top-0 h-28 bg-gradient-to-b from-white/70 to-transparent" />
      <div className="pointer-events-none absolute inset-x-0 bottom-0 h-40 bg-gradient-to-t from-white/55 to-transparent" />

      <Header
        baseMap={baseMap}
        onBaseMapChange={setBaseMap}
        dirtyCount={photosApi.dirtyCount}
        onSave={() => void handleSave()}
        saving={!!photosApi.saveProgress?.running}
        onOpenFiles={() => void openFiles()}
        onOpenFolder={() => void openFolder()}
        onOpenGpx={() => void openGpx()}
        onOpenAbsorb={openAbsorb}
        settings={settings}
        onSettingsChange={patchSettings}
        searchSlot={
          <AddressSearch
            onSelect={(hit) =>
              setFlyToRequest({
                gps: { lat: hit.lat, lon: hit.lon },
                nonce: Date.now(),
              })
            }
          />
        }
      />

      {photosApi.photos.length === 0 && (
        <EmptyState
          onOpenFiles={() => void openFiles()}
          onOpenFolder={() => void openFolder()}
          onLoadSamples={() => {
            if (isTauri()) {
              void photosApi.importFromPaths(["/workspace/samples"]);
            } else {
              photosApi.loadDemoPhotos();
            }
          }}
          importing={photosApi.importing}
        />
      )}

      {gpxTrack && (
        <GpxPanel
          track={gpxTrack}
          photos={photosApi.photos}
          suggestions={gpxSuggestions}
          matching={gpxMatching}
          onMatch={(offsetSeconds) => {
            setGpxMatching(true);
            void matchGpx(
              gpxTrack,
              photosApi.photos.map((p) => ({
                photoId: p.id,
                takenAt: p.takenAt,
              })),
              offsetSeconds,
            )
              .then(setGpxSuggestions)
              .catch((e) => setToast(String(e)))
              .finally(() => setGpxMatching(false));
          }}
          onApply={() => {
            if (!gpxSuggestions) return;
            const updates: Record<string, GpsPoint> = {};
            for (const s of gpxSuggestions) {
              if (s.matched && s.gps) updates[s.photoId] = s.gps;
            }
            photosApi.applyGpsMap(updates);
            setToast(`${Object.keys(updates).length}장에 GPX 좌표 적용`);
          }}
          onClose={() => {
            setGpxTrack(null);
            setGpxSuggestions(null);
          }}
        />
      )}

      {absorbOpen && (
        <AbsorbDialog
          proposals={absorbProposals}
          windowMinutes={settings.absorbWindowMinutes}
          onWindowMinutes={(m) => {
            patchSettings({ absorbWindowMinutes: m });
            setAbsorbProposals(proposeTimeAbsorb(photosApi.photos, m));
          }}
          onCancel={() => setAbsorbOpen(false)}
          onConfirm={() => {
            const updates: Record<string, GpsPoint> = {};
            for (const p of absorbProposals) updates[p.photoId] = p.gps;
            photosApi.applyGpsMap(updates);
            setAbsorbOpen(false);
            setToast(`${absorbProposals.length}장에 위치 흡수 적용 (저장은 GPS 저장)`);
          }}
        />
      )}

      <QuickView photo={quickViewPhoto} open={quickViewOpen} />
      <PlaceDragGhost />

      <Filmstrip
        photos={photosApi.visiblePhotos}
        selectedIds={photosApi.selectedIds}
        unplacedOnly={photosApi.unplacedOnly}
        onToggleUnplaced={photosApi.setUnplacedOnly}
        onSelect={photosApi.selectPhoto}
        onFlyTo={handleFlyTo}
        onClearLocation={(id) => {
          photosApi.clearLocationForIds([id]);
          setToast("위치 지움");
        }}
        totalCount={photosApi.photos.length}
      />

      {statusHint && (
        <div className="pointer-events-none absolute bottom-[132px] left-1/2 z-20 -translate-x-1/2 rounded-full border border-[var(--pom-line)] bg-white/90 px-3 py-1.5 text-xs text-[var(--pom-muted)] shadow-[var(--pom-shadow)] backdrop-blur">
          {statusHint}
        </div>
      )}

      {(toast || photosApi.importError) && (
        <div className="absolute right-4 top-[72px] z-40 max-w-sm rounded-2xl border border-[var(--pom-line)] bg-white px-3 py-2 text-sm shadow-[var(--pom-shadow)]">
          {photosApi.importError ?? toast}
          {photosApi.importError && (
            <button
              type="button"
              className="ml-2 text-[var(--pom-accent)]"
              onClick={() => photosApi.setImportError(null)}
            >
              닫기
            </button>
          )}
        </div>
      )}

      {backendOk === false && isTauri() && (
        <div className="absolute bottom-36 left-4 z-30 rounded-2xl border border-[var(--pom-danger)]/30 bg-white px-3 py-2 text-xs text-[var(--pom-danger)] shadow">
          exiftool 필요 — GPS 읽기/쓰기 불가
        </div>
      )}

      {photosApi.saveProgress && (
        <SaveModal
          progress={photosApi.saveProgress}
          onClose={() => photosApi.setSaveProgress(null)}
        />
      )}
    </div>
  );
}
