import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { FilmstripFilter, FilmstripSort, Photo } from "../lib/types";
import {
  cancelPlaceDrag,
  idsForFilmstripDrag,
  startPlaceDrag,
  updatePlaceDrag,
} from "../lib/placeDrag";
import {
  DEFAULT_FILMSTRIP_THUMB_HEIGHT,
  loadFilmstripThumbHeight,
  MAX_FILMSTRIP_THUMB_HEIGHT,
  MIN_FILMSTRIP_THUMB_HEIGHT,
  saveFilmstripThumbHeight,
} from "../lib/settings";
import { ContextMenu, type ContextMenuItem } from "./ContextMenu";
import { CloseIcon } from "./Icons";

export type RevealPhotoRequest = {
  id: string;
  mode: "center" | "nearest";
  nonce: number;
};

type Props = {
  photos: Photo[];
  selectedIds: Set<string>;
  selectedPhoto?: Photo | null;
  filterMode: FilmstripFilter;
  onFilterModeChange: (mode: FilmstripFilter) => void;
  searchQuery?: string;
  onSearchQueryChange?: (q: string) => void;
  onSelect: (id: string, opts: { additive?: boolean; range?: boolean }) => void;
  onClearSelection?: () => void;
  onFlyTo: (id: string) => void;
  onQuickView?: (id: string) => void;
  onClearLocations: (ids: string[]) => void;
  onClearDirection?: (ids: string[]) => void;
  onRevertToDisk?: (ids: string[]) => void;
  onRemoveFromSession?: (ids: string[]) => void;
  onClearAll?: () => void;
  onCopyGps: (id: string) => void;
  onRevealInFinder?: (path: string) => void;
  totalCount: number;
  dirtyCount?: number;
  unplacedCount?: number;
  sort?: FilmstripSort;
  onSortChange?: (sort: FilmstripSort) => void;
  revealPhotoRequest?: RevealPhotoRequest | null;
};

const DRAG_THRESHOLD_PX = 6;
const COMPACT_THUMB_HEIGHT = 68;
const KEYBOARD_RESIZE_STEP_PX = 8;
const BASE_THUMB_WIDTH = 120;

function clearBrowserSelection() {
  if (typeof window === "undefined") return;
  const sel = window.getSelection();
  if (sel && (sel.rangeCount > 0 || !sel.isCollapsed)) {
    sel.removeAllRanges();
  }
}

export const Filmstrip = memo(function Filmstrip({
  photos,
  selectedIds,
  selectedPhoto = null,
  filterMode,
  onFilterModeChange,
  searchQuery = "",
  onSearchQueryChange,
  onSelect,
  onClearSelection,
  onFlyTo,
  onQuickView,
  onClearLocations,
  onClearDirection,
  onRevertToDisk,
  onRemoveFromSession,
  onClearAll,
  onCopyGps,
  onRevealInFinder,
  totalCount,
  dirtyCount = 0,
  unplacedCount = 0,
  sort = "taken",
  onSortChange,
  revealPhotoRequest = null,
}: Props) {
  const isFiltered = filterMode !== "all" || searchQuery.trim().length > 0;
  const dockRef = useRef<HTMLDivElement>(null);
  const stripRef = useRef<HTMLDivElement>(null);
  const pointerDragRef = useRef<{
    photoId: string;
    startX: number;
    startY: number;
    active: boolean;
    pointerId: number;
    initialButtons: number;
  } | null>(null);
  const suppressClickRef = useRef(false);

  const [preferredHeight, setPreferredHeight] = useState<number>(() =>
    loadFilmstripThumbHeight(),
  );
  const [viewportHeight, setViewportHeight] = useState<number>(() =>
    typeof window !== "undefined" ? window.innerHeight : 900,
  );
  const [isResizing, setIsResizing] = useState(false);

  const maxAllowedHeight = Math.max(
    MIN_FILMSTRIP_THUMB_HEIGHT,
    Math.min(MAX_FILMSTRIP_THUMB_HEIGHT, Math.floor(viewportHeight * 0.34)),
  );
  const effectiveThumbHeight = Math.min(
    maxAllowedHeight,
    Math.max(MIN_FILMSTRIP_THUMB_HEIGHT, preferredHeight),
  );
  const thumbWidth = Math.round(
    (effectiveThumbHeight * BASE_THUMB_WIDTH) / DEFAULT_FILMSTRIP_THUMB_HEIGHT,
  );
  const isCompact = effectiveThumbHeight < COMPACT_THUMB_HEIGHT;

  const maxAllowedHeightRef = useRef(maxAllowedHeight);
  maxAllowedHeightRef.current = maxAllowedHeight;
  const effectiveThumbHeightRef = useRef(effectiveThumbHeight);
  effectiveThumbHeightRef.current = effectiveThumbHeight;

  const resizeDragRef = useRef<{
    pointerId: number;
    initialButtons: number;
    startY: number;
    startHeight: number;
    currentHeight: number;
    moved: boolean;
  } | null>(null);

  const photosById = useMemo(
    () => new Map(photos.map((p) => [p.id, p])),
    [photos],
  );
  const photosByIdRef = useRef<Map<string, Photo>>(photosById);
  photosByIdRef.current = photosById;

  const selectedIdsRef = useRef(selectedIds);
  selectedIdsRef.current = selectedIds;

  const onSelectRef = useRef(onSelect);
  onSelectRef.current = onSelect;
  const onFlyToRef = useRef(onFlyTo);
  onFlyToRef.current = onFlyTo;
  const onClearLocationsRef = useRef(onClearLocations);
  onClearLocationsRef.current = onClearLocations;

  const [contextMenu, setContextMenu] = useState<{
    x: number;
    y: number;
    photo: Photo;
  } | null>(null);

  const activeSinglePhoto = useMemo(() => {
    if (selectedIds.size !== 1) return null;
    if (selectedPhoto) return selectedPhoto;
    const onlyId = selectedIds.values().next().value;
    return onlyId ? (photosById.get(onlyId) ?? null) : null;
  }, [selectedIds, selectedPhoto, photosById]);

  useEffect(() => {
    const onResize = () => setViewportHeight(window.innerHeight);
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  useEffect(() => {
    const dock = dockRef.current;
    if (!dock) return;
    const onSelectStart = (e: Event) => {
      if (!(e.target instanceof HTMLInputElement)) e.preventDefault();
    };
    dock.addEventListener("selectstart", onSelectStart);
    return () => dock.removeEventListener("selectstart", onSelectStart);
  }, []);

  useEffect(() => {
    if (!isResizing) return;
    const style = document.body.style as CSSStyleDeclaration & {
      webkitUserSelect?: string;
    };
    const prevCursor = style.cursor;
    const prevUserSelect = style.userSelect;
    const prevWebkitUserSelect = style.webkitUserSelect ?? "";
    style.cursor = "ns-resize";
    style.userSelect = "none";
    style.webkitUserSelect = "none";
    return () => {
      style.cursor = prevCursor;
      style.userSelect = prevUserSelect;
      style.webkitUserSelect = prevWebkitUserSelect;
    };
  }, [isResizing]);

  const finishResizeDrag = useCallback((persist: boolean) => {
    const st = resizeDragRef.current;
    if (!st) return;
    resizeDragRef.current = null;
    setIsResizing(false);
    if (persist && st.moved) {
      saveFilmstripThumbHeight(st.currentHeight);
    }
  }, []);

  useEffect(() => {
    const onWindowPointerMove = (e: PointerEvent) => {
      const st = resizeDragRef.current;
      if (!st || st.pointerId !== e.pointerId) return;
      // Some WKWebView inputs report zero buttons even on pointerdown.
      if (st.initialButtons !== 0 && e.pointerType === "mouse" && e.buttons === 0) {
        finishResizeDrag(true);
        return;
      }
      const delta = st.startY - e.clientY;
      const nextHeight = Math.min(
        maxAllowedHeightRef.current,
        Math.max(
          MIN_FILMSTRIP_THUMB_HEIGHT,
          Math.round(st.startHeight + delta),
        ),
      );
      if (nextHeight !== st.currentHeight) {
        st.currentHeight = nextHeight;
        st.moved = true;
        setPreferredHeight(nextHeight);
      }
    };

    const onWindowPointerUp = (e: PointerEvent) => {
      const st = resizeDragRef.current;
      if (!st || st.pointerId !== e.pointerId) return;
      finishResizeDrag(true);
    };

    const onWindowPointerCancel = (e: PointerEvent) => {
      const st = resizeDragRef.current;
      if (!st || st.pointerId !== e.pointerId) return;
      finishResizeDrag(true);
    };

    const onWindowBlur = () => {
      if (!resizeDragRef.current) return;
      finishResizeDrag(true);
    };

    window.addEventListener("pointermove", onWindowPointerMove);
    window.addEventListener("pointerup", onWindowPointerUp);
    window.addEventListener("pointercancel", onWindowPointerCancel);
    window.addEventListener("blur", onWindowBlur);
    return () => {
      window.removeEventListener("pointermove", onWindowPointerMove);
      window.removeEventListener("pointerup", onWindowPointerUp);
      window.removeEventListener("pointercancel", onWindowPointerCancel);
      window.removeEventListener("blur", onWindowBlur);
    };
  }, [finishResizeDrag]);

  const handleResizePointerDown = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (e.button !== 0) return;
      e.stopPropagation();
      e.preventDefault();
      const startHeight = effectiveThumbHeightRef.current;
      resizeDragRef.current = {
        pointerId: e.pointerId,
        initialButtons: e.buttons,
        startY: e.clientY,
        startHeight,
        currentHeight: startHeight,
        moved: false,
      };
      setIsResizing(true);
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        /* */
      }
    },
    [],
  );

  const handleResizePointerUp = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch {
        /* */
      }
    },
    [],
  );

  const handleResizeDoubleClick = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      e.stopPropagation();
      e.preventDefault();
      resizeDragRef.current = null;
      setIsResizing(false);
      setPreferredHeight(DEFAULT_FILMSTRIP_THUMB_HEIGHT);
      saveFilmstripThumbHeight(DEFAULT_FILMSTRIP_THUMB_HEIGHT);
    },
    [],
  );

  const handleResizeKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLDivElement>) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const cur = effectiveThumbHeightRef.current;
      const maxH = maxAllowedHeightRef.current;
      let next: number | null = null;
      if (e.key === "ArrowUp") {
        next = Math.min(
          maxH,
          Math.max(MIN_FILMSTRIP_THUMB_HEIGHT, cur + KEYBOARD_RESIZE_STEP_PX),
        );
      } else if (e.key === "ArrowDown") {
        next = Math.min(
          maxH,
          Math.max(MIN_FILMSTRIP_THUMB_HEIGHT, cur - KEYBOARD_RESIZE_STEP_PX),
        );
      } else if (e.key === "Home") {
        next = MIN_FILMSTRIP_THUMB_HEIGHT;
      } else if (e.key === "End") {
        next = maxH;
      } else if (e.key === "0") {
        next = DEFAULT_FILMSTRIP_THUMB_HEIGHT;
      }
      if (next === null) return;
      e.preventDefault();
      e.stopPropagation();
      setPreferredHeight(next);
      saveFilmstripThumbHeight(next);
    },
    [],
  );

  useEffect(() => {
    let prevBodySelect: {
      userSelect: string;
      webkitUserSelect: string;
    } | null = null;

    const lockBodySelection = () => {
      clearBrowserSelection();
      if (prevBodySelect) return;
      const style = document.body.style as CSSStyleDeclaration & {
        webkitUserSelect?: string;
      };
      prevBodySelect = {
        userSelect: style.userSelect,
        webkitUserSelect: style.webkitUserSelect ?? "",
      };
      style.userSelect = "none";
      style.webkitUserSelect = "none";
    };

    const unlockBodySelection = () => {
      if (!prevBodySelect) return;
      const style = document.body.style as CSSStyleDeclaration & {
        webkitUserSelect?: string;
      };
      style.userSelect = prevBodySelect.userSelect;
      style.webkitUserSelect = prevBodySelect.webkitUserSelect;
      prevBodySelect = null;
    };

    const onWindowPointerMove = (e: PointerEvent) => {
      const st = pointerDragRef.current;
      if (!st || st.pointerId !== e.pointerId) return;
      if (st.initialButtons !== 0 && e.pointerType === "mouse" && e.buttons === 0) {
        pointerDragRef.current = null;
        suppressClickRef.current = false;
        unlockBodySelection();
        cancelPlaceDrag();
        return;
      }
      const dx = e.clientX - st.startX;
      const dy = e.clientY - st.startY;
      if (!st.active) {
        if (dx * dx + dy * dy < DRAG_THRESHOLD_PX * DRAG_THRESHOLD_PX) {
          return;
        }
        st.active = true;
        suppressClickRef.current = true;
        lockBodySelection();
        const p = photosByIdRef.current.get(st.photoId);
        const ids = idsForFilmstripDrag(st.photoId, selectedIdsRef.current);
        startPlaceDrag(
          ids,
          e.clientX,
          e.clientY,
          p?.thumbUrl ?? undefined,
          p?.format,
        );
      } else {
        updatePlaceDrag(e.clientX, e.clientY);
      }
    };

    const onWindowPointerUp = (e: PointerEvent) => {
      const st = pointerDragRef.current;
      if (!st || st.pointerId !== e.pointerId) return;
      unlockBodySelection();
      // Map capture handlers place first; if we never crossed threshold, clear any session.
      if (!st.active) {
        cancelPlaceDrag();
      }
      pointerDragRef.current = null;
      if (st.active) {
        window.setTimeout(() => {
          suppressClickRef.current = false;
        }, 0);
      }
    };

    const onWindowPointerCancel = (e: PointerEvent) => {
      const st = pointerDragRef.current;
      if (!st || st.pointerId !== e.pointerId) return;
      pointerDragRef.current = null;
      suppressClickRef.current = false;
      unlockBodySelection();
      cancelPlaceDrag();
    };

    const onWindowBlur = () => {
      if (!pointerDragRef.current) return;
      pointerDragRef.current = null;
      suppressClickRef.current = false;
      unlockBodySelection();
      cancelPlaceDrag();
    };

    window.addEventListener("pointermove", onWindowPointerMove);
    window.addEventListener("pointerup", onWindowPointerUp);
    window.addEventListener("pointercancel", onWindowPointerCancel);
    window.addEventListener("blur", onWindowBlur);
    return () => {
      unlockBodySelection();
      window.removeEventListener("pointermove", onWindowPointerMove);
      window.removeEventListener("pointerup", onWindowPointerUp);
      window.removeEventListener("pointercancel", onWindowPointerCancel);
      window.removeEventListener("blur", onWindowBlur);
    };
  }, []);

  // Convert vertical mouse-wheel scrolling to smooth horizontal scrolling inside the strip.
  const hasPhotos = photos.length > 0;
  useEffect(() => {
    if (!hasPhotos) return;
    const el = stripRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey) return;
      if (el.scrollWidth <= el.clientWidth) return;
      if (Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return;
      e.preventDefault();
      e.stopPropagation();
      el.scrollLeft += e.deltaY;
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [hasPhotos]);

  // Horizontal virtualization for large filmstrips (> 60 photos)
  const [scrollState, setScrollState] = useState({ left: 0, width: 1280 });
  const virtualize = photos.length > 60;
  const gapPx = isCompact ? 2 : 4;
  const itemOuterWidth = thumbWidth + 8;
  const itemStride = itemOuterWidth + gapPx;

  useEffect(() => {
    const el = stripRef.current;
    if (!el || !virtualize) return;
    let raf = 0;
    const sync = () => {
      const nextLeft = el.scrollLeft;
      const nextWidth = el.clientWidth || 1280;
      setScrollState((prev) =>
        Math.abs(prev.left - nextLeft) < 8 && prev.width === nextWidth
          ? prev
          : { left: nextLeft, width: nextWidth },
      );
    };
    sync();
    const onScroll = () => {
      if (raf) return;
      raf = window.requestAnimationFrame(() => {
        raf = 0;
        sync();
      });
    };
    el.addEventListener("scroll", onScroll, { passive: true });
    const ro =
      typeof ResizeObserver !== "undefined"
        ? new ResizeObserver(() => sync())
        : null;
    ro?.observe(el);
    return () => {
      if (raf) window.cancelAnimationFrame(raf);
      el.removeEventListener("scroll", onScroll);
      ro?.disconnect();
    };
  }, [virtualize, hasPhotos]);

  const startIdx = virtualize
    ? Math.max(0, Math.floor(Math.max(0, scrollState.left - 8) / itemStride) - 10)
    : 0;
  const endIdx = virtualize
    ? Math.min(
        photos.length,
        Math.ceil((scrollState.left + scrollState.width) / itemStride) + 10,
      )
    : photos.length;
  const visibleSlice = virtualize ? photos.slice(startIdx, endIdx) : photos;
  const leftSpacerWidth =
    virtualize && startIdx > 0 ? Math.max(0, startIdx * itemStride - gapPx) : 0;
  const rightSpacerWidth =
    virtualize && endIdx < photos.length
      ? Math.max(0, (photos.length - endIdx) * itemStride - gapPx)
      : 0;

  const photosListRef = useRef(photos);
  photosListRef.current = photos;
  const itemStrideRef = useRef(itemStride);
  itemStrideRef.current = itemStride;
  const itemOuterWidthRef = useRef(itemOuterWidth);
  itemOuterWidthRef.current = itemOuterWidth;

  // Auto-scroll target thumbnail into view on map pin/cluster click, arrow keys, or Undo/Redo.
  useEffect(() => {
    if (!revealPhotoRequest || !stripRef.current) return;
    const strip = stripRef.current;
    const safeId =
      typeof CSS !== "undefined" && typeof CSS.escape === "function"
        ? CSS.escape(revealPhotoRequest.id)
        : revealPhotoRequest.id.replace(/["\\]/g, "\\$&");
    const target = strip.querySelector<HTMLElement>(
      `[data-photo-id="${safeId}"]`,
    );
    const reduceMotion =
      typeof window !== "undefined" &&
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    if (target) {
      target.scrollIntoView({
        behavior: reduceMotion ? "auto" : "smooth",
        block: "nearest",
        inline: revealPhotoRequest.mode,
      });
      return;
    }
    const idx = photosListRef.current.findIndex(
      (p) => p.id === revealPhotoRequest.id,
    );
    if (idx < 0) return;
    const stride = itemStrideRef.current;
    const outerW = itemOuterWidthRef.current;
    const itemLeft = 8 + idx * stride;
    const curLeft = strip.scrollLeft;
    const viewW = strip.clientWidth;
    let nextLeft = curLeft;
    if (revealPhotoRequest.mode === "center") {
      nextLeft = Math.max(0, itemLeft - (viewW - outerW) / 2);
    } else if (itemLeft < curLeft) {
      nextLeft = itemLeft;
    } else if (itemLeft + outerW > curLeft + viewW) {
      nextLeft = itemLeft + outerW - viewW;
    }
    strip.scrollTo({
      left: nextLeft,
      behavior: reduceMotion ? "auto" : "smooth",
    });
  }, [revealPhotoRequest]);

  const handleThumbPointerDown = useCallback(
    (photoId: string, e: React.PointerEvent<HTMLButtonElement>) => {
      if (e.button !== 0) return;
      clearBrowserSelection();
      suppressClickRef.current = false;
      pointerDragRef.current = {
        photoId,
        startX: e.clientX,
        startY: e.clientY,
        active: false,
        pointerId: e.pointerId,
        initialButtons: e.buttons,
      };
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        /* */
      }
    },
    [],
  );

  const handleThumbMouseDown = useCallback(
    (e: React.MouseEvent<HTMLButtonElement>) => {
      if (e.button !== 0) return;
      clearBrowserSelection();
      // Prevent native WKWebView image/text selection (e.g. Shift+click or drag)
      // while still blurring any focused text input so keyboard shortcuts keep working.
      const active = document.activeElement;
      if (
        active instanceof HTMLElement &&
        active !== e.currentTarget &&
        (active.tagName === "INPUT" ||
          active.tagName === "TEXTAREA" ||
          active.isContentEditable)
      ) {
        active.blur();
      }
      e.preventDefault();
    },
    [],
  );

  const handleThumbPointerUp = useCallback(
    (e: React.PointerEvent<HTMLButtonElement>) => {
      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch {
        /* */
      }
    },
    [],
  );

  const handleThumbClick = useCallback(
    (photo: Photo, e: React.MouseEvent<HTMLButtonElement>) => {
      if (suppressClickRef.current) {
        suppressClickRef.current = false;
        e.preventDefault();
        e.stopPropagation();
        return;
      }
      const additive = e.metaKey || e.ctrlKey;
      const range = e.shiftKey;
      onSelectRef.current(photo.id, { additive, range });
      if (!additive && !range && photo.gps) {
        onFlyToRef.current(photo.id);
      }
    },
    [],
  );

  const handleThumbContextMenu = useCallback(
    (photo: Photo, e: React.MouseEvent<HTMLDivElement>) => {
      e.preventDefault();
      e.stopPropagation();
      if (!selectedIdsRef.current.has(photo.id)) {
        onSelectRef.current(photo.id, { additive: false });
      }
      setContextMenu({ x: e.clientX, y: e.clientY, photo });
    },
    [],
  );

  const handleClearOne = useCallback((photoId: string) => {
    onClearLocationsRef.current([photoId]);
  }, []);

  const handleFlyOne = useCallback((photoId: string) => {
    onFlyToRef.current(photoId);
  }, []);

  const contextMenuItems = useMemo((): ContextMenuItem[] => {
    if (!contextMenu) return [];
    const p = contextMenu.photo;
    const isPlaced = !!p.gps;
    const isPartOfMulti = selectedIds.has(p.id) && selectedIds.size > 1;
    const targetPhotos = isPartOfMulti
      ? photos.filter((item) => selectedIds.has(item.id))
      : [p];
    const targetIds = targetPhotos.map((item) => item.id);
    const placedTargetIds = targetPhotos
      .filter((item) => item.gps != null)
      .map((item) => item.id);
    const directionTargetIds = targetPhotos
      .filter((item) => item.gps != null && item.direction != null)
      .map((item) => item.id);
    const dirtyTargetIds = targetPhotos
      .filter((item) => item.dirty)
      .map((item) => item.id);

    const items: ContextMenuItem[] = [];

    if (onQuickView) {
      items.push({
        label: "크게 보기",
        shortcut: "Space",
        onClick: () => onQuickView(p.id),
      });
    }

    if (isPlaced) {
      items.push({
        label: "위치로 이동",
        dividerBefore: !!onQuickView,
        onClick: () => onFlyTo(p.id),
      });
      items.push({
        label: "좌표 복사",
        shortcut: "⌘⇧C",
        onClick: () => onCopyGps(p.id),
      });
      if (onClearDirection && directionTargetIds.length > 0) {
        items.push({
          label: "촬영 방향 지우기",
          onClick: () => onClearDirection(directionTargetIds),
        });
      }
      if (onRevertToDisk && dirtyTargetIds.length > 0) {
        items.push({
          label: "원래 위치로 되돌리기",
          onClick: () => onRevertToDisk(dirtyTargetIds),
        });
      }
      items.push({
        label: "위치 지우기",
        shortcut: "⌫",
        danger: true,
        onClick: () =>
          onClearLocations(placedTargetIds.length ? placedTargetIds : [p.id]),
      });
    } else if (onRevertToDisk && dirtyTargetIds.length > 0) {
      items.push({
        label: "원래 위치로 되돌리기",
        dividerBefore: !!onQuickView,
        onClick: () => onRevertToDisk(dirtyTargetIds),
      });
    }

    if (onRemoveFromSession) {
      items.push({
        label:
          targetIds.length > 1
            ? `목록에서 제외 (${targetIds.length}장)`
            : "목록에서 제외",
        dividerBefore: true,
        onClick: () => onRemoveFromSession(targetIds),
      });
    }

    if (onRevealInFinder) items.push({
      label: "Finder에서 보기",
      dividerBefore: !onRemoveFromSession && (isPlaced || dirtyTargetIds.length > 0),
      onClick: () => onRevealInFinder(p.path),
    });

    return items;
  }, [
    contextMenu,
    onClearDirection,
    onClearLocations,
    onCopyGps,
    onFlyTo,
    onQuickView,
    onRemoveFromSession,
    onRevealInFinder,
    onRevertToDisk,
    photos,
    selectedIds,
  ]);

  const hasAnySelection = selectedIds.size > 0;
  const primarySelectedId = useMemo(() => {
    let last: string | null = null;
    for (const id of selectedIds) last = id;
    return last;
  }, [selectedIds]);

  return (
    <div
      ref={dockRef}
      data-testid="pom-filmstrip-dock"
      className="pointer-events-auto relative z-20 w-full shrink-0 select-none border-t border-[var(--pom-seam)] bg-[var(--pom-well)]"
    >
      {/* Top horizontal resize splitter bar (Lightroom divider) */}
      <div
        data-testid="filmstrip-resize-handle"
        role="separator"
        aria-orientation="horizontal"
        aria-label="필름스트립 높이 조절"
        aria-valuemin={MIN_FILMSTRIP_THUMB_HEIGHT}
        aria-valuemax={maxAllowedHeight}
        aria-valuenow={effectiveThumbHeight}
        tabIndex={0}
        title="위아래로 드래그해 높이 조절 · 더블클릭 기본값"
        onPointerDown={handleResizePointerDown}
        onPointerUp={handleResizePointerUp}
        onDoubleClick={handleResizeDoubleClick}
        onKeyDown={handleResizeKeyDown}
        className={`group/resize flex h-[8px] w-full cursor-ns-resize touch-none select-none items-center justify-center border-b border-[var(--pom-seam)] transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-[var(--pom-accent)] ${
          isResizing ? "bg-[#343434]" : "bg-[#262626] hover:bg-[#303030]"
        }`}
      >
        <span
          aria-hidden
          className={`pointer-events-none h-[2px] rounded-full transition-all duration-150 ${
            isResizing
              ? "w-12 bg-[#b8b8b8]"
              : "w-9 bg-[#595959] group-hover/resize:w-12 group-hover/resize:bg-[#a8a8a8] group-focus-visible/resize:w-12 group-focus-visible/resize:bg-[var(--pom-accent)]"
          }`}
        />
      </div>

      {/* Authentic 28px Adobe Lightroom Classic Filmstrip Header Bar */}
      <div className="pom-lr-bar flex h-[28px] items-center justify-between gap-2 border-b border-[var(--pom-seam)] px-3">
        <div className="flex min-w-0 items-center gap-2 text-[11px] text-[var(--pom-muted)]">
          <span className="hidden whitespace-nowrap font-semibold text-[var(--pom-ink)] sm:inline">
            필름스트립
          </span>
          <span className="pom-lr-well shrink-0 rounded-[2px] px-1.5 py-0.5 text-[10.5px] font-medium leading-none tabular-nums text-[var(--pom-ink)]">
            {photos.length}
            {isFiltered ? ` / ${totalCount}` : ""}장
          </span>
          {selectedIds.size > 0 && (
            <button
              type="button"
              data-testid="pom-clear-selection"
              title="선택 해제 (⌘D)"
              onClick={() => onClearSelection?.()}
              className="group/clear inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-[2px] border border-[#181818] bg-[#4f4f4f] px-1.5 py-0.5 text-[10.5px] font-semibold leading-none tabular-nums text-[#f2f2f2] shadow-[inset_0_1px_0_rgba(255,255,255,0.16)] transition hover:bg-[#5e5e5e] hover:text-white active:bg-[#3a3a3a]"
            >
              <span>선택 {selectedIds.size}</span>
              <span
                aria-hidden
                className="inline-flex items-center text-[#d4d4d4] transition group-hover/clear:text-white"
              >
                <CloseIcon size={9} />
              </span>
            </button>
          )}
          {totalCount > 0 && onClearAll && (
            <button
              type="button"
              data-testid="pom-clear-all"
              onClick={onClearAll}
              title="불러온 사진 목록 비우기 (원본 파일은 삭제되지 않음)"
              className="pom-lr-btn hidden h-[20px] shrink-0 items-center rounded-[2px] px-1.5 text-[10px] leading-none sm:inline-flex"
            >
              비우기
            </button>
          )}

          {/* Lightroom single-photo metadata readout */}
          {activeSinglePhoto && (
            <div className="hidden min-w-0 items-center gap-1.5 overflow-hidden border-l border-[#1c1c1c] pl-2 text-[11px] shadow-[-1px_0_0_rgba(255,255,255,0.06)] md:inline-flex">
              <span
                className="max-w-[160px] truncate font-medium text-[var(--pom-ink-strong)] lg:max-w-[230px]"
                title={activeSinglePhoto.name}
              >
                {activeSinglePhoto.name}
              </span>
              {activeSinglePhoto.takenAt && (
                <span className="hidden shrink-0 tabular-nums text-[var(--pom-subtle)] xl:inline">
                  · {activeSinglePhoto.takenAt}
                </span>
              )}
              {activeSinglePhoto.gps ? (
                <span className="inline-flex shrink-0 items-center gap-1 text-[var(--pom-subtle)]">
                  <span aria-hidden>·</span>
                  <button
                    type="button"
                    data-testid="pom-filmstrip-gps"
                    onClick={() => onCopyGps(activeSinglePhoto.id)}
                    title="클릭해 GPS 좌표 복사 (⌘⇧C)"
                    className="rounded-[2px] px-1 py-0.5 font-mono text-[10.5px] leading-none tabular-nums text-[var(--pom-map-accent-bright)] transition hover:bg-[var(--pom-control)]"
                  >
                    {activeSinglePhoto.gps.lat.toFixed(5)},{" "}
                    {activeSinglePhoto.gps.lon.toFixed(5)}
                    {activeSinglePhoto.direction != null
                      ? ` · ${Math.round(activeSinglePhoto.direction)}°`
                      : ""}
                  </button>
                </span>
              ) : (
                <span className="shrink-0 text-[10.5px] text-[var(--pom-subtle)]">
                  · GPS 없음
                </span>
              )}
            </div>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {onSearchQueryChange && (
            <div className="pom-lr-well flex h-[21px] w-[clamp(100px,12vw,160px)] items-center gap-1 rounded-[2px] px-1.5 focus-within:border-[var(--pom-accent)] focus-within:ring-1 focus-within:ring-[var(--pom-accent)]">
              <input
                type="text"
                data-testid="pom-filmstrip-search"
                aria-label="파일명 필터"
                value={searchQuery}
                onChange={(e) => onSearchQueryChange(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Escape") {
                    e.preventDefault();
                    e.stopPropagation();
                    if (searchQuery) {
                      onSearchQueryChange("");
                    } else {
                      e.currentTarget.blur();
                    }
                  }
                }}
                placeholder="파일명 필터"
                className="min-w-0 flex-1 bg-transparent text-[11px] leading-none text-[var(--pom-ink)] outline-none placeholder:text-[var(--pom-subtle)]"
              />
              {searchQuery.length > 0 && (
                <button
                  type="button"
                  aria-label="파일명 필터 지우기"
                  onClick={() => onSearchQueryChange("")}
                  className="grid h-3.5 w-3.5 shrink-0 place-items-center rounded-[2px] text-[var(--pom-muted)] hover:bg-[var(--pom-control)] hover:text-white"
                >
                  <CloseIcon size={9} />
                </button>
              )}
            </div>
          )}
          {onSortChange && (
            <div className="pom-lr-well flex h-[21px] items-center rounded-[2px] p-[1px] text-[10.5px] text-[var(--pom-muted)]">
              <button
                type="button"
                aria-pressed={sort === "taken"}
                onClick={() => onSortChange("taken")}
                className={`h-full whitespace-nowrap rounded-[1px] px-2 leading-none transition ${
                  sort === "taken"
                    ? "bg-gradient-to-b from-[#555555] to-[#474747] font-semibold text-[var(--pom-ink-strong)] shadow-[inset_0_1px_0_rgba(255,255,255,0.12)]"
                    : "hover:text-[var(--pom-ink)]"
                }`}
              >
                촬영순
              </button>
              <button
                type="button"
                aria-pressed={sort === "name"}
                onClick={() => onSortChange("name")}
                className={`h-full whitespace-nowrap rounded-[1px] px-2 leading-none transition ${
                  sort === "name"
                    ? "bg-gradient-to-b from-[#555555] to-[#474747] font-semibold text-[var(--pom-ink-strong)] shadow-[inset_0_1px_0_rgba(255,255,255,0.12)]"
                    : "hover:text-[var(--pom-ink)]"
                }`}
              >
                이름순
              </button>
            </div>
          )}
          <div
            role="group"
            aria-label="필름스트립 필터"
            className="pom-lr-well flex h-[21px] items-center rounded-[2px] p-[1px] text-[10.5px] text-[var(--pom-muted)]"
          >
            {(
              [
                ["all", "전체", "모든 사진 보기", 0],
                [
                  "unplaced",
                  "미배치",
                  unplacedCount > 0
                    ? `위치 없는 사진 ${unplacedCount}장만 보기`
                    : "위치 없는 사진만 보기",
                  unplacedCount,
                ],
                [
                  "unsaved",
                  "미저장",
                  dirtyCount > 0
                    ? `저장하지 않은 변경 ${dirtyCount}장만 보기`
                    : "저장하지 않은 사진만 보기",
                  dirtyCount,
                ],
              ] as const
            ).map(([mode, label, tip, count]) => {
              const active = filterMode === mode;
              const isAmber = active && mode !== "all";
              return (
                <button
                  key={mode}
                  type="button"
                  data-testid={`pom-filter-${mode}`}
                  aria-pressed={active}
                  title={tip}
                  onClick={() => onFilterModeChange(mode)}
                  className={`inline-flex h-full items-center gap-1 whitespace-nowrap rounded-[1px] px-2 leading-none transition ${
                    isAmber
                      ? "bg-[#3f3422] font-semibold text-[var(--pom-map-accent-bright)] shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]"
                      : active
                        ? "bg-gradient-to-b from-[#555555] to-[#474747] font-semibold text-[var(--pom-ink-strong)] shadow-[inset_0_1px_0_rgba(255,255,255,0.12)]"
                        : "hover:text-[var(--pom-ink)]"
                  }`}
                >
                  <span>{label}</span>
                  {count > 0 && (
                    <span
                      className={`text-[10px] tabular-nums ${
                        isAmber
                          ? "text-[var(--pom-map-accent-bright)]"
                          : "text-[var(--pom-subtle)]"
                      }`}
                    >
                      {count}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Filmstrip darkroom recessed tray body */}
      {photos.length === 0 ? (
        <div
          style={{ height: effectiveThumbHeight + 8 }}
          className={`mx-2.5 my-1.5 flex flex-col items-center justify-center rounded-[2px] border border-dashed border-[#3c3c3c] bg-[var(--pom-bg)] text-[var(--pom-subtle)] ${
            isCompact ? "gap-0.5 text-[11px]" : "gap-1 text-xs"
          }`}
        >
          {isFiltered && totalCount > 0 ? (
            <>
              <span className="text-[var(--pom-muted)]">
                {searchQuery.trim()
                  ? "검색 조건에 맞는 사진이 없습니다"
                  : filterMode === "unplaced"
                  ? "미배치 사진이 없습니다"
                  : filterMode === "unsaved"
                    ? "저장하지 않은 사진이 없습니다"
                    : "일치하는 사진이 없습니다"}
              </span>
              <div className="flex items-center gap-2 text-[11px]">
                <span>전체 {totalCount}장은 필터를 끄면 다시 보입니다</span>
                <button
                  type="button"
                  onClick={() => {
                    onFilterModeChange("all");
                    onSearchQueryChange?.("");
                  }}
                  className="pom-lr-btn rounded-[2px] px-2 py-0.5 text-[10.5px] font-medium"
                >
                  필터 초기화
                </button>
              </div>
            </>
          ) : (
            "가져온 사진이 여기에 나타납니다"
          )}
        </div>
      ) : (
        <div
          ref={stripRef}
          data-testid="pom-filmstrip-list"
          data-has-selection={hasAnySelection ? "true" : "false"}
          onClick={(e) => {
            if (e.target === e.currentTarget && selectedIds.size > 0) {
              onClearSelection?.();
            }
          }}
          className={`pom-filmstrip pom-lr-film-tray flex items-center overflow-x-auto px-2 py-1.5 ${
            isCompact ? "gap-0.5" : "gap-1"
          }`}
        >
          {leftSpacerWidth > 0 && (
            <div
              aria-hidden
              style={{ width: leftSpacerWidth, height: 1, flexShrink: 0 }}
            />
          )}
          {visibleSlice.map((photo, localIdx) => {
            const selected = selectedIds.has(photo.id);
            return (
              <FilmstripItem
                key={photo.id}
                photo={photo}
                selected={selected}
                primarySelected={selected && photo.id === primarySelectedId}
                deferred={startIdx + localIdx >= 16}
                thumbWidth={thumbWidth}
                thumbHeight={effectiveThumbHeight}
                onPointerDown={handleThumbPointerDown}
                onMouseDown={handleThumbMouseDown}
                onPointerUp={handleThumbPointerUp}
                onClick={handleThumbClick}
                onContextMenu={handleThumbContextMenu}
                onClearOne={handleClearOne}
                onFlyOne={handleFlyOne}
              />
            );
          })}
          {rightSpacerWidth > 0 && (
            <div
              aria-hidden
              style={{ width: rightSpacerWidth, height: 1, flexShrink: 0 }}
            />
          )}
        </div>
      )}

      {contextMenu &&
        createPortal(
          <ContextMenu
            x={contextMenu.x}
            y={contextMenu.y}
            items={contextMenuItems}
            onClose={() => setContextMenu(null)}
          />,
          document.body,
        )}
    </div>
  );
});

type ItemProps = {
  photo: Photo;
  selected: boolean;
  primarySelected: boolean;
  deferred: boolean;
  thumbWidth: number;
  thumbHeight: number;
  onPointerDown: (
    photoId: string,
    e: React.PointerEvent<HTMLButtonElement>,
  ) => void;
  onMouseDown: (e: React.MouseEvent<HTMLButtonElement>) => void;
  onPointerUp: (e: React.PointerEvent<HTMLButtonElement>) => void;
  onClick: (photo: Photo, e: React.MouseEvent<HTMLButtonElement>) => void;
  onContextMenu: (photo: Photo, e: React.MouseEvent<HTMLDivElement>) => void;
  onClearOne: (photoId: string) => void;
  onFlyOne: (photoId: string) => void;
};

const FilmstripItem = memo(function FilmstripItem({
  photo,
  selected,
  primarySelected,
  deferred,
  thumbWidth,
  thumbHeight,
  onPointerDown,
  onMouseDown,
  onPointerUp,
  onClick,
  onContextMenu,
  onClearOne,
  onFlyOne,
}: ItemProps) {
  const placed = !!photo.gps;
  const status = placed
    ? photo.dirty ? "배치됨 · 미저장" : "배치됨"
    : photo.dirty ? "위치 삭제 예정 · 미저장" : "미배치";
  const compact = thumbHeight < COMPACT_THUMB_HEIGHT;
  const iconSize = compact ? 9 : 10;

  return (
    <div
      data-photo-id={photo.id}
      data-selected={selected ? "true" : "false"}
      className={`pom-film-item group shrink-0 p-[4px]${deferred ? " pom-film-item-deferred" : ""}`}
      style={
        deferred
          ? { containIntrinsicSize: `auto ${thumbWidth + 8}px auto ${thumbHeight + 8}px` }
          : undefined
      }
      onContextMenu={(e) => onContextMenu(photo, e)}
    >
      <div className="pom-film-cell relative transition-opacity duration-150">
        {/* Authentic Adobe Lightroom Classic neutral silver-gray slide mount cell */}
        <button
          type="button"
          data-testid="film-thumb"
          data-selected={selected ? "true" : "false"}
          data-primary-selected={primarySelected ? "true" : "false"}
          aria-pressed={selected}
          draggable={false}
          onDragStart={(e) => e.preventDefault()}
          onPointerDown={(e) => onPointerDown(photo.id, e)}
          onMouseDown={onMouseDown}
          onPointerUp={onPointerUp}
          onClick={(e) => onClick(photo, e)}
          style={{ width: thumbWidth, height: thumbHeight }}
          className={`pom-film-thumb box-border block overflow-hidden rounded-[2px] transition-[background-color,border-color,box-shadow] touch-none select-none ${
            compact ? "p-[3px]" : "p-[4px]"
          } ${
            primarySelected
              ? "border border-[#141414] bg-[var(--pom-slide-sel-primary)] shadow-[inset_0_1px_0_rgba(255,255,255,0.65),0_2px_6px_rgba(0,0,0,0.55)]"
              : selected
                ? "border border-[#141414] bg-[var(--pom-slide-sel-secondary)] shadow-[inset_0_1px_0_rgba(255,255,255,0.35),0_1px_4px_rgba(0,0,0,0.45)]"
                : "border border-[#161616] bg-[var(--pom-slide-bg)] shadow-[inset_0_1px_0_rgba(255,255,255,0.09)] hover:bg-[var(--pom-slide-hover)]"
          }`}
          title={`${photo.name} · ${status}`}
          aria-label={`${photo.name} · ${status}`}
        >
          <div className="h-full w-full overflow-hidden rounded-[1px] border border-[#161616] bg-[#161616]">
            <FilmstripThumb photo={photo} compact={compact} deferred={deferred} />
          </div>
        </button>

        {/* Top-right Lightroom corner selection checkmark badge */}
        {selected && (
          <span
            data-pom-badge="selected"
            aria-hidden
            className={`pointer-events-none absolute grid place-items-center rounded-[2px] border border-white/40 bg-[#1a1a1a]/90 text-[#f5f5f5] shadow-[0_1px_3px_rgba(0,0,0,0.65)] ${
              compact
                ? "right-[5px] top-[5px] h-[13px] w-[13px]"
                : "right-[6px] top-[6px] h-[16px] w-[16px]"
            }`}
          >
            <CheckIcon size={compact ? 8 : 10} />
          </span>
        )}

        {!placed && !photo.dirty && (
          <span
            data-pom-badge="unplaced"
            className={`pointer-events-none absolute rounded-[2px] border border-white/15 bg-[#161616]/85 font-medium tracking-tight text-[#d4d4d4] ${
              compact
                ? "left-[5px] top-[5px] px-1 py-[1px] text-[8.5px] leading-tight"
                : "left-[6px] top-[6px] px-1 py-[1px] text-[9.5px] leading-tight"
            }`}
          >
            미배치
          </span>
        )}
        {photo.dirty && (
          <span
            data-pom-badge="unsaved"
            className={`pointer-events-none absolute rounded-[2px] bg-[var(--pom-map-accent)] font-bold tracking-tight text-[var(--pom-map-accent-ink)] shadow-xs ${
              compact
                ? "left-[5px] top-[5px] px-1 py-[1px] text-[8.5px] leading-tight"
                : "left-[6px] top-[6px] px-1.5 py-[1px] text-[9.5px] leading-tight"
            }`}
            title={status}
          >
            {placed ? "미저장" : "위치 지움"}
          </span>
        )}
        {placed && !photo.dirty && (
          <span
            className={`pointer-events-none absolute grid place-items-center rounded-[2px] bg-[#161616]/82 text-[var(--pom-success)] ${
              compact
                ? "left-[5px] top-[5px] h-[14px] w-[14px]"
                : "left-[6px] top-[6px] h-[16px] w-[16px]"
            }`}
            title="배치됨 (저장 완료)"
            aria-hidden
          >
            <TinyPin size={compact ? 9 : 10} />
          </span>
        )}

        {placed && (
          <div
            className={`absolute flex transition-opacity duration-150 ${
              compact ? "bottom-[5px] right-[5px] gap-0.5" : "bottom-[6px] right-[6px] gap-1"
            } ${
              selected
                ? "pointer-events-auto opacity-100"
                : "pointer-events-none opacity-0 group-hover:pointer-events-auto group-hover:opacity-100 group-focus-within:pointer-events-auto group-focus-within:opacity-100"
            }`}
          >
            <button
              type="button"
              className={`grid place-items-center rounded-[2px] border border-white/18 bg-[#1a1a1a]/92 text-[var(--pom-danger-ink)] shadow-sm transition hover:border-[var(--pom-danger)] hover:bg-[var(--pom-danger)] hover:text-white ${
                compact ? "h-[18px] w-[18px]" : "h-[20px] w-[20px]"
              }`}
              title="위치 지우기 (Delete)"
              aria-label="위치 지우기"
              onClick={(e) => {
                e.stopPropagation();
                onClearOne(photo.id);
              }}
            >
              <ClearIcon size={iconSize} />
            </button>
            <button
              type="button"
              className={`grid place-items-center rounded-[2px] border border-white/18 bg-[#1a1a1a]/92 text-[var(--pom-map-accent-bright)] shadow-sm transition hover:border-[var(--pom-map-accent)] hover:bg-[var(--pom-map-accent)] hover:text-[var(--pom-map-accent-ink)] ${
                compact ? "h-[18px] w-[18px]" : "h-[20px] w-[20px]"
              }`}
              title="이 위치로 이동"
              aria-label="이 위치로 이동"
              onClick={(e) => {
                e.stopPropagation();
                onFlyOne(photo.id);
              }}
            >
              <TinyPin size={iconSize} />
            </button>
          </div>
        )}
      </div>
    </div>
  );
});

function FilmstripThumb({
  photo,
  compact,
  deferred,
}: {
  photo: Photo;
  compact: boolean;
  deferred: boolean;
}) {
  const [imgError, setImgError] = useState(false);
  const formatLabel = photo.format.toUpperCase();

  useEffect(() => {
    setImgError(false);
  }, [photo.thumbUrl]);

  if (!photo.thumbUrl || imgError) {
    return (
      <div className="flex h-full w-full flex-col items-center justify-center bg-[#222222] px-1 text-center select-none">
        <span
          className={`rounded-[2px] bg-[#363636] font-bold tracking-wider text-[var(--pom-muted)] ${
            compact ? "px-1 py-0 text-[8.5px]" : "px-1.5 py-0.5 text-[9.5px]"
          }`}
        >
          {formatLabel}
        </span>
        <span
          className={`max-w-full truncate text-[var(--pom-subtle)] ${
            compact ? "mt-0.5 text-[8.5px]" : "mt-1 text-[9.5px]"
          }`}
        >
          {photo.name}
        </span>
      </div>
    );
  }

  return (
    <img
      src={photo.thumbUrl}
      alt={photo.name}
      loading={deferred ? "lazy" : "eager"}
      decoding="async"
      className="pom-film-thumb-img pointer-events-none h-full w-full select-none object-cover transition duration-150 group-hover:brightness-[1.04]"
      draggable={false}
      onError={() => setImgError(true)}
    />
  );
}

function CheckIcon({ size = 11 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" aria-hidden>
      <path
        d="M3.2 8.4L6.5 11.6L12.8 4.8"
        stroke="currentColor"
        strokeWidth="2.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function TinyPin({ size = 10 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden>
      <path
        d="M12 22s6-5.8 6-11a6 6 0 1 0-12 0c0 5.2 6 11 6 11Z"
        fill="currentColor"
      />
    </svg>
  );
}

function ClearIcon({ size = 10 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden>
      <path
        d="M6 6l12 12M18 6L6 18"
        stroke="currentColor"
        strokeWidth="2.2"
        strokeLinecap="round"
      />
    </svg>
  );
}
