import { useEffect, useState } from "react";
import { isTauri, photoSrc, previewPath } from "../lib/tauriApi";
import type { Photo } from "../lib/types";

type Props = {
  photo: Photo | null;
  open: boolean;
};

/** Finder-like press-and-hold Space preview. */
export function QuickView({ photo, open }: Props) {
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
            setResolvedSrc(photoSrc(resolved));
          }
        })
        .catch(() => {
          if (active) {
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

  const displaySrc = resolvedSrc ?? photo.thumbUrl ?? photoSrc(photo.path);

  return (
    <div
      className="pointer-events-none absolute inset-0 z-50 grid place-items-center bg-[rgba(26,35,48,0.45)] backdrop-blur-[2px]"
      role="dialog"
      aria-label="퀵뷰"
    >
      <div className="pom-fade-up max-h-[82vh] max-w-[min(920px,92vw)] overflow-hidden rounded-3xl border border-white/40 bg-white/95 shadow-[0_24px_80px_rgba(26,35,48,0.28)]">
        <div className="flex items-center justify-between gap-3 border-b border-[var(--pom-line)] px-4 py-2.5">
          <div className="min-w-0">
            <p className="truncate text-sm font-medium text-[var(--pom-ink)]">
              {photo.name}
            </p>
            <p className="text-[11px] text-[var(--pom-muted)]">
              스페이스를 떼면 닫힙니다
              {photo.takenAt ? ` · ${photo.takenAt}` : ""}
              {photo.gps
                ? ` · ${photo.gps.lat.toFixed(5)}, ${photo.gps.lon.toFixed(5)}`
                : " · GPS 없음"}
              {photo.direction != null
                ? ` · 방향 ${Math.round(photo.direction)}°`
                : ""}
            </p>
          </div>
        </div>
        <div className="grid min-h-[200px] max-h-[74vh] place-items-center bg-[#eef3f6] p-3">
          {imgError ? (
            <div className="flex flex-col items-center justify-center p-12 text-center text-sm text-[var(--pom-muted)]">
              <span className="rounded bg-black/10 px-2 py-0.5 text-xs font-bold tracking-wider text-[var(--pom-muted)]">
                {photo.format.toUpperCase()}
              </span>
              <span className="mt-2 text-xs">미리보기를 불러올 수 없습니다</span>
            </div>
          ) : (
            <img
              src={displaySrc}
              alt={photo.name}
              className="max-h-[70vh] max-w-full object-contain"
              onError={() => {
                if (resolvedSrc && photo.thumbUrl && displaySrc !== photo.thumbUrl) {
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
