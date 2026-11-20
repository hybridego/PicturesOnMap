import type { Photo } from "./types";

/** Single photo pin dimensions (52px circular head + 14px sharp teardrop beak). */
export const SINGLE_PIN_WIDTH = 52;
export const SINGLE_PIN_HEIGHT = 66;
export const SINGLE_PIN_ANCHOR: [number, number] = [
  SINGLE_PIN_WIDTH / 2,
  SINGLE_PIN_HEIGHT,
];

/** Stacked cluster pin dimensions (72px wide for fanned back cards, sharp tip at bottom-center). */
export const CLUSTER_PIN_WIDTH = 72;
export const CLUSTER_PIN_HEIGHT = 74;
export const CLUSTER_PIN_ANCHOR: [number, number] = [
  CLUSTER_PIN_WIDTH / 2,
  CLUSTER_PIN_HEIGHT,
];

export const PIN_RING_SELECTED = "#e8921c";
export const PIN_RING_UNSELECTED = "#ffffff";

/**
 * Seamless teardrop beak for the 52×52 circular head (viewBox="0 0 28 22").
 * Positioned at left:12px, top:44px inside the 52×66 shell so the sharp apex
 * (14, 22) maps to exact bottom-center (26, 66).
 */
export const SINGLE_PIN_TIP_PATH =
  "M3.2 1 L24.8 1 L24.8 5.4 C20.4 7.6 16.6 15.4 14 22 C11.4 15.4 7.6 7.6 3.2 5.4 Z";

/**
 * Seamless pointer beak for the 52×52 rounded-square cluster front card (viewBox="0 0 24 18").
 * Positioned at left:24px, top:56px inside the 72×74 shell so the sharp apex
 * (12, 18) maps to exact bottom-center (36, 74).
 */
export const CLUSTER_PIN_TIP_PATH =
  "M2 0 L22 0 L22 4 C18.5 5 14.5 11.5 12 18 C9.5 11.5 5.5 5 2 4 Z";

export function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function safeThumbUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  const trimmed = url.trim();
  if (
    trimmed.startsWith("data:image/") ||
    trimmed.startsWith("blob:") ||
    trimmed.startsWith("asset:") ||
    trimmed.startsWith("tauri:") ||
    trimmed.startsWith("http://") ||
    trimmed.startsWith("https://") ||
    trimmed.startsWith("/")
  ) {
    return trimmed;
  }
  return null;
}

function renderThumbMedia(
  photo: Photo | undefined,
  imgClass: string,
  fallbackClass: string,
  showFormatLabel: boolean,
): string {
  const url = safeThumbUrl(photo?.thumbUrl);
  const label = showFormatLabel
    ? escapeHtml((photo?.format || "IMG").toUpperCase())
    : "";
  if (url) {
    const escapedUrl = escapeHtml(url);
    return (
      `<img class="${imgClass}" src="${escapedUrl}" alt="" draggable="false" ` +
      `onerror="this.style.display='none';if(this.nextElementSibling)this.nextElementSibling.style.display='grid';" />` +
      `<div class="${fallbackClass}" style="display:none">${label}</div>`
    );
  }
  return `<div class="${fallbackClass}">${label}</div>`;
}

export function singlePinHtml(photo: Photo, selected: boolean): string {
  const ringColor = selected ? PIN_RING_SELECTED : PIN_RING_UNSELECTED;
  const stateClass = selected ? "pom-pin-selected" : "pom-pin-unselected";
  const thumb = renderThumbMedia(
    photo,
    "pom-pin-img",
    "pom-pin-fallback",
    true,
  );
  return (
    `<div class="pom-pin-shell ${stateClass}" draggable="false">` +
    `<svg class="pom-pin-tip" data-pom-tip="true" width="28" height="22" viewBox="0 0 28 22" aria-hidden="true">` +
    `<path d="${SINGLE_PIN_TIP_PATH}" fill="${ringColor}" />` +
    `</svg>` +
    `<div class="pom-pin-head" data-pom-pin="${escapeHtml(photo.id)}" style="border-color:${ringColor};background:${ringColor}" draggable="false">${thumb}</div>` +
    `</div>`
  );
}

/**
 * Deterministic ordering for cluster preview cards:
 * selected photos first, then photos with loaded thumbnails, then by id.
 */
export function orderClusterPhotos(
  members: Photo[],
  selectedIds: Set<string>,
): Photo[] {
  return [...members].sort((a, b) => {
    const aSel = selectedIds.has(a.id) ? 1 : 0;
    const bSel = selectedIds.has(b.id) ? 1 : 0;
    if (aSel !== bSel) return bSel - aSel;
    const aThumb = safeThumbUrl(a.thumbUrl) ? 1 : 0;
    const bThumb = safeThumbUrl(b.thumbUrl) ? 1 : 0;
    if (aThumb !== bThumb) return bThumb - aThumb;
    return a.id.localeCompare(b.id);
  });
}

export function clusterPinHtml(
  members: Photo[],
  count: number,
  selectedIds: Set<string>,
): string {
  const ordered = orderClusterPhotos(members, selectedIds);
  const anySelected = members.some((p) => selectedIds.has(p.id));
  const ringColor = anySelected ? PIN_RING_SELECTED : PIN_RING_UNSELECTED;
  const stateClass = anySelected
    ? "pom-cluster-selected"
    : "pom-cluster-unselected";

  const front = ordered[0];
  const backCount = Math.min(Math.max(count - 1, 0), 2);
  const back1 = ordered[1];
  const back2 = ordered[2];

  const back2Html =
    backCount >= 2
      ? `<div class="pom-cluster-card pom-cluster-back pom-cluster-back-2" data-pom-cluster-back="2" draggable="false">${renderThumbMedia(back2, "pom-cluster-img", "pom-cluster-back-fallback", false)}</div>`
      : "";
  const back1Html =
    backCount >= 1
      ? `<div class="pom-cluster-card pom-cluster-back pom-cluster-back-1" data-pom-cluster-back="1" draggable="false">${renderThumbMedia(back1, "pom-cluster-img", "pom-cluster-back-fallback", false)}</div>`
      : "";

  const frontAttr = front
    ? ` data-pom-cluster-front="${escapeHtml(front.id)}"`
    : "";
  const frontMedia = renderThumbMedia(
    front,
    "pom-cluster-img",
    "pom-cluster-fallback",
    true,
  );
  const safeCount = Math.max(0, Math.floor(count));

  return (
    `<div class="pom-cluster-shell ${stateClass}" data-pom-cluster="${safeCount}" data-selected="${anySelected ? "true" : "false"}" draggable="false">` +
    back2Html +
    back1Html +
    `<div class="pom-cluster-front-pin" draggable="false">` +
    `<svg class="pom-cluster-tip" data-pom-tip="true" width="24" height="18" viewBox="0 0 24 18" aria-hidden="true">` +
    `<path d="${CLUSTER_PIN_TIP_PATH}" fill="${ringColor}" />` +
    `</svg>` +
    `<div class="pom-cluster-card pom-cluster-front"${frontAttr} style="border-color:${ringColor};background:${ringColor}" draggable="false">${frontMedia}</div>` +
    `</div>` +
    `<span class="pom-cluster-badge">${safeCount}</span>` +
    `</div>`
  );
}
