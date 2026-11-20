import { useEffect, useState } from "react";
import {
  getPlaceDrag,
  subscribePlaceDrag,
  type PlaceDragSession,
} from "../lib/placeDrag";
import {
  PIN_RING_SELECTED,
  SINGLE_PIN_HEIGHT,
  SINGLE_PIN_TIP_PATH,
  SINGLE_PIN_WIDTH,
  safeThumbUrl,
} from "../lib/pinMarkup";

/** Floating pointed teardrop pin while pointer-dragging from filmstrip → map. */
export function PlaceDragGhost() {
  const [session, setSession] = useState<PlaceDragSession | null>(() =>
    getPlaceDrag(),
  );
  const [imgError, setImgError] = useState(false);

  useEffect(
    () =>
      subscribePlaceDrag(() => {
        setSession(getPlaceDrag());
      }),
    [],
  );

  useEffect(() => {
    setImgError(false);
  }, [session?.thumbUrl]);

  if (!session) return null;

  const validThumb = safeThumbUrl(session.thumbUrl);
  const fallbackLabel =
    session.ids.length > 1
      ? String(session.ids.length)
      : (session.format?.toUpperCase() ?? "IMG");

  return (
    <div
      className="pom-place-drag-ghost pointer-events-none fixed z-[100]"
      style={{
        left: session.x,
        top: session.y,
        width: SINGLE_PIN_WIDTH,
        height: SINGLE_PIN_HEIGHT,
        transform: "translate(-50%, -100%)",
      }}
      aria-hidden
    >
      <div className="pom-pin-shell pom-pin-selected">
        <svg
          className="pom-pin-tip"
          data-pom-tip="true"
          width="28"
          height="22"
          viewBox="0 0 28 22"
          aria-hidden="true"
        >
          <path d={SINGLE_PIN_TIP_PATH} fill={PIN_RING_SELECTED} />
        </svg>
        <div
          className="pom-pin-head"
          style={{
            borderColor: PIN_RING_SELECTED,
            background: PIN_RING_SELECTED,
          }}
        >
          {validThumb && !imgError ? (
            <img
              src={validThumb}
              alt=""
              className="pom-pin-img"
              draggable={false}
              onError={() => setImgError(true)}
            />
          ) : (
            <div className="pom-pin-fallback">{fallbackLabel}</div>
          )}
        </div>
        {session.ids.length > 1 && (
          <span className="pom-ghost-badge">{session.ids.length}</span>
        )}
      </div>
    </div>
  );
}
