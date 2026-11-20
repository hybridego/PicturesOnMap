/** Pointer-based place-drag session (WKWebView-safe; HTML5 DnD often fails on macOS Tauri). */

export type PlaceDragSession = {
  ids: string[];
  thumbUrl?: string;
  format?: string;
  x: number;
  y: number;
};

let session: PlaceDragSession | null = null;
const listeners = new Set<() => void>();

function notify() {
  for (const cb of listeners) cb();
}

export function getPlaceDrag(): PlaceDragSession | null {
  return session;
}

export function startPlaceDrag(
  ids: string[],
  x: number,
  y: number,
  thumbUrl?: string,
  format?: string,
) {
  if (!ids.length) return;
  session = { ids: [...ids], thumbUrl, format, x, y };
  notify();
}

export function updatePlaceDrag(x: number, y: number) {
  if (!session) return;
  session = { ...session, x, y };
  notify();
}

/** Ends the session and returns it (caller places or discards). */
export function endPlaceDrag(): PlaceDragSession | null {
  const prev = session;
  session = null;
  if (prev) notify();
  return prev;
}

export function cancelPlaceDrag() {
  if (!session) return;
  session = null;
  notify();
}

export function subscribePlaceDrag(cb: () => void): () => void {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

/** Resolve which photo ids to place for a filmstrip thumb drag. */
export function idsForFilmstripDrag(
  photoId: string,
  selectedIds: Set<string>,
): string[] {
  if (selectedIds.has(photoId) && selectedIds.size > 1) {
    return Array.from(selectedIds);
  }
  return [photoId];
}
