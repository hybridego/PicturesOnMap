import { useEffect, useState } from "react";
import { isTauri, photoSrc, previewPath } from "../lib/tauriApi";
import type { Photo } from "../lib/types";

type Props = {
  photo: Photo | null;
  open: boolean;
  onClose?: () => void;
};

/** Lightroom Loupe-style preview (Space press-and-hold, or Escape/backdrop close when onClose is provided). */
export function QuickView({ photo, open, onClose }: Props) {
  const [resolvedSrc, setResolvedSrc] = useState<string | null>(null);
  const [imgError, setImgError] = useState(false);

  useEffect(() => {
    if (!open || !onClose) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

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

  return (
    <div
      className={`${onClose ? "pointer-events-auto" : "pointer-events-none"} fixed inset-0 z-50 grid place-items-center bg-black/78 p-4`}
      role="dialog"
      aria-label="퀵뷰"
      onClick={
        onClose
          ? (e) => {
              if (e.target === e.currentTarget) onClose();
            }
          : undefined
      }
    >
      <div className="pom-pop-in flex max-h-[86vh] max-w-[min(960px,92vw)] flex-col overflow-hidden rounded-[6px] border border-[#3a3a3f] bg-[#111113] text-[#e4e4e7] shadow-[0_24px_64px_rgba(0,0,0,0.75)]">
        {/* Compact Lightroom Loupe metadata header strip */}
        <div className="flex shrink-0 items-center justify-between gap-4 border-b border-[#111113] bg-[#252527] px-3.5 py-2">
          <div className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1">
            <span className="truncate text-[13px] font-semibold text-[#f4f4f6]">
              {photo.name}
            </span>
            <span className="shrink-0 rounded-[3px] border border-[#3a3a3f] bg-[#161618] px-1.5 py-0.5 font-mono text-[10px] font-semibold tracking-wider text-[#9c9ca4]">
              {photo.format.toUpperCase()}
            </span>
            {photo.takenAt && (
              <span className="shrink-0 text-[11px] tabular-nums text-[#9c9ca4]">
                {photo.takenAt}
              </span>
            )}
            <span
              className={`shrink-0 font-mono text-[11px] tabular-nums ${
                photo.gps ? "text-[#f5ad38]" : "text-[#6e6e76]"
              }`}
            >
              {photo.gps
                ? `${photo.gps.lat.toFixed(5)}, ${photo.gps.lon.toFixed(5)}`
                : "GPS 없음"}
            </span>
            {photo.direction != null && (
              <span className="shrink-0 text-[11px] tabular-nums text-[#9c9ca4]">
                방향 {Math.round(photo.direction)}°
              </span>
            )}
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <span className="hidden text-[10.5px] text-[#6e6e76] sm:inline">
              스페이스를 떼면 닫힙니다
            </span>
            {onClose && (
              <button
                type="button"
                onClick={onClose}
                className="grid h-6 w-6 place-items-center rounded-[4px] text-xs text-[#9c9ca4] transition hover:bg-[#3f3f45] hover:text-[#f4f4f6]"
                title="닫기 (Esc)"
                aria-label="닫기"
              >
                ✕
              </button>
            )}
          </div>
        </div>

        {/* Pure darkroom matte image stage */}
        <div className="grid min-h-[220px] max-h-[76vh] flex-1 place-items-center bg-[#111113] p-3">
          {waitForHeicPreview || !displaySrc ? (
            <div className="flex flex-col items-center justify-center p-12 text-center text-sm text-[#9c9ca4]">
              <span className="rounded-[3px] border border-[#3a3a3f] bg-[#242426] px-2 py-0.5 font-mono text-[11px] font-semibold tracking-wider text-[#378ef0]">
                {photo.format.toUpperCase()}
              </span>
              <span className="mt-2 animate-pulse text-xs">
                미리보기를 준비하는 중…
              </span>
            </div>
          ) : imgError ? (
            <div className="flex flex-col items-center justify-center p-12 text-center text-sm text-[#9c9ca4]">
              <span className="rounded-[3px] border border-[#3a3a3f] bg-[#242426] px-2 py-0.5 font-mono text-[11px] font-semibold tracking-wider text-[#9c9ca4]">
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
