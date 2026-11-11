import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { ask } from "@tauri-apps/plugin-dialog";
import { revealItemInDir } from "@tauri-apps/plugin-opener";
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
  prepareSamples,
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
  const apiRef = useRef(photosApi);
  apiRef.current = photosApi;

  const dirtyCountRef = useRef(photosApi.dirtyCount);
  dirtyCountRef.current = photosApi.dirtyCount;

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
  const gpxMatchSeqRef = useRef(0);
  const [settings, setSettings] = useState<AppSettings>(() => loadSettings());
  const [quickViewOpen, setQuickViewOpen] = useState(false);
  const [absorbOpen, setAbsorbOpen] = useState(false);
  const [absorbClockShift, setAbsorbClockShift] = useState(0);
  const [absorbProposals, setAbsorbProposals] = useState<AbsorbProposal[]>([]);
  const [isDraggingOver, setIsDraggingOver] = useState(false);

  const gpxLine = useMemo<GpsPoint[] | null>(() => {
    if (!gpxTrack || gpxTrack.points.length === 0) return null;
    return gpxTrack.points.map((p) => ({ lat: p.lat, lon: p.lon }));
  }, [gpxTrack]);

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

  // Tauri window drag-and-drop listener (registered once, reads latest state via ref)
  useEffect(() => {
    if (!isTauri()) return;
    let disposed = false;
    let unlistenFn: (() => void) | undefined;

    (async () => {
      try {
        const webview = getCurrentWebview();
        const unlisten = await webview.onDragDropEvent((event) => {
          if (event.payload.type === "enter") {
            // Only OS file drags carry paths; in-page drags (filmstrip → map) must not show the import overlay.
            setIsDraggingOver((event.payload.paths?.length ?? 0) > 0);
          } else if (event.payload.type === "leave") {
            setIsDraggingOver(false);
          } else if (event.payload.type === "drop") {
            setIsDraggingOver(false);
            const paths = event.payload.paths;
            if (paths?.length) void apiRef.current.importFromPaths(paths);
          }
        });
        if (disposed) {
          unlisten();
        } else {
          unlistenFn = unlisten;
        }
      } catch {
        /* web preview */
      }
    })();

    return () => {
      disposed = true;
      unlistenFn?.();
    };
  }, []);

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

  // Keyboard: copy/paste GPS, Space quickview (registered once, reads latest state via ref)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (isTypingTarget(e.target)) return;
      const mod = e.metaKey || e.ctrlKey;
      const api = apiRef.current;

      if (mod && e.shiftKey && e.key.toLowerCase() === "c") {
        e.preventDefault();
        const gps = api.copyGpsFromSelection();
        setToast(
          gps
            ? `좌표 복사 ${gps.lat.toFixed(5)}, ${gps.lon.toFixed(5)}`
            : "GPS가 있는 사진을 선택하세요",
        );
        return;
      }
      if (mod && e.shiftKey && e.key.toLowerCase() === "v") {
        e.preventDefault();
        const n = api.pasteGpsToSelection();
        setToast(
          n > 0
            ? `${n}장에 좌표 붙여넣기`
            : api.gpsClipboard
              ? "붙여넣을 사진을 선택하세요"
              : "먼저 좌표를 복사하세요 (⌘/Ctrl+Shift+C)",
        );
        return;
      }

      if (e.code === "Space" && !e.repeat) {
        if (api.selectedPhotos.length === 0) return;
        e.preventDefault();
        setQuickViewOpen(true);
        return;
      }

      if (e.key === "Delete" || e.key === "Backspace") {
        const placed = api.selectedPhotos.filter((p) => p.gps);
        if (placed.length === 0) return;
        e.preventDefault();
        api.clearLocationForIds(placed.map((p) => p.id));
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
  }, []);

  // Unsaved-changes guard on window close (registered once, reads latest state via ref)
  useEffect(() => {
    if (!isTauri()) return;
    let disposed = false;
    let unlistenFn: (() => void) | undefined;

    (async () => {
      try {
        const win = getCurrentWindow();
        const unlisten = await win.onCloseRequested(async (event) => {
          const dirty = dirtyCountRef.current;
          if (dirty > 0) {
            event.preventDefault();
            const confirmed = await ask(
              `저장하지 않은 위치 변경 ${dirty}장이 있습니다. 저장하지 않고 닫을까요?`,
              {
                title: "PicturesOnMap",
                kind: "warning",
                okLabel: "닫기",
                cancelLabel: "취소",
              },
            );
            if (confirmed) {
              await win.destroy();
            }
          }
        });
        if (disposed) {
          unlisten();
        } else {
          unlistenFn = unlisten;
        }
      } catch {
        /* not tauri window */
      }
    })();

    return () => {
      disposed = true;
      unlistenFn?.();
    };
  }, []);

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
    setAbsorbClockShift(0);
    const proposals = proposeTimeAbsorb(
      photosApi.photos,
      settings.absorbWindowMinutes,
      0,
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
    if (photosApi.importing) {
      if (photosApi.importProgress && photosApi.importProgress.total > 0) {
        return `사진을 가져오는 중… ${photosApi.importProgress.done}/${photosApi.importProgress.total}`;
      }
      return "사진을 가져오는 중…";
    }
    if (placing) {
      return `선택 ${photosApi.selectedIds.size}장 · 지도 클릭 배치 · 필름 드래그=바로 배치 · ⌫ 위치 지우기 · 우클릭 메뉴`;
    }
    if (photosApi.photos.length) {
      return "필름→지도 드래그로 바로 배치 · 같은 좌표는 숫자 배지 클러스터 · ⌘⇧C/V · Space · ⌫ 위치 지우기 · 우클릭 메뉴";
    }
    return null;
  }, [
    photosApi.importing,
    photosApi.importProgress,
    photosApi.photos.length,
    photosApi.selectedIds.size,
    placing,
  ]);

  return (
    <div className="relative h-full w-full overflow-hidden">
      <MapCanvas
        photos={photosApi.photos}
        selectedIds={photosApi.selectedIds}
        baseMap={baseMap}
        flyToRequest={flyToRequest}
        placing={placing}
        showBreadcrumb={settings.showBreadcrumb}
        gpxLine={gpxLine}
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
              void (async () => {
                try {
                  const samplesDir = await prepareSamples();
                  await photosApi.importFromPaths([samplesDir]);
                } catch (e) {
                  setToast(e instanceof Error ? e.message : String(e));
                }
              })();
            } else {
              photosApi.loadDemoPhotos();
            }
          }}
          importing={photosApi.importing}
          importProgress={photosApi.importProgress}
        />
      )}

      {gpxTrack && (
        <GpxPanel
          track={gpxTrack}
          photos={photosApi.photos}
          selectedIds={photosApi.selectedIds}
          suggestions={gpxSuggestions}
          matching={gpxMatching}
          onMatch={(photosToMatch, options) => {
            if (photosToMatch.length === 0) {
              setGpxSuggestions([]);
              return;
            }
            setGpxMatching(true);
            // Live matching fires repeatedly; ignore out-of-order responses.
            const seq = ++gpxMatchSeqRef.current;
            void matchGpx(
              gpxTrack,
              photosToMatch.map((p) => ({
                photoId: p.id,
                takenAt: p.takenAt,
                takenOffset: p.takenOffset,
              })),
              options,
            )
              .then((res) => {
                if (seq === gpxMatchSeqRef.current) setGpxSuggestions(res);
              })
              .catch((e) => setToast(String(e)))
              .finally(() => {
                if (seq === gpxMatchSeqRef.current) setGpxMatching(false);
              });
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
            setAbsorbProposals(
              proposeTimeAbsorb(photosApi.photos, m, absorbClockShift),
            );
          }}
          clockShiftSeconds={absorbClockShift}
          onClockShiftChange={(shift) => {
            setAbsorbClockShift(shift);
            setAbsorbProposals(
              proposeTimeAbsorb(
                photosApi.photos,
                settings.absorbWindowMinutes,
                shift,
              ),
            );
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
        onClearLocations={(ids) => {
          photosApi.clearLocationForIds(ids);
          setToast(
            ids.length === 1
              ? "위치 지움 · 필요하면 GPS 저장으로 파일에도 반영"
              : `${ids.length}장 위치 지움`,
          );
        }}
        onCopyGps={(id) => {
          const gps = photosApi.copyGpsFromSelection(id);
          setToast(
            gps
              ? `좌표 복사 ${gps.lat.toFixed(5)}, ${gps.lon.toFixed(5)}`
              : "GPS가 있는 사진을 선택하세요",
          );
        }}
        onRevealInFinder={async (path) => {
          try {
            if (isTauri()) {
              await revealItemInDir(path);
            }
          } catch (e) {
            setToast(e instanceof Error ? e.message : String(e));
          }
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

      {isDraggingOver && (
        <div className="pointer-events-none fixed inset-0 z-50 flex items-center justify-center bg-white/75 backdrop-blur-sm transition-opacity">
          <div className="rounded-3xl border-2 border-dashed border-[var(--pom-accent)] bg-white/95 px-8 py-6 text-center shadow-[var(--pom-shadow)]">
            <p className="text-base font-semibold text-[var(--pom-accent-strong)]">
              놓으면 사진을 가져옵니다
            </p>
          </div>
        </div>
      )}
    </div>
  );
}
