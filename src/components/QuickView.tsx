import { useEffect, useState } from "react";
import { isTauri, photoSrc, previewPath } from "../lib/tauriApi";
import type { Photo } from "../lib/types";
import { ChevronLeftIcon, ChevronRightIcon, CloseIcon } from "./Icons";

type Props = {
  photo: Photo | null;
  open: boolean;
  onClose?: () => void;
  index?: number;
  total?: number;
  onPrev?: () => void;
  onNext?: () => void;
  onCopyGps?: (id: string) => void;
};

/** Lightroom Loupe-style preview (Space press-and-hold, or Escape/backdrop close when onClose is provided). */
export function QuickView({
  photo,
  open,
  onClose,
  index,
  total,
  onPrev,
  onNext,
  onCopyGps,
}: Props) {
  const [resolvedSrc, setResolvedSrc] = useState<string | null>(null);
  const [imgError, setImgError] = useState(false);

  useEffect(() => {
    if (!open || !photo) {
      setResolvedSrc(null);
      setImgError(false);
      return;
    }

    setResolvedSrc(null);
    setImgError(false);

    let active = true;
    if (isTauri()) {
      previewPath(photo.path)
        .then((resolved) => {
          if (active) {
            setImgError(false);
            setResolvedSrc(photoSrc(resolved));
          }
        })
        .catch(() => {
          if (active) {
            setImgError(false);
            setResolvedSrc(photoSrc(photo.path));
          }
        });
    } else {
      setResolvedSrc(photo.thumbUrl ?? photoSrc(photo.path));
    }

    return () => {
      active = false;
    };
  }, [open, photo?.path]);

  if (!open || !photo) return null;

  const isHeic = /^(heic|heif)$/i.test(photo.format);
  const waitForHeicPreview =
    isTauri() && isHeic && !resolvedSrc && !photo.thumbUrl;
  const displaySrc = waitForHeicPreview
    ? null
    : (resolvedSrc ?? photo.thumbUrl ?? photoSrc(photo.path));

  const canStep =
    !!onClose &&
    index !== undefined &&
    total !== undefined &&
    total > 1 &&
    (!!onPrev || !!onNext);

  return (
    <div
      className={`${onClose ? "pointer-events-auto" : "pointer-events-none"} fixed inset-0 z-50 grid place-items-center bg-black/78 p-4`}
      role="dialog"
      aria-label="퀵뷰"
      aria-modal={!!onClose}
      onClick={
        onClose
          ? (e) => {
              if (e.target === e.currentTarget) onClose();
            }
          : undefined
      }
    >
      <div className="pom-pop-in flex max-h-[86vh] max-w-[min(960px,92vw)] flex-col overflow-hidden rounded-[6px] border border-[var(--pom-line)] bg-[var(--pom-seam)] text-[var(--pom-ink)] shadow-[var(--pom-shadow-lg)]">
        {/* Compact Lightroom Loupe metadata header strip */}
        <div className="flex shrink-0 items-center justify-between gap-4 border-b border-[var(--pom-seam)] bg-[var(--pom-surface)] px-3.5 py-2">
          <div className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1">
            <span className="truncate text-[13px] font-semibold text-[var(--pom-ink-strong)]">
              {photo.name}
            </span>
            <span className="shrink-0 rounded-[3px] border border-[var(--pom-line)] bg-[var(--pom-bg)] px-1.5 py-0.5 font-mono text-[10px] font-semibold tracking-wider text-[var(--pom-muted)]">
              {photo.format.toUpperCase()}
            </span>
            {photo.takenAt && (
              <span className="shrink-0 text-[11px] tabular-nums text-[var(--pom-muted)]">
                {photo.takenAt}
              </span>
            )}
            {photo.gps && onClose && onCopyGps ? (
              <button
                type="button"
                onClick={() => onCopyGps(photo.id)}
                title="클릭해 GPS 좌표 복사"
                className="shrink-0 rounded-[3px] px-1 py-0.5 font-mono text-[11px] tabular-nums text-[var(--pom-map-accent-bright)] transition hover:bg-[var(--pom-control)]"
              >
                {photo.gps.lat.toFixed(5)}, {photo.gps.lon.toFixed(5)}
              </button>
            ) : (
              <span
                className={`shrink-0 font-mono text-[11px] tabular-nums ${
                  photo.gps
                    ? "text-[var(--pom-map-accent-bright)]"
                    : "text-[var(--pom-muted)]"
                }`}
              >
                {photo.gps
                  ? `${photo.gps.lat.toFixed(5)}, ${photo.gps.lon.toFixed(5)}`
                  : "GPS 없음"}
              </span>
            )}
            {photo.direction != null && (
              <span className="shrink-0 text-[11px] tabular-nums text-[var(--pom-muted)]">
                방향 {Math.round(photo.direction)}°
              </span>
            )}
          </div>

          <div className="flex shrink-0 items-center gap-2">
            {canStep && (
              <div className="flex items-center gap-1 rounded-[4px] border border-[var(--pom-line)] bg-[var(--pom-bg)] px-1 py-0.5">
                <button
                  type="button"
                  onClick={onPrev}
                  disabled={index <= 0}
                  aria-label="이전 사진"
                  title="이전 사진 (←)"
                  className="grid h-5 w-5 place-items-center rounded-[3px] text-[var(--pom-ink)] transition enabled:hover:bg-[var(--pom-control)] disabled:opacity-35"
                >
                  <ChevronLeftIcon size={12} />
                </button>
                <span className="px-1 text-[10.5px] font-medium tabular-nums text-[var(--pom-muted)]">
                  {index + 1} / {total}
                </span>
                <button
                  type="button"
                  onClick={onNext}
                  disabled={index >= total - 1}
                  aria-label="다음 사진"
                  title="다음 사진 (→)"
                  className="grid h-5 w-5 place-items-center rounded-[3px] text-[var(--pom-ink)] transition enabled:hover:bg-[var(--pom-control)] disabled:opacity-35"
                >
                  <ChevronRightIcon size={12} />
                </button>
              </div>
            )}
            <span className="hidden text-[10.5px] text-[var(--pom-subtle)] sm:inline">
              {onClose ? "Esc로 닫기" : "Space를 떼면 닫힙니다"}
            </span>
            {onClose && (
              <button
                type="button"
                autoFocus
                onClick={onClose}
                className="grid h-6 w-6 place-items-center rounded-[4px] text-[var(--pom-muted)] transition hover:bg-[var(--pom-control-hover)] hover:text-[var(--pom-ink-strong)]"
                title="닫기 (Esc)"
                aria-label="닫기"
              >
                <CloseIcon size={12} />
              </button>
            )}
          </div>
        </div>

        {/* Pure darkroom matte image stage */}
        <div className="grid min-h-[220px] max-h-[76vh] flex-1 place-items-center bg-[var(--pom-seam)] p-3">
          {waitForHeicPreview || !displaySrc ? (
            <div className="flex flex-col items-center justify-center p-12 text-center text-sm text-[var(--pom-muted)]">
              <span className="rounded-[3px] border border-[var(--pom-line)] bg-[var(--pom-surface)] px-2 py-0.5 font-mono text-[11px] font-semibold tracking-wider text-[var(--pom-accent-strong)]">
                {photo.format.toUpperCase()}
              </span>
              <span className="mt-2 animate-pulse text-xs">
                미리보기를 준비하는 중…
              </span>
            </div>
          ) : imgError ? (
            <div className="flex flex-col items-center justify-center p-12 text-center text-sm text-[var(--pom-muted)]">
              <span className="rounded-[3px] border border-[var(--pom-line)] bg-[var(--pom-surface)] px-2 py-0.5 font-mono text-[11px] font-semibold tracking-wider text-[var(--pom-muted)]">
                {photo.format.toUpperCase()}
              </span>
              <span className="mt-2 text-xs">
                미리보기를 불러올 수 없습니다
              </span>
            </div>
          ) : (
            <img
              src={displaySrc}
              alt={photo.name}
              className="max-h-[72vh] max-w-full rounded-[2px] object-contain"
              onError={() => {
                if (
                  resolvedSrc &&
                  photo.thumbUrl &&
                  displaySrc !== photo.thumbUrl
                ) {
                  setResolvedSrc(photo.thumbUrl);
                } else {
                  setImgError(true);
                }
              }}
            />
          )}
        </div>
      </div>
    </div>
  );
}
