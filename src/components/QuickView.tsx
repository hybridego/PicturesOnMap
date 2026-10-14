import { photoSrc } from "../lib/tauriApi";
import type { Photo } from "../lib/types";

type Props = {
  photo: Photo | null;
  open: boolean;
};

/** Finder-like press-and-hold Space preview. */
export function QuickView({ photo, open }: Props) {
  if (!open || !photo) return null;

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
        <div className="grid max-h-[74vh] place-items-center bg-[#eef3f6] p-3">
          <img
            src={photoSrc(photo.path)}
            alt={photo.name}
            className="max-h-[70vh] max-w-full object-contain"
            onError={(e) => {
              if (photo.thumbDataUrl) {
                (e.target as HTMLImageElement).src = photo.thumbDataUrl;
              }
            }}
          />
        </div>
      </div>
    </div>
  );
}
