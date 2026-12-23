import type { FlyToMode } from "./types";

export type MapPadding = {
  top: number;
  bottom: number;
  left: number;
  right: number;
};

export type ScreenPoint = {
  x: number;
  y: number;
};

export type SafeViewport = {
  left: number;
  right: number;
  top: number;
  bottom: number;
  centerX: number;
  centerY: number;
};

export const DEFAULT_MAP_PADDING: MapPadding = {
  top: 148,
  bottom: 224,
  left: 52,
  right: 92,
};

// Leaflet uses 256px tiles; MapLibre uses 512px world-zoom scale (~1 zoom level lower for the same scale).
export const LEAFLET_PHOTO_MIN_ZOOM = 12;
export const LEAFLET_SEARCH_MIN_ZOOM = 14;
export const LEAFLET_SINGLE_FIT_ZOOM = 13;

export const MAPLIBRE_PHOTO_MIN_ZOOM = 11;
export const MAPLIBRE_SEARCH_MIN_ZOOM = 13;
export const MAPLIBRE_SINGLE_FIT_ZOOM = 12;

const VISIBLE_CENTER_DEADZONE_PX = 16;
const VISIBLE_NUDGE_RATIO = 0.28;
const VISIBLE_NUDGE_MAX_PX = 96;

export function clampMapPadding(
  containerWidth: number,
  containerHeight: number,
  raw?: MapPadding,
): MapPadding {
  const pad = raw ?? DEFAULT_MAP_PADDING;
  const maxV = Math.max(0, containerHeight - 100);
  const maxH = Math.max(0, containerWidth - 100);
  let top = Math.max(0, pad.top);
  let bottom = Math.max(0, pad.bottom);
  if (top + bottom > maxV && top + bottom > 0) {
    const scale = maxV / (top + bottom);
    top = Math.floor(top * scale);
    bottom = Math.floor(bottom * scale);
  }
  let left = Math.max(0, pad.left);
  let right = Math.max(0, pad.right);
  if (left + right > maxH && left + right > 0) {
    const scale = maxH / (left + right);
    left = Math.floor(left * scale);
    right = Math.floor(right * scale);
  }
  return { top, bottom, left, right };
}

export function getSafeViewport(
  containerWidth: number,
  containerHeight: number,
  rawPadding?: MapPadding,
): SafeViewport {
  const pad = clampMapPadding(containerWidth, containerHeight, rawPadding);
  const left = pad.left;
  const right = Math.max(left, containerWidth - pad.right);
  const top = pad.top;
  const bottom = Math.max(top, containerHeight - pad.bottom);
  return {
    left,
    right,
    top,
    bottom,
    centerX: (left + right) / 2,
    centerY: (top + bottom) / 2,
  };
}

export type FlyToPlan =
  | { kind: "none" }
  | {
      /** Gentle pixel nudge keeping current zoom unchanged when the pin is already visible. */
      kind: "nudge";
      panDeltaX: number;
      panDeltaY: number;
      durationMs: number;
    }
  | {
      /** Smooth pan to place the target at the unobstructed safe center without changing zoom. */
      kind: "pan";
      safeCenterOffsetX: number;
      safeCenterOffsetY: number;
      durationMs: number;
    }
  | {
      /** Smooth fly/zoom to place the target at the unobstructed safe center. */
      kind: "fly";
      zoom: number;
      safeCenterOffsetX: number;
      safeCenterOffsetY: number;
      durationMs: number;
    };

type PlanParams = {
  mode?: FlyToMode;
  currentZoom: number;
  minZoom: number;
  maxZoom: number;
  containerWidth: number;
  containerHeight: number;
  padding?: MapPadding;
  targetScreenPt: ScreenPoint;
  photoMinZoom: number;
  searchMinZoom: number;
};

function clampZoom(zoom: number, minZoom: number, maxZoom: number): number {
  return Math.min(maxZoom, Math.max(minZoom, zoom));
}

/**
 * Computes a calm, context-preserving map navigation plan:
 * - "search": flies to the searched location at a clear search zoom inside the safe viewport.
 * - "photo":
 *   1. If the pin is already visible inside the unobstructed safe viewport: keep zoom unchanged
 *      and gently nudge the map slightly toward the pin (or skip if already centered).
 *   2. If the pin is within the map container but occluded by panels/chrome: keep zoom unchanged
 *      and smoothly pan it to the safe visual center.
 *   3. If the pin is offscreen: move it to the safe visual center at `Math.max(currentZoom, photoMinZoom)`,
 *      preferring a flat pan when zoom doesn't change and distance is moderate.
 */
export function planMapFlyTo(params: PlanParams): FlyToPlan {
  const {
    mode = "photo",
    currentZoom,
    minZoom,
    maxZoom,
    containerWidth,
    containerHeight,
    padding,
    targetScreenPt,
    photoMinZoom,
    searchMinZoom,
  } = params;

  if (containerWidth <= 0 || containerHeight <= 0) {
    return {
      kind: "fly",
      zoom: clampZoom(
        Math.max(currentZoom, mode === "search" ? searchMinZoom : photoMinZoom),
        minZoom,
        maxZoom,
      ),
      safeCenterOffsetX: 0,
      safeCenterOffsetY: 0,
      durationMs: 500,
    };
  }

  const safe = getSafeViewport(containerWidth, containerHeight, padding);
  const safeCenterOffsetX = safe.centerX - containerWidth / 2;
  const safeCenterOffsetY = safe.centerY - containerHeight / 2;

  if (mode === "search") {
    return {
      kind: "fly",
      zoom: clampZoom(Math.max(currentZoom, searchMinZoom), minZoom, maxZoom),
      safeCenterOffsetX,
      safeCenterOffsetY,
      durationMs: 500,
    };
  }

  const inSafeViewport =
    targetScreenPt.x >= safe.left &&
    targetScreenPt.x <= safe.right &&
    targetScreenPt.y >= safe.top &&
    targetScreenPt.y <= safe.bottom;

  const dx = targetScreenPt.x - safe.centerX;
  const dy = targetScreenPt.y - safe.centerY;
  const dist = Math.hypot(dx, dy);

  if (inSafeViewport) {
    if (dist < VISIBLE_CENTER_DEADZONE_PX) {
      return { kind: "none" };
    }
    const nudgeDist = Math.min(VISIBLE_NUDGE_MAX_PX, dist * VISIBLE_NUDGE_RATIO);
    const scale = nudgeDist / dist;
    return {
      kind: "nudge",
      panDeltaX: dx * scale,
      panDeltaY: dy * scale,
      durationMs: 320,
    };
  }

  const inContainer =
    targetScreenPt.x >= 0 &&
    targetScreenPt.x <= containerWidth &&
    targetScreenPt.y >= 0 &&
    targetScreenPt.y <= containerHeight;

  if (inContainer) {
    return {
      kind: "pan",
      safeCenterOffsetX,
      safeCenterOffsetY,
      durationMs: 380,
    };
  }

  const targetZoom = clampZoom(
    Math.max(currentZoom, photoMinZoom),
    minZoom,
    maxZoom,
  );
  const zoomUnchanged = Math.abs(targetZoom - currentZoom) < 0.01;
  const maxSpan = Math.max(containerWidth, containerHeight);

  if (zoomUnchanged && dist <= maxSpan * 2) {
    return {
      kind: "pan",
      safeCenterOffsetX,
      safeCenterOffsetY,
      durationMs: 420,
    };
  }

  return {
    kind: "fly",
    zoom: targetZoom,
    safeCenterOffsetX,
    safeCenterOffsetY,
    durationMs: 550,
  };
}
