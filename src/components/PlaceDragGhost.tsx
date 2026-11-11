import { useEffect, useState } from "react";
import {
  getPlaceDrag,
  subscribePlaceDrag,
  type PlaceDragSession,
} from "../lib/placeDrag";

/** Floating thumb while pointer-dragging from filmstrip → map. */
export function PlaceDragGhost() {
  const [session, setSession] = useState<PlaceDragSession | null>(() =>
    getPlaceDrag(),
  );
  const [imgError, setImgError] = useState(false);

  useEffect(
    () =>
      subscribePlaceDrag(() => {
        setSession(getPlaceDrag());
        setImgError(false);
      }),
    [],
  );

  if (!session) return null;

  const fallbackLabel =
    session.ids.length > 1
      ? String(session.ids.length)
      : (session.format?.toUpperCase() ?? "HEIC");

  return (
    <div
      className="pom-place-drag-ghost pointer-events-none fixed z-[100] -translate-x-1/2 -translate-y-1/2"
      style={{ left: session.x, top: session.y }}
      aria-hidden
    >
      <div className="relative h-16 w-16 overflow-hidden rounded-full border-[3px] border-white shadow-[0_12px_28px_rgba(26,35,48,0.28)] ring-2 ring-[var(--pom-accent)]">
        {session.thumbUrl && !imgError ? (
          <img
            src={session.thumbUrl}
            alt=""
            className="h-full w-full object-cover"
            draggable={false}
            onError={() => setImgError(true)}
          />
        ) : (
          <div className="grid h-full w-full place-items-center bg-[var(--pom-accent-soft)] text-xs font-semibold text-[var(--pom-accent-strong)]">
            {fallbackLabel}
          </div>
        )}
        {session.ids.length > 1 && (
          <span className="absolute -right-1 -top-1 grid min-w-[20px] place-items-center rounded-full bg-[var(--pom-accent)] px-1.5 py-0.5 text-[10px] font-bold text-white ring-2 ring-white">
            {session.ids.length}
          </span>
        )}
      </div>
    </div>
  );
}
