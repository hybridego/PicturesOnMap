import { useMemo, useRef, useState } from "react";
import type { FilmstripSort, Photo } from "../lib/types";
import {
  cancelPlaceDrag,
  idsForFilmstripDrag,
  POM_PHOTO_DRAG_MIME,
  startPlaceDrag,
  updatePlaceDrag,
} from "../lib/placeDrag";
import { ContextMenu, type ContextMenuItem } from "./ContextMenu";

type Props = {
  photos: Photo[];
  selectedIds: Set<string>;
  unplacedOnly: boolean;
  onToggleUnplaced: (v: boolean) => void;
  onSelect: (id: string, opts: { additive?: boolean; range?: boolean }) => void;
  onFlyTo: (id: string) => void;
  onClearLocations: (ids: string[]) => void;
  onCopyGps: (id: string) => void;
  onRevealInFinder: (path: string) => void;
  totalCount: number;
  sort?: FilmstripSort;
  onSortChange?: (sort: FilmstripSort) => void;
};

const DRAG_THRESHOLD_PX = 6;

export function Filmstrip({
  photos,
  selectedIds,
  unplacedOnly,
  onToggleUnplaced,
  onSelect,
  onFlyTo,
  onClearLocations,
  onCopyGps,
  onRevealInFinder,
  totalCount,
  sort = "taken",
  onSortChange,
}: Props) {
  const pointerDragRef = useRef<{
    photoId: string;
    startX: number;
    startY: number;
    active: boolean;
    pointerId: number;
  } | null>(null);
  const suppressClickRef = useRef(false);
  const [contextMenu, setContextMenu] = useState<{
    x: number;
    y: number;
    photo: Photo;
  } | null>(null);

  const contextMenuItems = useMemo((): ContextMenuItem[] => {
    if (!contextMenu) return [];
    const p = contextMenu.photo;
    const isPlaced = !!p.gps;
    const items: ContextMenuItem[] = [];

    if (isPlaced) {
      items.push({
        label: "위치로 이동",
        onClick: () => onFlyTo(p.id),
      });
      items.push({
        label: "좌표 복사",
        shortcut: "⌘⇧C",
        onClick: () => onCopyGps(p.id),
      });
      items.push({
        label: "위치 지우기",
        shortcut: "⌫",
        danger: true,
        onClick: () => {
          const isPartOfMulti = selectedIds.has(p.id) && selectedIds.size > 1;
          const targetIds = isPartOfMulti
            ? photos
                .filter((item) => selectedIds.has(item.id) && item.gps)
                .map((item) => item.id)
            : [p.id];
          onClearLocations(targetIds);
        },
      });
    }

    items.push({
      label: "Finder에서 보기",
      dividerBefore: isPlaced,
      onClick: () => onRevealInFinder(p.path),
    });

    return items;
  }, [
    contextMenu,
    onClearLocations,
    onCopyGps,
    onFlyTo,
    onRevealInFinder,
    photos,
    selectedIds,
  ]);

  return (
    <div className="pointer-events-none absolute inset-x-0 bottom-0 z-20 px-4 pb-4">
      <div className="pointer-events-auto pom-fade-up mx-auto max-w-[1400px] rounded-3xl border border-[var(--pom-line)] bg-white/92 p-3 shadow-[var(--pom-shadow)] backdrop-blur-md">
        <div className="mb-2 flex items-center justify-between gap-3 px-1">
          <div className="flex items-center gap-2 text-sm text-[var(--pom-muted)]">
            <span className="font-medium text-[var(--pom-ink)]">사진 필름스트립</span>
            <span>
              {photos.length}
              {unplacedOnly ? ` / ${totalCount}` : ""}장
            </span>
          </div>
          <div className="flex items-center gap-2">
            {onSortChange && (
              <div className="flex rounded-full border border-[var(--pom-line)] bg-[var(--pom-bg)] p-0.5 text-xs text-[var(--pom-muted)]">
                <button
                  type="button"
                  onClick={() => onSortChange("taken")}
                  className={`rounded-full px-2.5 py-1 transition ${
                    sort === "taken"
                      ? "bg-white font-medium text-[var(--pom-ink)] shadow-sm"
                      : "hover:text-[var(--pom-ink)]"
                  }`}
                >
                  촬영순
                </button>
                <button
                  type="button"
                  onClick={() => onSortChange("name")}
                  className={`rounded-full px-2.5 py-1 transition ${
                    sort === "name"
                      ? "bg-white font-medium text-[var(--pom-ink)] shadow-sm"
                      : "hover:text-[var(--pom-ink)]"
                  }`}
                >
                  이름순
                </button>
              </div>
            )}
            <label className="inline-flex cursor-pointer items-center gap-2 rounded-full border border-[var(--pom-line)] bg-[var(--pom-bg)] px-3 py-1.5 text-sm">
              <input
                type="checkbox"
                checked={unplacedOnly}
                onChange={(e) => onToggleUnplaced(e.target.checked)}
                className="accent-[var(--pom-accent)]"
              />
              미배치만 보기
            </label>
          </div>
        </div>

        {photos.length === 0 ? (
          <div className="flex h-[92px] flex-col items-center justify-center gap-1 rounded-2xl border border-dashed border-[var(--pom-line)] text-sm text-[var(--pom-muted)]">
            {unplacedOnly && totalCount > 0 ? (
              <>
                <span>미배치 사진이 없습니다</span>
                <span className="text-xs">
                  전체 {totalCount}장은 필터를 끄면 다시 보입니다
                </span>
              </>
            ) : (
              "가져온 사진이 여기에 나타납니다"
            )}
          </div>
        ) : (
          <div className="pom-filmstrip flex gap-2.5 overflow-x-auto pb-1">
            {photos.map((photo) => {
              const selected = selectedIds.has(photo.id);
              const placed = !!photo.gps;
              return (
                <div
                  key={photo.id}
                  data-photo-id={photo.id}
                  className="relative shrink-0"
                  onContextMenu={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    if (!selectedIds.has(photo.id)) {
                      onSelect(photo.id, { additive: false });
                    }
                    setContextMenu({ x: e.clientX, y: e.clientY, photo });
                  }}
                >
                  <button
                    type="button"
                    // Keep HTML5 DnD as secondary (desktop browsers); pointer is primary for Tauri.
                    draggable
                    onDragStart={(e) => {
                      const ids = idsForFilmstripDrag(photo.id, selectedIds);
                      const payload = JSON.stringify(ids);
                      e.dataTransfer.setData(POM_PHOTO_DRAG_MIME, payload);
                      e.dataTransfer.setData("text/plain", payload);
                      e.dataTransfer.effectAllowed = "copy";
                      // Avoid fighting pointer session if both fire.
                      cancelPlaceDrag();
                    }}
                    onPointerDown={(e) => {
                      if (e.button !== 0) return;
                      pointerDragRef.current = {
                        photoId: photo.id,
                        startX: e.clientX,
                        startY: e.clientY,
                        active: false,
                        pointerId: e.pointerId,
                      };
                      try {
                        (e.currentTarget as HTMLElement).setPointerCapture(
                          e.pointerId,
                        );
                      } catch {
                        /* */
                      }
                    }}
                    onPointerMove={(e) => {
                      const st = pointerDragRef.current;
                      if (!st || st.photoId !== photo.id) return;
                      if (st.pointerId !== e.pointerId) return;
                      const dx = e.clientX - st.startX;
                      const dy = e.clientY - st.startY;
                      if (!st.active) {
                        if (
                          dx * dx + dy * dy <
                          DRAG_THRESHOLD_PX * DRAG_THRESHOLD_PX
                        ) {
                          return;
                        }
                        st.active = true;
                        suppressClickRef.current = true;
                        const ids = idsForFilmstripDrag(photo.id, selectedIds);
                        startPlaceDrag(
                          ids,
                          e.clientX,
                          e.clientY,
                          photo.thumbUrl ?? undefined,
                          photo.format,
                        );
                      } else {
                        updatePlaceDrag(e.clientX, e.clientY);
                      }
                    }}
                    onPointerUp={(e) => {
                      const st = pointerDragRef.current;
                      if (st?.pointerId === e.pointerId) {
                        // Map handlers (capture) place on pointerup if over map.
                        // If we never crossed threshold, just clear tracking.
                        if (!st.active) {
                          cancelPlaceDrag();
                        }
                        pointerDragRef.current = null;
                      }
                      try {
                        (e.currentTarget as HTMLElement).releasePointerCapture(
                          e.pointerId,
                        );
                      } catch {
                        /* */
                      }
                    }}
                    onPointerCancel={() => {
                      pointerDragRef.current = null;
                      cancelPlaceDrag();
                    }}
                    onClick={(e) => {
                      if (suppressClickRef.current) {
                        suppressClickRef.current = false;
                        e.preventDefault();
                        e.stopPropagation();
                        return;
                      }
                      onSelect(photo.id, {
                        additive: e.metaKey || e.ctrlKey,
                        range: e.shiftKey,
                      });
                    }}
                    className={`block h-[88px] w-[120px] overflow-hidden rounded-xl border-2 transition touch-none select-none ${
                      selected
                        ? "border-[var(--pom-accent)] shadow-[0_0_0_3px_rgba(47,158,154,0.2)]"
                        : "border-transparent hover:border-[var(--pom-line)]"
                    }`}
                    title={
                      placed
                        ? `${photo.name} · 배치됨${photo.dirty ? " · 미저장" : ""}`
                        : `${photo.name} · 미배치`
                    }
                  >
                    <FilmstripThumb photo={photo} />
                  </button>

                  {/* Labels: no GPS → 미배치; placed+dirty → 미저장 (never the rejected unassigned wording). */}
                  {!placed && (
                    <span
                      data-pom-badge="unplaced"
                      className="absolute left-1.5 top-1.5 rounded-full bg-black/60 px-1.5 py-0.5 text-[11px] font-semibold tracking-tight text-white"
                    >
                      미배치
                    </span>
                  )}
                  {placed && photo.dirty && (
                    <span
                      data-pom-badge="unsaved"
                      className="absolute left-1.5 top-1.5 rounded-full bg-white/95 px-1.5 py-0.5 text-[11px] font-semibold tracking-tight text-[var(--pom-accent-strong)] ring-1 ring-[var(--pom-accent)]/35"
                      title="지도에 배치됨 · 파일에 아직 쓰지 않음"
                    >
                      미저장
                    </span>
                  )}

                  {placed && (
                    <div className="absolute bottom-1.5 right-1.5 flex gap-1">
                      <button
                        type="button"
                        className="grid h-6 w-6 place-items-center rounded-full bg-white/95 text-[var(--pom-danger)] shadow ring-1 ring-[var(--pom-line)]"
                        title="위치 지우기 (Delete)"
                        onClick={(e) => {
                          e.stopPropagation();
                          onClearLocations([photo.id]);
                        }}
                      >
                        <ClearIcon />
                      </button>
                      <button
                        type="button"
                        className="grid h-6 w-6 place-items-center rounded-full bg-[var(--pom-accent)] text-white shadow"
                        title="이 위치로 이동"
                        onClick={(e) => {
                          e.stopPropagation();
                          onFlyTo(photo.id);
                        }}
                      >
                        <TinyPin />
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {contextMenu && (
        <ContextMenu
          x={contextMenu.x}
          y={contextMenu.y}
          items={contextMenuItems}
          onClose={() => setContextMenu(null)}
        />
      )}
    </div>
  );
}

function FilmstripThumb({ photo }: { photo: Photo }) {
  const [imgError, setImgError] = useState(false);
  const formatLabel = photo.format.toUpperCase();

  if (!photo.thumbUrl || imgError) {
    return (
      <div className="flex h-full w-full flex-col items-center justify-center bg-[#e8eef2] px-1 text-center select-none">
        <span className="rounded bg-black/10 px-1.5 py-0.5 text-[10px] font-bold tracking-wider text-[var(--pom-muted)]">
          {formatLabel}
        </span>
        <span className="mt-1 max-w-[100px] truncate text-[10px] text-[var(--pom-muted)]">
          {photo.name}
        </span>
      </div>
    );
  }

  return (
    <img
      src={photo.thumbUrl}
      alt={photo.name}
      loading="lazy"
      decoding="async"
      className="pointer-events-none h-full w-full object-cover"
      draggable={false}
      onError={() => setImgError(true)}
    />
  );
}

function TinyPin() {
  return (
    <svg width="11" height="11" viewBox="0 0 24 24" fill="none" aria-hidden>
      <path
        d="M12 22s6-5.8 6-11a6 6 0 1 0-12 0c0 5.2 6 11 6 11Z"
        fill="currentColor"
      />
    </svg>
  );
}

function ClearIcon() {
  return (
    <svg width="11" height="11" viewBox="0 0 24 24" fill="none" aria-hidden>
      <path
        d="M6 6l12 12M18 6L6 18"
        stroke="currentColor"
        strokeWidth="2.2"
        strokeLinecap="round"
      />
    </svg>
  );
}
