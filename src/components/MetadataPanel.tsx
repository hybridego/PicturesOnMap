import { memo, useEffect, useMemo, useState } from "react";
import { parseCoordinateInput } from "../lib/coords";
import type { FilmstripFilter, GpsPoint, Photo } from "../lib/types";
import {
  CloseIcon,
  CopyIcon,
  JumpArrowIcon,
  TriangleDownIcon,
  TriangleLeftIcon,
  TriangleRightIcon,
} from "./Icons";

type Props = {
  open: boolean;
  onToggle: () => void;
  selectedPhotos: Photo[];
  totalCount: number;
  placedCount: number;
  unplacedCount: number;
  dirtyCount: number;
  filterMode: FilmstripFilter;
  onFilterModeChange: (mode: FilmstripFilter) => void;
  onApplyGps: (ids: string[], gps: GpsPoint) => void;
  onSetDirection: (id: string, degrees: number) => void;
  onClearDirection: (ids: string[]) => void;
  onClearLocations: (ids: string[]) => void;
  onRevertToDisk: (ids: string[]) => void;
  onFlyTo: (id: string) => void;
  onCopyGps: (id: string) => void;
  onQuickView: (id: string) => void;
};

const CARDINALS = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"] as const;

function compassCardinal(deg: number): string {
  const normalized = ((deg % 360) + 360) % 360;
  return CARDINALS[Math.round(normalized / 45) % 8];
}

function formatMetaGps(gps: GpsPoint): string {
  return `${gps.lat.toFixed(5)}, ${gps.lon.toFixed(5)}`;
}

/**
 * Adobe Lightroom Classic Map Module — Collapsible Right Metadata & Location Inspector Panel (264px).
 * Includes flush right-edge disclosure handle (▸/◂, F8), editable GPS & direction fields,
 * Lightroom jump-to-pin arrow, and clickable catalog summary counts.
 */
export const MetadataPanel = memo(function MetadataPanel({
  open,
  onToggle,
  selectedPhotos,
  totalCount,
  placedCount,
  unplacedCount,
  dirtyCount,
  filterMode,
  onFilterModeChange,
  onApplyGps,
  onSetDirection,
  onClearDirection,
  onClearLocations,
  onRevertToDisk,
  onFlyTo,
  onCopyGps,
  onQuickView,
}: Props) {
  const [metaOpen, setMetaOpen] = useState(true);
  const [catalogOpen, setCatalogOpen] = useState(true);
  const [tipsOpen, setTipsOpen] = useState(false);

  const single = selectedPhotos.length === 1 ? selectedPhotos[0] : null;
  const multi = selectedPhotos.length > 1;

  const formattedSingleGps = single?.gps ? formatMetaGps(single.gps) : "";
  const formattedSingleDir =
    single?.direction != null ? String(Math.round(single.direction)) : "";

  const [gpsDraft, setGpsDraft] = useState(formattedSingleGps);
  const [gpsError, setGpsError] = useState<string | null>(null);
  const [dirDraft, setDirDraft] = useState(formattedSingleDir);
  const [dirError, setDirError] = useState<string | null>(null);

  // Sync draft inputs whenever selection or underlying photo coordinates change
  useEffect(() => {
    setGpsDraft(formattedSingleGps);
    setGpsError(null);
  }, [single?.id, formattedSingleGps, selectedPhotos.length]);

  useEffect(() => {
    setDirDraft(formattedSingleDir);
    setDirError(null);
  }, [single?.id, formattedSingleDir]);

  const multiStats = useMemo(() => {
    if (!multi) return null;
    const placedIds = selectedPhotos.filter((p) => p.gps != null).map((p) => p.id);
    const dirtyIds = selectedPhotos.filter((p) => p.dirty).map((p) => p.id);
    return {
      placedIds,
      unplacedCount: selectedPhotos.length - placedIds.length,
      dirtyIds,
    };
  }, [multi, selectedPhotos]);

  const commitGps = () => {
    const trimmed = gpsDraft.trim();
    if (single) {
      if (!trimmed) {
        setGpsError(null);
        if (single.gps) {
          onClearLocations([single.id]);
        }
        return;
      }
      const parsed = parseCoordinateInput(trimmed);
      if (!parsed) {
        setGpsError("좌표 형식을 확인하세요 (예: 37.5665, 126.9780)");
        return;
      }
      setGpsError(null);
      onApplyGps([single.id], parsed);
      setGpsDraft(formatMetaGps(parsed));
      return;
    }
    if (multi) {
      if (!trimmed) {
        setGpsError(null);
        return;
      }
      const parsed = parseCoordinateInput(trimmed);
      if (!parsed) {
        setGpsError("좌표 형식을 확인하세요");
        return;
      }
      setGpsError(null);
      onApplyGps(
        selectedPhotos.map((p) => p.id),
        parsed,
      );
      setGpsDraft("");
    }
  };

  const commitDirection = () => {
    if (!single || !single.gps) return;
    const trimmed = dirDraft.trim().replace(/°$/, "");
    if (!trimmed) {
      setDirError(null);
      if (single.direction != null) {
        onClearDirection([single.id]);
      }
      return;
    }
    const n = Number(trimmed);
    if (!Number.isFinite(n)) {
      setDirError("0~359 숫자를 입력하세요");
      return;
    }
    setDirError(null);
    const norm = ((Math.round(n) % 360) + 360) % 360;
    onSetDirection(single.id, norm);
    setDirDraft(String(norm));
  };

  return (
    <>
      {/* Flush Lightroom Classic Right-Edge Collapse/Expand Disclosure Handle */}
      <button
        type="button"
        data-testid="pom-right-edge-tab"
        onClick={onToggle}
        aria-expanded={open}
        aria-label={open ? "메타데이터 패널 접기" : "메타데이터 패널 펼치기"}
        title={open ? "메타데이터 패널 접기 (F8)" : "메타데이터 패널 펼치기 (F8)"}
        className={`pom-lr-edge-tab pointer-events-auto absolute top-1/2 z-30 grid h-[56px] w-[13px] -translate-y-1/2 place-items-center rounded-l-[3px] border-r-0 ${
          open ? "right-[264px]" : "right-0"
        }`}
      >
        {open ? <TriangleRightIcon size={7} /> : <TriangleLeftIcon size={7} />}
      </button>

      {open && (
        <aside
          data-testid="pom-metadata-panel"
          aria-label="메타데이터 패널"
          className="pointer-events-auto absolute inset-y-0 right-0 z-30 flex w-[264px] flex-col overflow-hidden border-l border-[var(--pom-seam)] bg-[var(--pom-surface)] text-[var(--pom-ink)] shadow-[-4px_0_18px_rgba(0,0,0,0.4)]"
        >
          {/* Lightroom Side Panel Header Strip */}
          <div className="pom-lr-bar flex h-[30px] shrink-0 items-center justify-between gap-2 border-b border-[var(--pom-seam)] px-3">
            <div className="flex min-w-0 items-center gap-1.5">
              <h2 className="truncate text-[12px] font-semibold tracking-tight text-[var(--pom-ink-strong)]">
                메타데이터
              </h2>
              {selectedPhotos.length > 0 && (
                <span className="rounded-[2px] border border-[#161616] bg-[#222222] px-1.5 py-[1px] text-[10px] font-medium leading-tight tabular-nums text-[var(--pom-muted)]">
                  {selectedPhotos.length}장
                </span>
              )}
            </div>
            <div className="flex shrink-0 items-center gap-1">
              <kbd className="rounded-[2px] border border-[#1a1a1a] bg-[#242424] px-1 py-[1px] font-mono text-[9.5px] leading-none text-[var(--pom-subtle)]">
                F8
              </kbd>
              <button
                type="button"
                onClick={onToggle}
                aria-label="메타데이터 패널 닫기"
                title="메타데이터 패널 접기 (F8)"
                className="grid h-5 w-5 place-items-center rounded-[2px] text-[var(--pom-muted)] transition hover:bg-[var(--pom-control-hover)] hover:text-[var(--pom-ink-strong)]"
              >
                <CloseIcon size={10} />
              </button>
            </div>
          </div>

          {/* Scrollable Accordion Stack */}
          <div className="pom-scroll min-h-0 flex-1 overflow-y-auto">
            {/* Section 1: Location & EXIF Inspector */}
            <section>
              <button
                type="button"
                aria-expanded={metaOpen}
                onClick={() => setMetaOpen((v) => !v)}
                className="pom-lr-accordion flex h-[26px] w-full items-center gap-1.5 px-2.5 text-left text-[11.5px] font-semibold text-[var(--pom-ink-strong)]"
              >
                <span className="text-[var(--pom-muted)]">
                  {metaOpen ? (
                    <TriangleDownIcon size={8} />
                  ) : (
                    <TriangleRightIcon size={8} />
                  )}
                </span>
                <span>위치 및 EXIF</span>
              </button>

              {metaOpen && (
                <div className="px-2.5 py-2.5">
                  {selectedPhotos.length === 0 ? (
                    <div className="rounded-[3px] border border-[#1a1a1a] bg-[var(--pom-well)] px-3 py-3.5 text-center">
                      <p className="text-[11.5px] font-medium text-[var(--pom-ink)]">
                        선택된 사진 없음
                      </p>
                      <p className="mt-1 text-[10.5px] leading-relaxed text-[var(--pom-subtle)]">
                        필름스트립이나 핀을 클릭하면 GPS 좌표와 촬영 방향을 직접
                        편집할 수 있습니다.
                      </p>
                    </div>
                  ) : single ? (
                    <div className="space-y-2 text-[11px]">
                      {/* Filename */}
                      <div className="grid grid-cols-[48px_1fr] items-center gap-1.5">
                        <span className="whitespace-nowrap text-right text-[10.5px] text-[var(--pom-muted)]">
                          파일명
                        </span>
                        <div
                          className="pom-lr-well truncate rounded-[2px] px-2 py-1 text-[11px] font-medium text-[var(--pom-ink-strong)]"
                          title={single.name}
                        >
                          {single.name}
                        </div>
                      </div>

                      {/* Format & Save Status */}
                      <div className="grid grid-cols-[48px_1fr] items-center gap-1.5">
                        <span className="whitespace-nowrap text-right text-[10.5px] text-[var(--pom-muted)]">
                          상태
                        </span>
                        <div className="flex items-center gap-1.5">
                          <span className="rounded-[2px] border border-[#181818] bg-[#222222] px-1.5 py-0.5 font-mono text-[10px] font-semibold leading-none text-[var(--pom-muted)]">
                            {single.format.toUpperCase()}
                          </span>
                          {single.dirty ? (
                            <span className="rounded-[2px] bg-[var(--pom-map-accent)] px-1.5 py-0.5 text-[10px] font-bold leading-none text-[var(--pom-map-accent-ink)]">
                              {single.gps ? "미저장" : "삭제 대기"}
                            </span>
                          ) : single.gps ? (
                            <span className="inline-flex items-center gap-1 text-[10.5px] text-[var(--pom-ink)]">
                              <span
                                className="h-1.5 w-1.5 rounded-full bg-[var(--pom-success)]"
                                aria-hidden
                              />
                              저장됨
                            </span>
                          ) : (
                            <span className="text-[10.5px] text-[var(--pom-subtle)]">
                              미배치
                            </span>
                          )}
                        </div>
                      </div>

                      {/* Capture Timestamp */}
                      <div className="grid grid-cols-[48px_1fr] items-center gap-1.5">
                        <span className="whitespace-nowrap text-right text-[10.5px] text-[var(--pom-muted)]">
                          촬영 시각
                        </span>
                        <div className="pom-lr-well truncate rounded-[2px] px-2 py-1 font-mono text-[10.5px] tabular-nums text-[var(--pom-ink)]">
                          {single.takenAt ?? "정보 없음"}
                        </div>
                      </div>

                      {/* Editable GPS Coordinates + Lightroom Jump-to-Pin Arrow & Copy */}
                      <div className="grid grid-cols-[48px_1fr] items-start gap-1.5">
                        <label
                          htmlFor="pom-meta-gps-input"
                          className="whitespace-nowrap pt-1 text-right text-[10.5px] text-[var(--pom-muted)]"
                        >
                          GPS
                        </label>
                        <div className="min-w-0">
                          <div className="flex items-center gap-0.5">
                            <input
                              id="pom-meta-gps-input"
                              data-testid="pom-meta-gps"
                              type="text"
                              value={gpsDraft}
                              onChange={(e) => {
                                setGpsDraft(e.target.value);
                                if (gpsError) setGpsError(null);
                              }}
                              onKeyDown={(e) => {
                                if (e.key === "Enter") {
                                  e.preventDefault();
                                  commitGps();
                                } else if (e.key === "Escape") {
                                  e.preventDefault();
                                  e.stopPropagation();
                                  setGpsDraft(formattedSingleGps);
                                  setGpsError(null);
                                  e.currentTarget.blur();
                                }
                              }}
                              onBlur={() => {
                                if (gpsDraft.trim() !== formattedSingleGps) {
                                  commitGps();
                                }
                              }}
                              placeholder="위도, 경도 입력"
                              className="pom-lr-well h-[24px] min-w-0 flex-1 rounded-[2px] px-1.5 font-mono text-[10px] tracking-[-0.015em] tabular-nums text-[var(--pom-ink-strong)] outline-none placeholder:font-sans placeholder:tracking-normal placeholder:text-[var(--pom-subtle)] focus:border-[var(--pom-accent)] focus:ring-1 focus:ring-[var(--pom-ring)]"
                            />
                            <button
                              type="button"
                              data-testid="pom-meta-jump"
                              disabled={!single.gps}
                              onClick={() => onFlyTo(single.id)}
                              aria-label="지도에서 이 위치로 이동"
                              title="지도에서 이 위치로 이동"
                              className="pom-lr-btn grid h-[24px] w-[21px] shrink-0 place-items-center rounded-[2px] text-[var(--pom-map-accent-bright)]"
                            >
                              <JumpArrowIcon size={11} />
                            </button>
                            <button
                              type="button"
                              data-testid="pom-meta-copy"
                              disabled={!single.gps}
                              onClick={() => onCopyGps(single.id)}
                              aria-label="좌표 복사"
                              title="좌표 복사 (⌘⇧C)"
                              className="pom-lr-btn grid h-[24px] w-[21px] shrink-0 place-items-center rounded-[2px]"
                            >
                              <CopyIcon size={10} />
                            </button>
                          </div>
                          {gpsError && (
                            <p className="mt-1 text-[10px] text-[var(--pom-danger-ink)]">
                              {gpsError}
                            </p>
                          )}
                        </div>
                      </div>

                      {/* Editable Direction / Heading */}
                      <div className="grid grid-cols-[48px_1fr] items-start gap-1.5">
                        <label
                          htmlFor="pom-meta-dir-input"
                          className="whitespace-nowrap pt-1 text-right text-[10.5px] text-[var(--pom-muted)]"
                        >
                          방향
                        </label>
                        <div className="min-w-0">
                          <div className="flex items-center gap-0.5">
                            <div className="pom-lr-well flex h-[24px] min-w-0 flex-1 items-center rounded-[2px] px-1.5 focus-within:border-[var(--pom-accent)] focus-within:ring-1 focus-within:ring-[var(--pom-ring)]">
                              <input
                                id="pom-meta-dir-input"
                                data-testid="pom-meta-direction"
                                type="text"
                                inputMode="numeric"
                                disabled={!single.gps}
                                value={dirDraft}
                                onChange={(e) => {
                                  setDirDraft(e.target.value);
                                  if (dirError) setDirError(null);
                                }}
                                onKeyDown={(e) => {
                                  if (e.key === "Enter") {
                                    e.preventDefault();
                                    commitDirection();
                                  } else if (e.key === "Escape") {
                                    e.preventDefault();
                                    e.stopPropagation();
                                    setDirDraft(formattedSingleDir);
                                    setDirError(null);
                                    e.currentTarget.blur();
                                  }
                                }}
                                onBlur={() => {
                                  if (dirDraft.trim() !== formattedSingleDir) {
                                    commitDirection();
                                  }
                                }}
                                placeholder={single.gps ? "0–359°" : "위치 먼저 지정"}
                                className="min-w-0 flex-1 bg-transparent font-mono text-[10.5px] tabular-nums text-[var(--pom-ink-strong)] outline-none placeholder:font-sans placeholder:text-[var(--pom-subtle)] disabled:cursor-not-allowed disabled:opacity-50"
                              />
                              {single.direction != null && (
                                <span className="shrink-0 pl-1 font-mono text-[10px] font-semibold text-[var(--pom-map-accent-bright)]">
                                  ° {compassCardinal(single.direction)}
                                </span>
                              )}
                            </div>
                            <button
                              type="button"
                              disabled={!single.gps || single.direction == null}
                              onClick={() => onClearDirection([single.id])}
                              aria-label="촬영 방향 지우기"
                              title="촬영 방향 지우기"
                              className="pom-lr-btn grid h-[24px] w-[21px] shrink-0 place-items-center rounded-[2px]"
                            >
                              <CloseIcon size={9} />
                            </button>
                          </div>
                          {dirError && (
                            <p className="mt-1 text-[10px] text-[var(--pom-danger-ink)]">
                              {dirError}
                            </p>
                          )}
                        </div>
                      </div>

                      {/* Single-photo quick action bar */}
                      <div className="flex items-center gap-1.5 border-t border-[#363636] pt-2.5">
                        <button
                          type="button"
                          onClick={() => onQuickView(single.id)}
                          className="pom-lr-btn h-[24px] flex-1 rounded-[2px] px-2 text-[10.5px] font-medium"
                        >
                          크게 보기
                        </button>
                        <button
                          type="button"
                          disabled={!single.dirty}
                          onClick={() => onRevertToDisk([single.id])}
                          className="pom-lr-btn h-[24px] flex-1 rounded-[2px] px-2 text-[10.5px] font-medium"
                        >
                          되돌리기
                        </button>
                        <button
                          type="button"
                          disabled={!single.gps}
                          onClick={() => onClearLocations([single.id])}
                          className="pom-lr-btn h-[24px] flex-1 rounded-[2px] px-2 text-[10.5px] font-medium text-[var(--pom-danger-ink)]"
                        >
                          위치 지움
                        </button>
                      </div>
                    </div>
                  ) : (
                    /* Multi-selection Inspector */
                    <div className="space-y-2.5 text-[11px]">
                      <div className="rounded-[2px] border border-[#1a1a1a] bg-[var(--pom-well)] px-2.5 py-2">
                        <div className="font-semibold text-[var(--pom-ink-strong)] tabular-nums">
                          {selectedPhotos.length}장 선택됨
                        </div>
                        <div className="mt-0.5 text-[10.5px] tabular-nums text-[var(--pom-muted)]">
                          배치 {multiStats?.placedIds.length ?? 0} · 미배치{" "}
                          {multiStats?.unplacedCount ?? 0}
                          {(multiStats?.dirtyIds.length ?? 0) > 0 &&
                            ` · 미저장 ${multiStats?.dirtyIds.length}`}
                        </div>
                      </div>

                      <div className="grid grid-cols-[54px_1fr] items-start gap-2">
                        <label
                          htmlFor="pom-meta-batch-gps"
                          className="pt-1 text-right text-[var(--pom-muted)]"
                        >
                          일괄 GPS
                        </label>
                        <div className="min-w-0">
                          <input
                            id="pom-meta-batch-gps"
                            data-testid="pom-meta-gps"
                            type="text"
                            value={gpsDraft}
                            onChange={(e) => {
                              setGpsDraft(e.target.value);
                              if (gpsError) setGpsError(null);
                            }}
                            onKeyDown={(e) => {
                              if (e.key === "Enter") {
                                e.preventDefault();
                                commitGps();
                              } else if (e.key === "Escape") {
                                e.preventDefault();
                                e.stopPropagation();
                                setGpsDraft("");
                                setGpsError(null);
                                e.currentTarget.blur();
                              }
                            }}
                            placeholder="위도, 경도 입력 후 Enter"
                            className="pom-lr-well h-[24px] w-full rounded-[2px] px-1.5 font-mono text-[10.5px] tabular-nums text-[var(--pom-ink-strong)] outline-none placeholder:font-sans placeholder:text-[var(--pom-subtle)] focus:border-[var(--pom-accent)] focus:ring-1 focus:ring-[var(--pom-ring)]"
                          />
                          {gpsError && (
                            <p className="mt-1 text-[10px] text-[var(--pom-danger-ink)]">
                              {gpsError}
                            </p>
                          )}
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5 border-t border-[#363636] pt-2">
                        <button
                          type="button"
                          disabled={(multiStats?.dirtyIds.length ?? 0) === 0}
                          onClick={() =>
                            multiStats && onRevertToDisk(multiStats.dirtyIds)
                          }
                          className="pom-lr-btn h-[24px] flex-1 rounded-[2px] px-2 text-[10.5px] font-medium"
                        >
                          되돌리기 ({multiStats?.dirtyIds.length ?? 0})
                        </button>
                        <button
                          type="button"
                          disabled={(multiStats?.placedIds.length ?? 0) === 0}
                          onClick={() =>
                            multiStats && onClearLocations(multiStats.placedIds)
                          }
                          className="pom-lr-btn h-[24px] flex-1 rounded-[2px] px-2 text-[10.5px] font-medium text-[var(--pom-danger-ink)]"
                        >
                          위치 지움 ({multiStats?.placedIds.length ?? 0})
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </section>

            {/* Section 2: Lightroom Catalog Summary */}
            <section>
              <button
                type="button"
                aria-expanded={catalogOpen}
                onClick={() => setCatalogOpen((v) => !v)}
                className="pom-lr-accordion flex h-[26px] w-full items-center gap-1.5 px-2.5 text-left text-[11.5px] font-semibold text-[var(--pom-ink-strong)]"
              >
                <span className="text-[var(--pom-muted)]">
                  {catalogOpen ? (
                    <TriangleDownIcon size={8} />
                  ) : (
                    <TriangleRightIcon size={8} />
                  )}
                </span>
                <span>카탈로그</span>
              </button>

              {catalogOpen && (
                <div className="py-1 text-[11.5px]">
                  <button
                    type="button"
                    onClick={() => onFilterModeChange("all")}
                    className={`flex w-full items-center justify-between px-3 py-1 text-left transition ${
                      filterMode === "all"
                        ? "bg-[#3c3c3c] font-semibold text-[var(--pom-ink-strong)]"
                        : "text-[var(--pom-ink)] hover:bg-[#343434]"
                    }`}
                  >
                    <span>전체 사진</span>
                    <span className="tabular-nums text-[var(--pom-muted)]">
                      {totalCount}
                    </span>
                  </button>
                  <div className="flex items-center justify-between px-3 py-1 text-[var(--pom-muted)]">
                    <span>위치 지정됨</span>
                    <span className="tabular-nums">{placedCount}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => onFilterModeChange("unplaced")}
                    className={`flex w-full items-center justify-between px-3 py-1 text-left transition ${
                      filterMode === "unplaced"
                        ? "bg-[#3c3c3c] font-semibold text-[var(--pom-ink-strong)]"
                        : "text-[var(--pom-ink)] hover:bg-[#343434]"
                    }`}
                  >
                    <span>미배치 사진</span>
                    <span className="tabular-nums text-[var(--pom-muted)]">
                      {unplacedCount}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onFilterModeChange("unsaved")}
                    className={`flex w-full items-center justify-between px-3 py-1 text-left transition ${
                      filterMode === "unsaved"
                        ? "bg-[#3c3c3c] font-semibold text-[var(--pom-ink-strong)]"
                        : "text-[var(--pom-ink)] hover:bg-[#343434]"
                    }`}
                  >
                    <span>저장 대기</span>
                    <span
                      className={`tabular-nums ${
                        dirtyCount > 0
                          ? "font-semibold text-[var(--pom-map-accent-bright)]"
                          : "text-[var(--pom-muted)]"
                      }`}
                    >
                      {dirtyCount}
                    </span>
                  </button>
                </div>
              )}
            </section>

            {/* Section 3: Collapsible Quick Guide (default collapsed) */}
            <section>
              <button
                type="button"
                aria-expanded={tipsOpen}
                onClick={() => setTipsOpen((v) => !v)}
                className="pom-lr-accordion flex h-[26px] w-full items-center gap-1.5 px-2.5 text-left text-[11.5px] font-semibold text-[var(--pom-ink-strong)]"
              >
                <span className="text-[var(--pom-muted)]">
                  {tipsOpen ? (
                    <TriangleDownIcon size={8} />
                  ) : (
                    <TriangleRightIcon size={8} />
                  )}
                </span>
                <span>지도 조작 팁</span>
              </button>

              {tipsOpen && (
                <ul className="space-y-1.5 px-3 py-2.5 text-[10.5px] leading-relaxed text-[var(--pom-muted)]">
                  <li>• 필름스트립에서 지도로 드래그해 위치 지정</li>
                  <li>• ⌥(Alt) + 핀 드래그로 촬영 방향 화각 설정</li>
                  <li>• 위 GPS 칸에 십진수·DMS·지도 URL 직접 입력</li>
                </ul>
              )}
            </section>
          </div>
        </aside>
      )}
    </>
  );
});
