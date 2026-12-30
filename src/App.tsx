import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { ask } from "@tauri-apps/plugin-dialog";
import { revealItemInDir } from "@tauri-apps/plugin-opener";
import { ContextMenu, type ContextMenuItem } from "./components/ContextMenu";
import { Header } from "./components/Header";
import { AddressSearch, type GeocodeHit } from "./components/AddressSearch";
import { MapCanvas } from "./components/MapCanvas";
import { MapToolbar } from "./components/MapControls";
import { Filmstrip, type RevealPhotoRequest } from "./components/Filmstrip";
import { EmptyState } from "./components/EmptyState";
import { SaveModal } from "./components/SaveModal";
import { GpxPanel } from "./components/GpxPanel";
import { MetadataPanel } from "./components/MetadataPanel";
import { QuickView } from "./components/QuickView";
import { AbsorbDialog } from "./components/AbsorbDialog";
import { PlaceDragGhost } from "./components/PlaceDragGhost";
import { ShortcutHelpModal } from "./components/ShortcutHelpModal";
import { CloseIcon } from "./components/Icons";
import { usePhotos } from "./hooks/usePhotos";
import { loadSettings, saveSettings } from "./lib/settings";
import { computeClusterMoveUpdates } from "./lib/markerLayout";
import { parseCoordinateInput } from "./lib/coords";
import { proposeTimeAbsorb } from "./lib/timeAbsorb";
import { cancelPlaceDrag, getPlaceDrag } from "./lib/placeDrag";
import {
  checkBackend,
  isTauri,
  loadGpxTrack,
  pickFolder,
  pickGpx,
  pickPhotosOrFolder,
  prepareSamples,
} from "./lib/tauriApi";
import type {
  AbsorbProposal,
  AppSettings,
  BaseMapMode,
  FilmstripSort,
  FitRequest,
  FlyToRequest,
  GpsPoint,
  GpxTrack,
  Photo,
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

const DEFAULT_STAGE_INSETS = { stageTop: 42, stageBottomInset: 172 };

export default function App() {
  const [settings, setSettings] = useState<AppSettings>(() => loadSettings());
  const settingsRef = useRef(settings);
  settingsRef.current = settings;

  const photosApi = usePhotos(settings.filmstripSort);
  const apiRef = useRef(photosApi);
  apiRef.current = photosApi;

  const dirtyCountRef = useRef(photosApi.dirtyCount);
  dirtyCountRef.current = photosApi.dirtyCount;

  const rootRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);

  const [baseMap, setBaseMap] = useState<BaseMapMode>("map");
  const flyNonceRef = useRef(0);
  const [flyToRequest, setFlyToRequest] = useState<FlyToRequest | null>(null);
  const fitNonceRef = useRef(0);
  const [fitRequest, setFitRequest] = useState<FitRequest | null>(null);
  const [stageInsets, setStageInsets] = useState(DEFAULT_STAGE_INSETS);
  const zoomNonceRef = useRef(0);
  const [zoomRequest, setZoomRequest] = useState<{
    delta: 1 | -1;
    nonce: number;
  } | null>(null);
  const [zoomBounds, setZoomBounds] = useState({
    canZoomIn: true,
    canZoomOut: true,
  });
  const [isWebglFallback, setIsWebglFallback] = useState(false);

  const revealNonceRef = useRef(0);
  const [revealPhotoRequest, setRevealPhotoRequest] =
    useState<RevealPhotoRequest | null>(null);
  const revealNextSelectionRef = useRef<"center" | "nearest" | null>(null);

  const [backendOk, setBackendOk] = useState<boolean | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [gpxTrack, setGpxTrack] = useState<GpxTrack | null>(null);
  const [quickViewOpen, setQuickViewOpen] = useState(false);
  const [quickViewPinned, setQuickViewPinned] = useState(false);
  const quickViewPinnedRef = useRef(quickViewPinned);
  quickViewPinnedRef.current = quickViewPinned;
  const [pinContextMenu, setPinContextMenu] = useState<{
    x: number;
    y: number;
    ids: string[];
  } | null>(null);
  const [absorbOpen, setAbsorbOpen] = useState(false);
  const [absorbClockShift, setAbsorbClockShift] = useState(0);
  const [absorbProposals, setAbsorbProposals] = useState<AbsorbProposal[]>([]);
  const [isDraggingOver, setIsDraggingOver] = useState(false);
  const [shortcutHelpOpen, setShortcutHelpOpen] = useState(false);
  const shortcutHelpOpenRef = useRef(shortcutHelpOpen);
  shortcutHelpOpenRef.current = shortcutHelpOpen;

  const [rightPanelOpen, setRightPanelOpen] = useState<boolean>(() =>
    typeof window !== "undefined" ? window.innerWidth >= 1120 : true,
  );
  const userToggledRightPanelRef = useRef(false);

  const toggleRightPanel = useCallback(() => {
    userToggledRightPanelRef.current = true;
    setRightPanelOpen((prev) => !prev);
  }, []);

  useEffect(() => {
    const onResize = () => {
      if (userToggledRightPanelRef.current) return;
      setRightPanelOpen(window.innerWidth >= 1120);
    };
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  const isModalOpenRef = useRef(false);
  isModalOpenRef.current = !!photosApi.saveProgress || absorbOpen;

  const arrowAnchorIdxRef = useRef<number | null>(null);
  const arrowCursorIdxRef = useRef<number | null>(null);

  const gpxLine = useMemo<GpsPoint[] | null>(() => {
    if (!gpxTrack || gpxTrack.points.length === 0) return null;
    return gpxTrack.points.map((p) => ({ lat: p.lat, lon: p.lon }));
  }, [gpxTrack]);

  const gpxSegments = useMemo<GpsPoint[][] | null>(() => {
    if (!gpxTrack) return null;
    if (gpxTrack.segments && gpxTrack.segments.length > 0) {
      return gpxTrack.segments;
    }
    if (gpxTrack.points.length > 0) {
      return [gpxTrack.points.map((p) => ({ lat: p.lat, lon: p.lon }))];
    }
    return null;
  }, [gpxTrack]);

  const placing = useMemo(
    () => photosApi.selectedPhotos.some((p) => !p.gps),
    [photosApi.selectedPhotos],
  );

  const requestReveal = useCallback(
    (target: string | string[], mode: "center" | "nearest") => {
      const ids = typeof target === "string" ? [target] : target;
      if (!ids.length) return;
      const api = apiRef.current;
      if (api.visiblePhotos.length < api.photos.length) {
        const visible = new Set(api.visiblePhotos.map((photo) => photo.id));
        if (ids.some((id) => !visible.has(id))) api.resetFilters();
      }
      setRevealPhotoRequest({ id: ids[0], mode, nonce: ++revealNonceRef.current });
    },
    [],
  );

  // Reveal the first affected thumbnail after Undo/Redo updates selectedIds.
  useEffect(() => {
    const mode = revealNextSelectionRef.current;
    if (!mode) return;
    revealNextSelectionRef.current = null;
    const firstId = photosApi.selectedIds.values().next().value;
    if (firstId) {
      requestReveal(firstId, mode);
    }
  }, [photosApi.selectedIds, requestReveal]);

  const measureStageInsets = useCallback(() => {
    const rootEl = rootRef.current;
    const stageEl = stageRef.current;
    if (!rootEl || !stageEl) return;
    const rootRect = rootEl.getBoundingClientRect();
    const stageRect = stageEl.getBoundingClientRect();
    if (rootRect.width === 0 || rootRect.height === 0) return;

    const stageTop = Math.round(Math.max(0, stageRect.top - rootRect.top));
    const stageBottomInset = Math.round(
      Math.max(0, rootRect.bottom - stageRect.bottom),
    );
    setStageInsets((prev) =>
      prev.stageTop === stageTop && prev.stageBottomInset === stageBottomInset
        ? prev
        : { stageTop, stageBottomInset },
    );
  }, []);

  useEffect(() => {
    measureStageInsets();
    const ro =
      typeof ResizeObserver !== "undefined"
        ? new ResizeObserver(() => measureStageInsets())
        : null;
    if (rootRef.current) ro?.observe(rootRef.current);
    if (stageRef.current) ro?.observe(stageRef.current);
    return () => ro?.disconnect();
  }, [measureStageInsets]);

  // Derived synchronously so MapCanvas receives updated side-panel padding on the exact render.
  const fitPadding = useMemo(
    () => ({
      // Pin head extends 66-74px above anchor tip; clear docked Header cleanly
      top: stageInsets.stageTop + 78,
      // stageBottomInset already includes docked MapToolbar + Filmstrip height
      bottom: stageInsets.stageBottomInset + 22,
      // Clear left-docked Lightroom GpxPanel (308px + half-pin margin)
      left: gpxTrack ? 344 : 48,
      // Clear right-docked Lightroom MetadataPanel (264px + half-pin margin)
      right: rightPanelOpen ? 300 : 48,
    }),
    [stageInsets.stageTop, stageInsets.stageBottomInset, gpxTrack, rightPanelOpen],
  );

  const patchSettings = useCallback((patch: Partial<AppSettings>) => {
    setSettings((prev) => {
      const next = { ...prev, ...patch };
      saveSettings(next);
      return next;
    });
  }, []);

  const fitToPoints = useCallback((points: GpsPoint[]) => {
    if (points.length === 0) return;
    setFitRequest({ points, nonce: ++fitNonceRef.current });
  }, []);

  const fitToImported = useCallback(
    (loaded: Photo[]) => {
      const points = loaded
        .map((p) => p.gps)
        .filter((g): g is GpsPoint => g !== null);
      fitToPoints(points);
    },
    [fitToPoints],
  );

  const handleFitAll = useCallback(() => {
    const points = apiRef.current.placedPhotos
      .map((p) => p.gps)
      .filter((g): g is GpsPoint => g !== null);
    fitToPoints(points);
  }, [fitToPoints]);

  const handleZoomIn = useCallback(() => {
    setZoomRequest({ delta: 1, nonce: ++zoomNonceRef.current });
  }, []);

  const handleZoomOut = useCallback(() => {
    setZoomRequest({ delta: -1, nonce: ++zoomNonceRef.current });
  }, []);

  const handleUndo = useCallback(() => {
    const n = apiRef.current.undo();
    if (n > 0) {
      revealNextSelectionRef.current = "center";
      setToast(`실행 취소 · ${n}장`);
    }
  }, []);

  const handleRedo = useCallback(() => {
    const n = apiRef.current.redo();
    if (n > 0) {
      revealNextSelectionRef.current = "center";
      setToast(`다시 실행 · ${n}장`);
    }
  }, []);

  useEffect(() => {
    if (!isTauri()) {
      setBackendOk(false);
      return;
    }
    checkBackend()
      .then((b) => {
        setBackendOk(b.exiftool);
        if (!b.exiftool) {
          setToast("ExifTool 런타임을 실행할 수 없어 GPS 저장이 비활성화되었습니다.");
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
          if (isModalOpenRef.current || shortcutHelpOpenRef.current || quickViewPinnedRef.current ||
              apiRef.current.importing) {
            setIsDraggingOver(false);
            return;
          }
          if (event.payload.type === "enter") {
            // Only OS file drags carry paths; in-page drags (filmstrip → map) must not show the import overlay.
            setIsDraggingOver((event.payload.paths?.length ?? 0) > 0);
          } else if (event.payload.type === "leave") {
            setIsDraggingOver(false);
          } else if (event.payload.type === "drop") {
            setIsDraggingOver(false);
            const paths = event.payload.paths;
            if (paths?.length) {
              const gpxPaths = paths.filter((p) => /\.gpx$/i.test(p));
              const mediaPaths = paths.filter((p) => !/\.gpx$/i.test(p));
              if (gpxPaths.length > 0) {
                void loadGpxTrack(gpxPaths[0])
                  .then((track) => {
                    setGpxTrack(track);
                    setToast(`GPX 트랙을 불러왔습니다 · ${track.pointCount}개 지점`);
                  })
                  .catch((e) => {
                    setToast(e instanceof Error ? e.message : String(e));
                  });
              }
              if (mediaPaths.length > 0) {
                void apiRef.current.importFromPaths(mediaPaths).then((loaded) => {
                  const points = loaded
                    .map((p) => p.gps)
                    .filter((g): g is GpsPoint => g !== null);
                  if (points.length > 0) {
                    setFitRequest({ points, nonce: ++fitNonceRef.current });
                  }
                });
              }
            }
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

  // Keyboard shortcuts (registered once, reads latest state via ref)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing || isTypingTarget(e.target)) return;
      if (quickViewPinnedRef.current) {
        if (e.key === "Escape") {
          e.preventDefault();
          setQuickViewPinned(false);
          return;
        }
        if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
      }

      // Ignore general shortcuts while a modal dialog is open
      if (isModalOpenRef.current) return;

      // Shortcut help modal open: close on Escape or ?
      if (shortcutHelpOpenRef.current) {
        if (e.key === "Escape" || e.key === "?") {
          e.preventDefault();
          setShortcutHelpOpen(false);
        }
        return;
      }

      // ? toggles shortcut help
      if (e.key === "?") {
        e.preventDefault();
        setShortcutHelpOpen((prev) => !prev);
        return;
      }

      // F8 toggles Lightroom Right Metadata Panel
      if (e.key === "F8") {
        e.preventDefault();
        toggleRightPanel();
        return;
      }

      const mod = e.metaKey || e.ctrlKey;
      const api = apiRef.current;

      // Undo: ⌘Z / Ctrl+Z (without shift)
      if (mod && !e.shiftKey && e.key.toLowerCase() === "z") {
        e.preventDefault();
        handleUndo();
        return;
      }

      // Redo: ⇧⌘Z / Ctrl+Shift+Z / Ctrl+Y / ⌘Y
      const isRedo =
        (mod && e.shiftKey && e.key.toLowerCase() === "z") ||
        (mod && !e.shiftKey && e.key.toLowerCase() === "y");
      if (isRedo) {
        e.preventDefault();
        handleRedo();
        return;
      }

      // Select all: ⌘A / Ctrl+A
      if (mod && !e.shiftKey && e.key.toLowerCase() === "a") {
        e.preventDefault();
        api.selectMany(api.visiblePhotos.map((p) => p.id));
        return;
      }

      // Deselect all (Lightroom Classic): ⌘D / Ctrl+D
      if (mod && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "d") {
        e.preventDefault();
        api.clearSelection();
        return;
      }

      // Save GPS: ⌘S / Ctrl+S (preventDefault always to avoid browser save)
      if (mod && !e.shiftKey && e.key.toLowerCase() === "s") {
        e.preventDefault();
        if (api.dirtyCount > 0 && !api.importing && backendOk) {
          void api.saveDirtyGps(settingsRef.current.preserveMtime);
        }
        return;
      }

      // Copy GPS: ⌘⇧C / Ctrl+Shift+C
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

      // Paste GPS: ⌘⇧V / Ctrl+Shift+V
      if (mod && e.shiftKey && e.key.toLowerCase() === "v") {
        e.preventDefault();
        if (api.gpsClipboard) {
          const n = api.pasteGpsToSelection();
          setToast(
            n > 0 ? `${n}장에 좌표 붙여넣기` : "붙여넣을 사진을 선택하세요",
          );
          return;
        }
        if (navigator.clipboard?.readText) {
          void navigator.clipboard
            .readText()
            .then((text) => {
              const parsed = parseCoordinateInput(text);
              if (parsed) {
                const n = apiRef.current.pasteGpsToSelection(parsed);
                setToast(
                  n > 0
                    ? `${n}장에 좌표 붙여넣기`
                    : "붙여넣을 사진을 선택하세요",
                );
              } else {
                setToast("먼저 좌표를 복사하세요 (⌘/Ctrl+Shift+C)");
              }
            })
            .catch(() => {
              setToast("먼저 좌표를 복사하세요 (⌘/Ctrl+Shift+C)");
            });
          return;
        }
        setToast("먼저 좌표를 복사하세요 (⌘/Ctrl+Shift+C)");
        return;
      }

      // Quickview: Space press-and-hold
      if (e.code === "Space" && !e.repeat) {
        if (e.target instanceof HTMLButtonElement && !e.target.classList.contains("pom-film-thumb")) return;
        if (api.selectedPhotos.length === 0) return;
        e.preventDefault();
        setQuickViewOpen(true);
        return;
      }

      // Escape clears the selection when no overlay is active.
      if (e.key === "Escape") {
        if (getPlaceDrag()) return;
        if (api.selectedIds.size > 0) {
          e.preventDefault();
          api.clearSelection();
          return;
        }
      }

      // Delete location: Delete / Backspace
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
        return;
      }

      // Non-conflicting map shortcuts (unmodified keys)
      if (!mod && !e.altKey) {
        if (e.key === "f" || e.key === "F") {
          const pts = api.placedPhotos
            .map((p) => p.gps)
            .filter((g): g is GpsPoint => g !== null);
          if (pts.length > 0) {
            e.preventDefault();
            setFitRequest({ points: pts, nonce: ++fitNonceRef.current });
          }
          return;
        }
        if (e.key === "+" || e.key === "=") {
          e.preventDefault();
          setZoomRequest({ delta: 1, nonce: ++zoomNonceRef.current });
          return;
        }
        if (e.key === "-" || e.key === "_") {
          e.preventDefault();
          setZoomRequest({ delta: -1, nonce: ++zoomNonceRef.current });
          return;
        }
      }

      // Arrow navigation: ← / → and ⇧← / ⇧→ (ignore modified browser back/forward)
      if (
        !mod &&
        !e.altKey &&
        (e.key === "ArrowLeft" || e.key === "ArrowRight")
      ) {
        e.preventDefault();
        const list = api.visiblePhotos;
        if (list.length === 0) return;

        const isLeft = e.key === "ArrowLeft";
        const isShift = e.shiftKey;

        const selectedIndices: number[] = [];
        list.forEach((p, idx) => {
          if (api.selectedIds.has(p.id)) selectedIndices.push(idx);
        });

        if (isShift) {
          let anchorIdx = arrowAnchorIdxRef.current;
          if (
            anchorIdx === null ||
            anchorIdx < 0 ||
            anchorIdx >= list.length ||
            !api.selectedIds.has(list[anchorIdx].id)
          ) {
            anchorIdx = selectedIndices.length > 0 ? selectedIndices[0] : 0;
            arrowAnchorIdxRef.current = anchorIdx;
          }

          let cursorIdx = arrowCursorIdxRef.current;
          if (
            cursorIdx === null ||
            cursorIdx < 0 ||
            cursorIdx >= list.length ||
            !api.selectedIds.has(list[cursorIdx].id)
          ) {
            cursorIdx =
              selectedIndices.length > 0
                ? isLeft
                  ? selectedIndices[0]
                  : selectedIndices[selectedIndices.length - 1]
                : anchorIdx;
          }

          const nextCursor = isLeft
            ? Math.max(0, cursorIdx - 1)
            : Math.min(list.length - 1, cursorIdx + 1);
          arrowCursorIdxRef.current = nextCursor;

          const [lo, hi] =
            anchorIdx < nextCursor
              ? [anchorIdx, nextCursor]
              : [nextCursor, anchorIdx];
          const newSelected = list.slice(lo, hi + 1).map((p) => p.id);
          api.selectMany(newSelected);
          requestReveal(list[nextCursor].id, "nearest");
        } else {
          let curIdx = -1;
          if (selectedIndices.length > 0) {
            curIdx = isLeft
              ? selectedIndices[0]
              : selectedIndices[selectedIndices.length - 1];
          }
          let nextIdx: number;
          if (curIdx === -1) {
            nextIdx = isLeft ? list.length - 1 : 0;
          } else {
            nextIdx = isLeft
              ? Math.max(0, curIdx - 1)
              : Math.min(list.length - 1, curIdx + 1);
          }
          arrowAnchorIdxRef.current = nextIdx;
          arrowCursorIdxRef.current = nextIdx;

          const targetPhoto = list[nextIdx];
          api.selectPhoto(targetPhoto.id, { additive: false });
          requestReveal(targetPhoto.id, "nearest");
        }
        return;
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === "Space") setQuickViewOpen(false);
    };
    const onBlur = () => setQuickViewOpen(false);
    const onPaste = (e: ClipboardEvent) => {
      if (isTypingTarget(e.target)) return;
      if (isModalOpenRef.current || shortcutHelpOpenRef.current || quickViewPinnedRef.current) return;
      const text = e.clipboardData?.getData("text/plain");
      if (!text) return;
      const parsed = parseCoordinateInput(text);
      if (!parsed) return;
      e.preventDefault();
      const api = apiRef.current;
      if (api.selectedIds.size > 0) {
        const n = api.pasteGpsToSelection(parsed);
        if (n > 0) {
          setToast(
            `${n}장에 좌표 붙여넣기 (${parsed.lat.toFixed(5)}, ${parsed.lon.toFixed(5)})`,
          );
        }
      } else {
        setFlyToRequest({
          gps: parsed,
          nonce: ++flyNonceRef.current,
          mode: "search",
        });
        setToast(`좌표로 이동: ${parsed.lat.toFixed(5)}, ${parsed.lon.toFixed(5)}`);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("blur", onBlur);
    window.addEventListener("paste", onPaste);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("blur", onBlur);
      window.removeEventListener("paste", onPaste);
    };
  }, [backendOk, handleRedo, handleUndo, requestReveal, toggleRightPanel]);

  // Unsaved-changes guard on window close (registered once, reads latest state via ref)
  useEffect(() => {
    if (!isTauri()) return;
    let disposed = false;
    let unlistenFn: (() => void) | undefined;

    (async () => {
      try {
        const win = getCurrentWindow();
        const unlisten = await win.onCloseRequested(async (event) => {
          if (apiRef.current.saveProgress?.running) {
            event.preventDefault();
            return;
          }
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

  const openPhotos = useCallback(async (pick: () => Promise<string[] | null>) => {
    try {
      const paths = await pick();
      if (paths?.length) fitToImported(await apiRef.current.importFromPaths(paths));
    } catch (e) {
      setToast(e instanceof Error ? e.message : String(e));
    }
  }, [fitToImported]);

  const handleOpenGpxClick = useCallback(async () => {
    try {
      const path = await pickGpx();
      if (!path) return;
      const track = await loadGpxTrack(path);
      setGpxTrack(track);
      setToast(`GPX 트랙을 불러왔습니다 · ${track.pointCount}개 지점`);
    } catch (e) {
      setToast(e instanceof Error ? e.message : String(e));
    }
  }, []);

  const openAbsorb = useCallback(() => {
    setAbsorbClockShift(0);
    const proposals = proposeTimeAbsorb(
      apiRef.current.photos,
      settingsRef.current.absorbWindowMinutes,
      0,
    );
    setAbsorbProposals(proposals);
    setAbsorbOpen(true);
  }, []);

  const handleOpenFilesClick = useCallback(() => {
    void openPhotos(pickPhotosOrFolder);
  }, [openPhotos]);

  const handleOpenFolderClick = useCallback(() => {
    void openPhotos(pickFolder);
  }, [openPhotos]);

  const handleToggleShortcutHelp = useCallback(() => {
    setShortcutHelpOpen((prev) => !prev);
  }, []);

  const handleAddressSelect = useCallback((hit: GeocodeHit) => {
    setFlyToRequest({
      gps: { lat: hit.lat, lon: hit.lon },
      nonce: ++flyNonceRef.current,
      mode: "search",
    });
  }, []);

  const searchSlot = useMemo(
    () => <AddressSearch onSelect={handleAddressSelect} />,
    [handleAddressSelect],
  );

  const handleMapClick = useCallback((gps: GpsPoint) => {
    const unplacedIds = apiRef.current.selectedPhotos
      .filter((p) => !p.gps)
      .map((p) => p.id);
    if (unplacedIds.length === 0) {
      if (apiRef.current.selectedIds.size > 0) {
        apiRef.current.clearSelection();
      }
      return;
    }
    apiRef.current.placeIdsAt(unplacedIds, gps);
  }, []);

  const handleClusterClick = useCallback(
    (ids: string[]) => {
      apiRef.current.selectMany(ids);
      requestReveal(ids, "center");
    },
    [requestReveal],
  );

  const handleClusterMove = useCallback(
    (ids: string[], to: GpsPoint, from: GpsPoint) => {
      const idSet = new Set(ids);
      const targets = apiRef.current.photos
        .filter(
          (p): p is Photo & { gps: GpsPoint } =>
            idSet.has(p.id) && p.gps !== null,
        )
        .map((p) => ({ id: p.id, gps: p.gps }));
      if (targets.length === 0) return;
      const updates = computeClusterMoveUpdates(targets, to, from);
      apiRef.current.applyGpsMap(Object.fromEntries(updates.map((u) => [u.id, u.gps])));
      apiRef.current.selectMany(targets.map((t) => t.id));
    },
    [],
  );

  const handlePinClick = useCallback(
    (id: string, additive: boolean) => {
      apiRef.current.selectPhoto(id, { additive });
      requestReveal(id, "center");
    },
    [requestReveal],
  );

  const handlePinMove = useCallback((id: string, gps: GpsPoint) => {
    apiRef.current.placeIdsAt([id], gps);
    apiRef.current.selectMany([id]);
  }, []);

  const handleDirectionChange = useCallback((id: string, degrees: number) => {
    apiRef.current.setDirectionForId(id, degrees);
    apiRef.current.selectMany([id]);
  }, []);

  const handleInspectorApplyGps = useCallback((ids: string[], gps: GpsPoint) => {
    const n = apiRef.current.placeIdsAt(ids, gps);
    if (n > 0) {
      setFlyToRequest({ gps, nonce: ++flyNonceRef.current, mode: "photo" });
      setToast(
        n === 1
          ? `좌표 적용 (${gps.lat.toFixed(5)}, ${gps.lon.toFixed(5)})`
          : `${n}장에 좌표 일괄 적용`,
      );
    }
  }, []);

  const handleDropPhotos = useCallback((ids: string[], gps: GpsPoint) => {
    apiRef.current.placeIdsAt(ids, gps);
    apiRef.current.selectMany(ids);
  }, []);

  const handleFlyTo = useCallback((id: string) => {
    const photo = apiRef.current.photos.find((p) => p.id === id);
    if (!photo?.gps) return;
    setFlyToRequest({
      gps: photo.gps,
      nonce: ++flyNonceRef.current,
      mode: "photo",
    });
  }, []);

  const handleSave = useCallback(() => {
    if (apiRef.current.dirtyCount === 0) return;
    void apiRef.current.saveDirtyGps(settingsRef.current.preserveMtime);
  }, []);

  const handleClearLocations = useCallback((ids: string[]) => {
    apiRef.current.clearLocationForIds(ids);
    setToast(
      ids.length === 1
        ? "위치 지움 · 필요하면 GPS 저장으로 파일에도 반영"
        : `${ids.length}장 위치 지움`,
    );
  }, []);

  const handleClearDirection = useCallback((ids: string[]) => {
    const n = apiRef.current.clearDirectionForIds(ids);
    if (n > 0) {
      setToast(n === 1 ? "촬영 방향 지움" : `${n}장 촬영 방향 지움`);
    }
  }, []);

  const handleRevertToDisk = useCallback((ids: string[]) => {
    const n = apiRef.current.revertPhotosToDisk(ids);
    if (n > 0) {
      setToast(
        n === 1
          ? "저장 전 원래 위치로 되돌림"
          : `${n}장을 원래 위치로 되돌림`,
      );
    }
  }, []);

  const confirmDiscardIfDirty = useCallback(
    async (dirtyTargetsCount: number, message: string): Promise<boolean> => {
      if (dirtyTargetsCount === 0) return true;
      if (isTauri()) {
        return ask(message, {
          title: "PicturesOnMap",
          kind: "warning",
          okLabel: "제외",
          cancelLabel: "취소",
        });
      }
      return window.confirm(message);
    },
    [],
  );

  const handleRemoveFromSession = useCallback(
    async (ids: string[]) => {
      const idSet = new Set(ids);
      const targets = apiRef.current.photos.filter((p) => idSet.has(p.id));
      if (targets.length === 0) return;
      const dirtyTargets = targets.filter((p) => p.dirty).length;
      const ok = await confirmDiscardIfDirty(
        dirtyTargets,
        `저장하지 않은 위치 변경 ${dirtyTargets}장이 포함되어 있습니다. 목록에서 제외할까요? (원본 파일은 삭제되지 않습니다)`,
      );
      if (!ok) return;
      const removed = apiRef.current.removePhotosFromSession(ids);
      if (removed > 0) {
        setToast(`${removed}장을 목록에서 제외했습니다`);
      }
    },
    [confirmDiscardIfDirty],
  );

  const handleClearAll = useCallback(async () => {
    const total = apiRef.current.photos.length;
    if (total === 0) return;
    const dirty = apiRef.current.dirtyCount;
    const ok = await confirmDiscardIfDirty(
      dirty,
      `저장하지 않은 위치 변경 ${dirty}장이 있습니다. 목록을 모두 비울까요? (원본 파일은 삭제되지 않습니다)`,
    );
    if (!ok) return;
    apiRef.current.clearAllPhotos();
    setQuickViewPinned(false);
    setToast("사진 목록을 비웠습니다");
  }, [confirmDiscardIfDirty]);

  const handleOpenQuickView = useCallback((id: string) => {
    apiRef.current.selectPhoto(id, { additive: false });
    setQuickViewPinned(true);
  }, []);

  const handlePinContextMenu = useCallback(
    (ids: string[], x: number, y: number) => {
      if (ids.length === 0) return;
      const selected = apiRef.current.selectedIds;
      const alreadyAllSelected =
        ids.length > 1
          ? ids.every((id) => selected.has(id))
          : selected.has(ids[0]);
      if (!alreadyAllSelected) {
        apiRef.current.selectMany(ids);
        requestReveal(ids, "center");
      }
      setPinContextMenu({ x, y, ids });
    },
    [requestReveal],
  );

  const handleFitGpxTrack = useCallback(() => {
    if (gpxLine && gpxLine.length > 0) {
      fitToPoints(gpxLine);
    }
  }, [gpxLine, fitToPoints]);

  const handleCopyGps = useCallback((id: string) => {
    const gps = apiRef.current.copyGpsFromSelection(id);
    setToast(
      gps
        ? `좌표 복사 ${gps.lat.toFixed(5)}, ${gps.lon.toFixed(5)}`
        : "GPS가 있는 사진을 선택하세요",
    );
  }, []);

  const handleRevealInFinder = useCallback(async (path: string) => {
    try {
      if (isTauri()) {
        await revealItemInDir(path);
      }
    } catch (e) {
      setToast(e instanceof Error ? e.message : String(e));
    }
  }, []);

  const handleSortChange = useCallback(
    (sort: FilmstripSort) => patchSettings({ filmstripSort: sort }),
    [patchSettings],
  );

  const handleToggleBreadcrumb = useCallback(() => {
    patchSettings({ showBreadcrumb: !settingsRef.current.showBreadcrumb });
  }, [patchSettings]);

  const singleSelectedPhoto = useMemo(
    () =>
      photosApi.selectedPhotos.length === 1
        ? photosApi.selectedPhotos[0]
        : null,
    [photosApi.selectedPhotos],
  );

  const quickViewPhoto = useMemo(() => {
    if (photosApi.selectedPhotos.length === 0) return null;
    return photosApi.selectedPhotos[photosApi.selectedPhotos.length - 1];
  }, [photosApi.selectedPhotos]);

  const quickViewIndex = useMemo(() => {
    if (!quickViewPhoto) return -1;
    return photosApi.visiblePhotos.findIndex((p) => p.id === quickViewPhoto.id);
  }, [photosApi.visiblePhotos, quickViewPhoto]);

  const handleQuickViewStep = useCallback(
    (delta: -1 | 1) => {
      const list = apiRef.current.visiblePhotos;
      if (list.length <= 1) return;
      const curPhoto = apiRef.current.selectedPhotos.at(-1);
      const curIdx = curPhoto ? list.findIndex((p) => p.id === curPhoto.id) : -1;
      const nextIdx =
        curIdx < 0
          ? 0
          : Math.max(0, Math.min(list.length - 1, curIdx + delta));
      if (nextIdx === curIdx) return;
      const target = list[nextIdx];
      apiRef.current.selectPhoto(target.id, { additive: false });
      requestReveal(target.id, "nearest");
    },
    [requestReveal],
  );

  const statusHint = useMemo(() => {
    if (photosApi.importing) {
      if (photosApi.importProgress && photosApi.importProgress.total > 0) {
        return `사진을 가져오는 중… ${photosApi.importProgress.done}/${photosApi.importProgress.total}`;
      }
      return "사진을 가져오는 중…";
    }
    if (photosApi.selectedPhotos.length > 0) {
      const unplaced = photosApi.selectedPhotos.filter((p) => !p.gps).length;
      return unplaced
        ? `지도를 클릭하면 미배치 사진 ${unplaced}장을 놓습니다`
        : "핀을 끌어 위치 이동 · ⌥/Alt를 누르고 끌어 방향 설정";
    }
    if (photosApi.photos.length) {
      return "사진을 지도로 끌어 놓거나 사진을 선택한 뒤 지도를 클릭하세요";
    }
    return null;
  }, [
    photosApi.importing,
    photosApi.importProgress,
    photosApi.photos.length,
    photosApi.selectedPhotos,
  ]);

  const activeToast = photosApi.importError ?? toast;

  const pinContextMenuItems = useMemo((): ContextMenuItem[] => {
    if (!pinContextMenu) return [];
    const idSet = new Set(pinContextMenu.ids);
    const selectedSet = photosApi.selectedIds;
    const useMultiSelection =
      pinContextMenu.ids.some((id) => selectedSet.has(id)) &&
      selectedSet.size > pinContextMenu.ids.length;
    const targetPhotos = useMultiSelection
      ? photosApi.photos.filter((p) => selectedSet.has(p.id))
      : photosApi.photos.filter((p) => idSet.has(p.id));
    if (targetPhotos.length === 0) return [];

    const lead = targetPhotos.find((p) => p.id === pinContextMenu.ids[0]) ?? targetPhotos[0];
    const targetIds = targetPhotos.map((p) => p.id);
    const placedIds = targetPhotos.filter((p) => p.gps).map((p) => p.id);
    const dirIds = targetPhotos
      .filter((p) => p.gps && p.direction != null)
      .map((p) => p.id);
    const dirtyIds = targetPhotos.filter((p) => p.dirty).map((p) => p.id);

    const items: ContextMenuItem[] = [
      {
        label: "크게 보기",
        shortcut: "Space",
        onClick: () => handleOpenQuickView(lead.id),
      },
    ];
    if (placedIds.length > 0) {
      items.push({
        label: "위치로 이동",
        dividerBefore: true,
        onClick: () => handleFlyTo(lead.id),
      });
      items.push({
        label: "좌표 복사",
        shortcut: "⌘⇧C",
        onClick: () => handleCopyGps(lead.id),
      });
    }
    if (dirIds.length > 0) {
      items.push({
        label:
          dirIds.length > 1
            ? `촬영 방향 지우기 (${dirIds.length}장)`
            : "촬영 방향 지우기",
        onClick: () => handleClearDirection(dirIds),
      });
    }
    if (dirtyIds.length > 0) {
      items.push({
        label:
          dirtyIds.length > 1
            ? `원래 위치로 되돌리기 (${dirtyIds.length}장)`
            : "원래 위치로 되돌리기",
        onClick: () => handleRevertToDisk(dirtyIds),
      });
    }
    if (placedIds.length > 0) {
      items.push({
        label:
          placedIds.length > 1
            ? `위치 지우기 (${placedIds.length}장)`
            : "위치 지우기",
        shortcut: "⌫",
        danger: true,
        onClick: () => handleClearLocations(placedIds),
      });
    }
    items.push({
      label:
        targetIds.length > 1
          ? `목록에서 제외 (${targetIds.length}장)`
          : "목록에서 제외",
      dividerBefore: true,
      onClick: () => void handleRemoveFromSession(targetIds),
    });
    if (targetPhotos.length === 1 && isTauri()) {
      items.push({
        label: "Finder에서 보기",
        onClick: () => void handleRevealInFinder(lead.path),
      });
    }
    return items;
  }, [
    handleClearDirection,
    handleClearLocations,
    handleCopyGps,
    handleFlyTo,
    handleOpenQuickView,
    handleRemoveFromSession,
    handleRevealInFinder,
    handleRevertToDisk,
    photosApi.photos,
    photosApi.selectedIds,
    pinContextMenu,
  ]);

  return (
    <div
      ref={rootRef}
      className="relative h-full w-full overflow-hidden bg-[var(--pom-bg)]"
    >
      {/* Layer 0: Full-bleed Map Canvas (Leaflet or MapLibre) */}
      <div inert={quickViewPinned} className="absolute inset-0">
        <MapCanvas
          photos={photosApi.photos}
          selectedIds={photosApi.selectedIds}
          baseMap={baseMap}
          flyToRequest={flyToRequest}
          fitRequest={fitRequest}
          fitPadding={fitPadding}
          zoomRequest={zoomRequest}
          onZoomBoundsChange={setZoomBounds}
          onFallbackModeChange={setIsWebglFallback}
          placing={placing}
          showBreadcrumb={settings.showBreadcrumb}
          gpxLine={gpxLine}
          gpxSegments={gpxSegments}
          onMapClick={handleMapClick}
          onClusterClick={handleClusterClick}
          onClusterMove={handleClusterMove}
          onPinClick={handlePinClick}
          onPinMove={handlePinMove}
          onDropPhotos={handleDropPhotos}
          onDirectionChange={handleDirectionChange}
          onPinContextMenu={handlePinContextMenu}
        />
      </div>

      {/* Layer 20: Docked Adobe Lightroom Classic Shell — guarantees zero Header/Toolbar/Filmstrip overlap */}
      <div inert={quickViewPinned} className="pointer-events-none absolute inset-0 z-20 flex flex-col">
        <Header
          dirtyCount={photosApi.dirtyCount}
          onSave={handleSave}
          saving={!!photosApi.saveProgress?.running}
          importing={photosApi.importing}
          backendOk={backendOk}
          onOpenFiles={handleOpenFilesClick}
          onOpenFolder={handleOpenFolderClick}
          onOpenGpx={handleOpenGpxClick}
          onOpenAbsorb={openAbsorb}
          gpxActive={!!gpxTrack}
          rightPanelOpen={rightPanelOpen}
          onToggleRightPanel={toggleRightPanel}
          settings={settings}
          onSettingsChange={patchSettings}
          canUndo={photosApi.canUndo}
          canRedo={photosApi.canRedo}
          onUndo={handleUndo}
          onRedo={handleRedo}
          onOpenShortcutHelp={handleToggleShortcutHelp}
          searchSlot={searchSlot}
        />

        {/* Safe Middle Map Viewport Stage */}
        <div
          ref={stageRef}
          data-testid="pom-stage"
          className="pointer-events-none relative min-h-0 flex-1"
        >
          {photosApi.photos.length === 0 && (
            <EmptyState
              trackOpen={!!gpxTrack}
              rightPanelOpen={rightPanelOpen}
              onOpenFiles={handleOpenFilesClick}
              onOpenFolder={handleOpenFolderClick}
              onLoadSamples={() => {
                if (isTauri()) {
                  void (async () => {
                    try {
                      const samplesDir = await prepareSamples();
                      const loaded = await apiRef.current.importFromPaths([
                        samplesDir,
                      ]);
                      fitToImported(loaded);
                    } catch (e) {
                      setToast(e instanceof Error ? e.message : String(e));
                    }
                  })();
                } else {
                  apiRef.current.loadDemoPhotos();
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
              onApply={(gpxSuggestions) => {
                const updates: Record<string, GpsPoint> = {};
                for (const s of gpxSuggestions) {
                  if (s.matched && s.gps) updates[s.photoId] = s.gps;
                }
                apiRef.current.applyGpsMap(updates);
                setToast(`${Object.keys(updates).length}장에 GPX 좌표 적용`);
              }}
              onFitTrack={handleFitGpxTrack}
              onClose={() => {
                setGpxTrack(null);
              }}
            />
          )}

          <MetadataPanel
            open={rightPanelOpen}
            onToggle={toggleRightPanel}
            selectedPhotos={photosApi.selectedPhotos}
            totalCount={photosApi.photos.length}
            placedCount={photosApi.placedPhotos.length}
            unplacedCount={photosApi.unplacedCount}
            dirtyCount={photosApi.dirtyCount}
            filterMode={photosApi.filterMode}
            onFilterModeChange={photosApi.setFilterMode}
            onApplyGps={handleInspectorApplyGps}
            onSetDirection={handleDirectionChange}
            onClearDirection={handleClearDirection}
            onClearLocations={handleClearLocations}
            onRevertToDisk={handleRevertToDisk}
            onFlyTo={handleFlyTo}
            onCopyGps={handleCopyGps}
            onQuickView={handleOpenQuickView}
          />

          {activeToast && (
            <div
              role="status"
              aria-live="polite"
              data-testid="pom-toast"
              className={`pointer-events-auto pom-pop-in absolute top-3 z-30 flex max-w-sm items-center gap-2 rounded-[3px] border bg-[var(--pom-surface-glass)] px-3 py-2 text-xs font-medium shadow-[var(--pom-shadow)] ${
                rightPanelOpen ? "right-[276px]" : "right-3"
              } ${
                photosApi.importError
                  ? "border-[var(--pom-danger)]/55 text-[var(--pom-danger-ink)]"
                  : "border-[#141414] ring-1 ring-inset ring-white/10 text-[var(--pom-ink)]"
              }`}
            >
              <span
                className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                  photosApi.importError
                    ? "bg-[var(--pom-danger)]"
                    : "bg-[var(--pom-map-accent)]"
                }`}
                aria-hidden
              />
              <span className="min-w-0 break-words">{activeToast}</span>
              {photosApi.importError ? (
                <button
                  type="button"
                  className="ml-1 shrink-0 rounded-[3px] px-1.5 py-0.5 text-[var(--pom-link)] transition hover:bg-[var(--pom-accent-soft)]"
                  onClick={() => photosApi.setImportError(null)}
                >
                  닫기
                </button>
              ) : (
                <button
                  type="button"
                  aria-label="알림 닫기"
                  onClick={() => setToast(null)}
                  className="ml-0.5 grid h-4 w-4 shrink-0 place-items-center rounded-[3px] text-[var(--pom-subtle)] transition hover:bg-[var(--pom-control)] hover:text-[var(--pom-ink-strong)]"
                >
                  <CloseIcon size={9} />
                </button>
              )}
            </div>
          )}
        </div>

        {/* Docked Lightroom Classic Map Toolbar Strip */}
        <MapToolbar
          baseMap={baseMap}
          onBaseMapChange={setBaseMap}
          showBreadcrumb={settings.showBreadcrumb}
          onToggleBreadcrumb={handleToggleBreadcrumb}
          statusHint={statusHint}
          backendWarning={backendOk === false && isTauri()}
          isWebglFallback={isWebglFallback}
          onZoomIn={handleZoomIn}
          onZoomOut={handleZoomOut}
          onFitAll={handleFitAll}
          canZoomIn={zoomBounds.canZoomIn}
          canZoomOut={zoomBounds.canZoomOut}
          placedCount={photosApi.placedPhotos.length}
        />

        <Filmstrip
          photos={photosApi.visiblePhotos}
          selectedIds={photosApi.selectedIds}
          selectedPhoto={singleSelectedPhoto}
          filterMode={photosApi.filterMode}
          onFilterModeChange={photosApi.setFilterMode}
          searchQuery={photosApi.searchQuery}
          onSearchQueryChange={photosApi.setSearchQuery}
          onSelect={photosApi.selectPhoto}
          onClearSelection={photosApi.clearSelection}
          onFlyTo={handleFlyTo}
          onQuickView={handleOpenQuickView}
          onClearLocations={handleClearLocations}
          onClearDirection={handleClearDirection}
          onRevertToDisk={handleRevertToDisk}
          onRemoveFromSession={handleRemoveFromSession}
          onClearAll={handleClearAll}
          onCopyGps={handleCopyGps}
          onRevealInFinder={isTauri() ? handleRevealInFinder : undefined}
          totalCount={photosApi.photos.length}
          dirtyCount={photosApi.dirtyCount}
          unplacedCount={photosApi.unplacedCount}
          sort={settings.filmstripSort}
          onSortChange={handleSortChange}
          revealPhotoRequest={revealPhotoRequest}
        />
      </div>

      {/* Layer 50+: Modals, QuickView, Drag Ghost, OS File Drop Overlay */}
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
            setToast(
              `${absorbProposals.length}장에 위치 흡수 적용 (저장은 GPS 저장)`,
            );
          }}
        />
      )}

      <QuickView
        key={quickViewPhoto?.id}
        photo={quickViewPhoto}
        open={quickViewOpen || quickViewPinned}
        index={quickViewIndex >= 0 ? quickViewIndex : undefined}
        total={photosApi.visiblePhotos.length}
        onPrev={quickViewPinned ? () => handleQuickViewStep(-1) : undefined}
        onNext={quickViewPinned ? () => handleQuickViewStep(1) : undefined}
        onCopyGps={quickViewPinned ? handleCopyGps : undefined}
        onClose={
          quickViewPinned ? () => setQuickViewPinned(false) : undefined
        }
      />
      <PlaceDragGhost />

      {pinContextMenu && pinContextMenuItems.length > 0 && (
        <ContextMenu
          x={pinContextMenu.x}
          y={pinContextMenu.y}
          items={pinContextMenuItems}
          onClose={() => setPinContextMenu(null)}
        />
      )}

      {photosApi.saveProgress && (
        <SaveModal
          progress={photosApi.saveProgress}
          onClose={() => photosApi.setSaveProgress(null)}
        />
      )}

      {isDraggingOver && (
        <div className="pointer-events-none fixed inset-0 z-50 flex items-center justify-center bg-black/65 backdrop-blur-[2px] transition-opacity">
          <div className="pom-pop-in flex flex-col items-center rounded-[6px] border-2 border-dashed border-[var(--pom-accent)] bg-[var(--pom-surface-glass-strong)] px-9 py-7 text-center shadow-[var(--pom-shadow-lg)]">
            <div className="pom-drop-ring relative mb-3 grid h-12 w-12 place-items-center rounded-full bg-[var(--pom-accent-soft)] text-[var(--pom-accent-strong)]">
              <DropPinIcon />
            </div>
            <p className="text-sm font-semibold text-[var(--pom-ink-strong)]">
              놓으면 사진을 가져옵니다
            </p>
            <p className="mt-1 text-xs text-[var(--pom-muted)]">
              사진 파일, 폴더 또는 GPX 트랙을 그대로 놓으세요
            </p>
          </div>
        </div>
      )}

      <ShortcutHelpModal
        open={shortcutHelpOpen}
        onClose={() => setShortcutHelpOpen(false)}
      />
    </div>
  );
}

function DropPinIcon() {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden>
      <path
        d="M12 22s7-6.2 7-12a7 7 0 1 0-14 0c0 5.8 7 12 7 12Z"
        stroke="currentColor"
        strokeWidth="2"
      />
      <circle cx="12" cy="10" r="2.5" fill="currentColor" />
    </svg>
  );
}
