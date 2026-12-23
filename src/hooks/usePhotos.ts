import { useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import type {
  FilmstripFilter,
  FilmstripSort,
  GpsPoint,
  Photo,
  SaveProgress,
  WriteResult,
} from "../lib/types";
import { importPhotos, isTauri, writeGpsBatch } from "../lib/tauriApi";
import { parseWallClock } from "../lib/time";
import { wrapLon } from "../lib/markerLayout";
import { formatGpsText } from "../lib/coords";

function demoThumb(seed: number): string {
  const colors = ["#2f9e9a", "#5b8def", "#c45c5c"];
  const c = colors[(seed - 1) % colors.length];
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="120" height="88"><rect fill="${c}" width="120" height="88"/><text x="60" y="52" text-anchor="middle" fill="white" font-size="22" font-family="sans-serif">${seed}</text></svg>`;
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}

export function coordsEqual(
  a: GpsPoint | null | undefined,
  b: GpsPoint | null | undefined,
): boolean {
  if (!a && !b) return true;
  if (!a || !b) return false;
  return Math.abs(a.lat - b.lat) <= 1e-7 && Math.abs(a.lon - b.lon) <= 1e-7;
}

function normalizeGps(gps: GpsPoint): GpsPoint {
  const lat = Math.max(-90, Math.min(90, gps.lat));
  const lon = wrapLon(gps.lon);
  return { lat: lat || 0, lon: lon || 0 };
}

export function directionsEqual(
  a: number | null | undefined,
  b: number | null | undefined,
): boolean {
  if (a == null && b == null) return true;
  if (a == null || b == null) return false;
  const diff = Math.abs(a - b) % 360;
  return Math.min(diff, 360 - diff) <= 0.01;
}

export function computeDirty(p: {
  gps: GpsPoint | null;
  diskGps: GpsPoint | null;
  direction: number | null;
  diskDirection: number | null;
}): boolean {
  const gpsDiffers = !coordsEqual(p.gps, p.diskGps);
  const dirDiffers = !directionsEqual(p.direction, p.diskDirection);
  return gpsDiffers || dirDiffers;
}

const KO_COLLATOR = new Intl.Collator("ko", { numeric: true });

function mergePhotos(existing: Photo[], incoming: Photo[]): Photo[] {
  const byPath = new Map(existing.map((p) => [p.path, p]));
  for (const photo of incoming) {
    const prev = byPath.get(photo.path);
    if (prev) {
      // Re-import refreshes disk truth from the file; session edits survive only if still unsaved.
      const diskGps = photo.diskGps;
      const diskDirection = photo.diskDirection;
      const nextGps = prev.dirty ? prev.gps : diskGps;
      const nextDir = prev.dirty ? prev.direction : diskDirection;
      const dirty = computeDirty({
        gps: nextGps,
        diskGps,
        direction: nextDir,
        diskDirection,
      });
      byPath.set(photo.path, {
        ...photo,
        id: prev.id,
        gps: nextGps,
        direction: nextDir,
        diskGps,
        diskDirection,
        dirty,
      });
    } else {
      byPath.set(photo.path, photo);
    }
  }
  return Array.from(byPath.values());
}

type PhotoSnapshot = {
  id: string;
  gps: GpsPoint | null;
  direction: number | null;
};

type HistoryEntry = {
  before: PhotoSnapshot[];
  after: PhotoSnapshot[];
  timestamp: number;
  coalesceKey?: string;
};

export function usePhotos(sort: FilmstripSort = "taken") {
  const [photos, setPhotos] = useState<Photo[]>([]);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [filterMode, setFilterMode] = useState<FilmstripFilter>("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [importing, setImporting] = useState(false);
  const [importProgress, setImportProgress] = useState<{
    done: number;
    total: number;
  } | null>(null);
  const [importError, setImportError] = useState<string | null>(null);
  const [saveProgress, setSaveProgress] = useState<SaveProgress | null>(null);
  const [gpsClipboard, setGpsClipboard] = useState<GpsPoint | null>(null);

  const [undoStack, setUndoStack] = useState<HistoryEntry[]>([]);
  const [redoStack, setRedoStack] = useState<HistoryEntry[]>([]);

  const photosRef = useRef(photos);
  photosRef.current = photos;
  const selectedIdsRef = useRef(selectedIds);
  selectedIdsRef.current = selectedIds;
  const gpsClipboardRef = useRef(gpsClipboard);
  gpsClipboardRef.current = gpsClipboard;
  const undoStackRef = useRef(undoStack);
  undoStackRef.current = undoStack;
  const redoStackRef = useRef(redoStack);
  redoStackRef.current = redoStack;

  const resetFilters = useCallback(() => {
    setFilterMode("all");
    setSearchQuery("");
  }, []);

  const visiblePhotos = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const filtered = photos.filter((p) => {
      if (filterMode === "unplaced" && p.gps) return false;
      if (filterMode === "unsaved" && !p.dirty) return false;
      if (q && !p.name.toLowerCase().includes(q)) return false;
      return true;
    });
    if (sort === "name") {
      filtered.sort((a, b) => KO_COLLATOR.compare(a.name, b.name));
      return filtered;
    }
    filtered.sort((a, b) => {
      const timeA =
        a.takenAtSec !== undefined ? a.takenAtSec : parseWallClock(a.takenAt);
      const timeB =
        b.takenAtSec !== undefined ? b.takenAtSec : parseWallClock(b.takenAt);
      if (timeA !== null && timeB !== null) {
        if (timeA !== timeB) return timeA - timeB;
        return KO_COLLATOR.compare(a.name, b.name);
      }
      if (timeA !== null) return -1;
      if (timeB !== null) return 1;
      return KO_COLLATOR.compare(a.name, b.name);
    });
    return filtered;
  }, [photos, filterMode, searchQuery, sort]);

  const visiblePhotosRef = useRef(visiblePhotos);
  visiblePhotosRef.current = visiblePhotos;

  // Filtering a selection must not leave invisible photos targeted for edits.
  useLayoutEffect(() => {
    if (!selectedIds.size || (filterMode === "all" && !searchQuery.trim()))
      return;
    const visible = new Set(visiblePhotos.map((p) => p.id));
    const next = new Set([...selectedIds].filter((id) => visible.has(id)));
    if (next.size !== selectedIds.size) setSelectedIds(next);
  }, [visiblePhotos, filterMode, searchQuery, selectedIds]);

  /** Dirty place/move (has GPS) or dirty clear (no GPS but must write). */
  const dirtyCount = useMemo(
    () => photos.filter((p) => p.dirty).length,
    [photos],
  );

  const unplacedCount = useMemo(
    () => photos.filter((p) => !p.gps).length,
    [photos],
  );

  const placedPhotos = useMemo(
    () => photos.filter((p): p is Photo & { gps: GpsPoint } => !!p.gps),
    [photos],
  );

  const selectedPhotos = useMemo(
    () => photos.filter((p) => selectedIds.has(p.id)),
    [photos, selectedIds],
  );

  const recordMutation = useCallback(
    (before: PhotoSnapshot[], after: PhotoSnapshot[], coalesceKey?: string) => {
      if (before.length === 0) return;
      const timestamp = Date.now();
      setUndoStack((prev) => {
        if (coalesceKey && prev.length > 0) {
          const last = prev[prev.length - 1];
          if (
            last.coalesceKey === coalesceKey &&
            last.before.length === 1 &&
            last.after.length === 1 &&
            last.before[0].id === before[0].id &&
            coordsEqual(last.before[0].gps, before[0].gps) &&
            timestamp - last.timestamp < 1000
          ) {
            const updatedEntry: HistoryEntry = {
              before: last.before,
              after,
              timestamp,
              coalesceKey,
            };
            return [...prev.slice(0, -1), updatedEntry];
          }
        }
        const entry: HistoryEntry = {
          before,
          after,
          timestamp,
          coalesceKey,
        };
        return [...prev.slice(-99), entry];
      });
      setRedoStack([]);
    },
    [],
  );

  const canUndo = undoStack.length > 0;
  const canRedo = redoStack.length > 0;

  const undo = useCallback((): number => {
    const stack = undoStackRef.current;
    if (stack.length === 0) return 0;
    const entry = stack[stack.length - 1];
    const nextUndo = stack.slice(0, -1);
    undoStackRef.current = nextUndo;
    setUndoStack(nextUndo);

    const byId = new Map(entry.before.map((b) => [b.id, b]));
    const currentPhotos = photosRef.current;
    const matching = currentPhotos.filter((p) => byId.has(p.id));
    if (matching.length === 0) {
      setRedoStack((prev) => [...prev, entry]);
      return 0;
    }

    const affectedIds = matching.map((p) => p.id);
    setPhotos((prev) =>
      prev.map((p) => {
        const snap = byId.get(p.id);
        if (!snap) return p;
        const next: Photo = {
          ...p,
          gps: snap.gps ? { ...snap.gps } : null,
          direction: snap.direction,
        };
        return { ...next, dirty: computeDirty(next) };
      }),
    );
    setSelectedIds(new Set(affectedIds));
    setRedoStack((prev) => [...prev, entry]);
    return affectedIds.length;
  }, []);

  const redo = useCallback((): number => {
    const stack = redoStackRef.current;
    if (stack.length === 0) return 0;
    const entry = stack[stack.length - 1];
    const nextRedo = stack.slice(0, -1);
    redoStackRef.current = nextRedo;
    setRedoStack(nextRedo);

    const byId = new Map(entry.after.map((b) => [b.id, b]));
    const currentPhotos = photosRef.current;
    const matching = currentPhotos.filter((p) => byId.has(p.id));
    if (matching.length === 0) {
      setUndoStack((prev) => [...prev, entry]);
      return 0;
    }

    const affectedIds = matching.map((p) => p.id);
    setPhotos((prev) =>
      prev.map((p) => {
        const snap = byId.get(p.id);
        if (!snap) return p;
        const next: Photo = {
          ...p,
          gps: snap.gps ? { ...snap.gps } : null,
          direction: snap.direction,
        };
        return { ...next, dirty: computeDirty(next) };
      }),
    );
    setSelectedIds(new Set(affectedIds));
    setUndoStack((prev) => [...prev, entry]);
    return affectedIds.length;
  }, []);

  const importFromPaths = useCallback(
    async (paths: string[]): Promise<Photo[]> => {
      if (!paths.length) return [];
      setImporting(true);
      setImportProgress(null);
      setImportError(null);
      let unlistenFn: (() => void) | undefined;
      let finished = false;

      if (isTauri()) {
        // Await registration before invoking so early progress events aren't missed.
        try {
          unlistenFn = await listen<{ done: number; total: number }>(
            "import-progress",
            (event) => {
              if (!finished) setImportProgress(event.payload);
            },
          );
        } catch {
          /* progress is best-effort */
        }
      }

      let loaded: Photo[] = [];
      try {
        loaded = await importPhotos(paths);
        setPhotos((prev) => mergePhotos(prev, loaded));
        if (loaded.length === 1) {
          // mergePhotos keeps the session id when the same path is opened again.
          const existing = photosRef.current.find(
            (p) => p.path === loaded[0].path,
          );
          setSelectedIds(new Set([existing?.id ?? loaded[0].id]));
        }
      } catch (e) {
        setImportError(e instanceof Error ? e.message : String(e));
      } finally {
        finished = true;
        unlistenFn?.();
        setImportProgress(null);
        setImporting(false);
      }
      return loaded;
    },
    [],
  );

  const loadDemoPhotos = useCallback(() => {
    const demo: Photo[] = [1, 2, 3].map((n) => ({
      id: `demo-${n}-${Date.now()}`,
      path: `/demo/photo-${n}.jpg`,
      name: `demo-${n}.jpg`,
      format: "jpg",
      gps: null,
      direction: null,
      diskGps: null,
      diskDirection: null,
      dirty: false,
      takenAt: null,
      takenAtSec: null,
      takenOffset: null,
      thumbUrl: demoThumb(n),
      thumbError: null,
    }));
    setPhotos((prev) => mergePhotos(prev, demo));
    setSelectedIds(new Set([demo[0].id]));
  }, []);

  const selectPhoto = useCallback(
    (id: string, opts?: { additive?: boolean; range?: boolean }) => {
      setSelectedIds((prev) => {
        if (opts?.additive) {
          const next = new Set(prev);
          if (next.has(id)) next.delete(id);
          else next.add(id);
          return next;
        }
        if (opts?.range && prev.size > 0) {
          const list = visiblePhotosRef.current;
          const anchorId = Array.from(prev).at(-1);
          const a = list.findIndex((p) => p.id === anchorId);
          const b = list.findIndex((p) => p.id === id);
          if (a >= 0 && b >= 0) {
            const [lo, hi] = a < b ? [a, b] : [b, a];
            return new Set(list.slice(lo, hi + 1).map((p) => p.id));
          }
        }
        return new Set([id]);
      });
    },
    [],
  );

  const selectMany = useCallback((ids: string[]) => {
    setSelectedIds(new Set(ids));
  }, []);

  const clearSelection = useCallback(() => setSelectedIds(new Set()), []);

  // All session edits share the same dirty check and one undo entry per operation.
  const editPhotos = useCallback(
    (
      change: (p: Photo) => Pick<Photo, "gps" | "direction"> | null,
      key?: string,
    ) => {
      const before: PhotoSnapshot[] = [];
      const after: PhotoSnapshot[] = [];
      const updates = new Map<string, PhotoSnapshot>();
      for (const photo of photosRef.current) {
        const edit = change(photo);
        if (
          !edit ||
          (coordsEqual(edit.gps, photo.gps) &&
            directionsEqual(edit.direction, photo.direction))
        )
          continue;
        const { id, gps, direction } = photo;
        before.push({ id, gps, direction });
        const next = { id, gps: edit.gps, direction: edit.direction };
        after.push(next);
        updates.set(id, next);
      }
      if (!after.length) return 0;
      setPhotos((prev) =>
        prev.map((photo) => {
          const update = updates.get(photo.id);
          if (!update) return photo;
          const next = { ...photo, ...update };
          return { ...next, dirty: computeDirty(next) };
        }),
      );
      recordMutation(before, after, key);
      return after.length;
    },
    [recordMutation],
  );

  const placeIdsAt = useCallback(
    (ids: string[], gps: GpsPoint) => {
      const targets = new Set(ids);
      const point = normalizeGps(gps);
      return editPhotos((p) =>
        targets.has(p.id) ? { gps: point, direction: p.direction } : null,
      );
    },
    [editPhotos],
  );

  const applyGpsMap = useCallback(
    (updates: Record<string, GpsPoint>) =>
      editPhotos((p) =>
        updates[p.id]
          ? { gps: normalizeGps(updates[p.id]), direction: p.direction }
          : null,
      ),
    [editPhotos],
  );

  const clearLocationForIds = useCallback(
    (ids: string[]) => {
      const targets = new Set(ids);
      return editPhotos((p) =>
        targets.has(p.id) && p.gps ? { gps: null, direction: null } : null,
      );
    },
    [editPhotos],
  );

  const setDirectionForId = useCallback(
    (id: string, degrees: number) => {
      const direction = ((degrees % 360) + 360) % 360;
      return editPhotos(
        (p) => (p.id === id && p.gps ? { gps: p.gps, direction } : null),
        id,
      );
    },
    [editPhotos],
  );

  const copyGpsFromSelection = useCallback(
    (targetId?: string): GpsPoint | null => {
      const curPhotos = photosRef.current;
      const curSelected = selectedIdsRef.current;
      let tagged: Photo | undefined;
      if (targetId) {
        tagged = curPhotos.find((p) => p.id === targetId && p.gps);
      }
      if (!tagged) {
        tagged = curPhotos.find((p) => curSelected.has(p.id) && p.gps);
      }
      if (!tagged?.gps) return null;
      setGpsClipboard({ ...tagged.gps });
      try {
        void navigator.clipboard
          ?.writeText(formatGpsText(tagged.gps))
          .catch(() => {});
      } catch {
        /* clipboard write unavailable */
      }
      return tagged.gps;
    },
    [],
  );

  const pasteGpsToSelection = useCallback(
    (overrideGps?: GpsPoint): number => {
      const clip = overrideGps ?? gpsClipboardRef.current;
      if (!clip || !selectedIdsRef.current.size) return 0;
      placeIdsAt([...selectedIdsRef.current], clip);
      return selectedIdsRef.current.size;
    },
    [placeIdsAt],
  );

  const clearDirectionForIds = useCallback(
    (ids: string[]) => {
      const targets = new Set(ids);
      return editPhotos((p) =>
        targets.has(p.id) && p.gps ? { gps: p.gps, direction: null } : null,
      );
    },
    [editPhotos],
  );

  const revertPhotosToDisk = useCallback(
    (ids: string[]) => {
      const targets = new Set(ids);
      return editPhotos((p) =>
        targets.has(p.id) && p.dirty
          ? { gps: p.diskGps, direction: p.diskDirection }
          : null,
      );
    },
    [editPhotos],
  );

  const removePhotosFromSession = useCallback(
    (ids: string[]): number => {
      const idSet = new Set(ids);
      const cur = photosRef.current;
      const removedCount = cur.filter((p) => idSet.has(p.id)).length;
      if (removedCount === 0) return 0;
      if (removedCount === cur.length) resetFilters();
      const prune = (stack: HistoryEntry[]) =>
        stack
          .map((entry) => ({
            ...entry,
            before: entry.before.filter((item) => !idSet.has(item.id)),
            after: entry.after.filter((item) => !idSet.has(item.id)),
          }))
          .filter((entry) => entry.before.length > 0);
      setUndoStack(prune);
      setRedoStack(prune);
      setPhotos((prev) => prev.filter((p) => !idSet.has(p.id)));
      setSelectedIds((prev) => {
        let changed = false;
        const next = new Set(prev);
        for (const id of idSet) {
          if (next.delete(id)) changed = true;
        }
        return changed ? next : prev;
      });
      return removedCount;
    },
    [resetFilters],
  );

  const clearAllPhotos = useCallback(() => {
    resetFilters();
    setPhotos([]);
    setSelectedIds(new Set());
    setUndoStack([]);
    setRedoStack([]);
  }, [resetFilters]);

  const saveDirtyGps = useCallback(
    async (preserveMtime = true) => {
      const targets = photosRef.current.filter((p) => p.dirty);
      if (!targets.length) return;

      setSaveProgress({
        total: targets.length,
        done: 0,
        results: [],
        running: true,
      });

      const chunkSize = 200;
      const allResults: WriteResult[] = [];
      let chunkBaseDone = 0;
      let finished = false;
      let unlistenSave: (() => void) | undefined;

      if (isTauri()) {
        try {
          unlistenSave = await listen<{ done: number; total: number }>(
            "save-progress",
            (event) => {
              if (finished) return;
              const liveDone = Math.min(
                targets.length,
                chunkBaseDone + (event.payload?.done ?? 0),
              );
              setSaveProgress((prev) =>
                prev && prev.running
                  ? { ...prev, done: Math.max(prev.done, liveDone) }
                  : prev,
              );
            },
          );
        } catch {
          /* progress streaming is best-effort */
        }
      }

      try {
        for (let i = 0; i < targets.length; i += chunkSize) {
          chunkBaseDone = i;
          const chunk = targets.slice(i, i + chunkSize);
          try {
            const results = await writeGpsBatch(
              chunk.map((p) =>
                p.gps
                  ? {
                      path: p.path,
                      clear: false,
                      directionOnly: coordsEqual(p.gps, p.diskGps),
                      lat: p.gps.lat,
                      lon: p.gps.lon,
                      direction: p.direction,
                    }
                  : { path: p.path, clear: true },
              ),
              preserveMtime,
            );
            allResults.push(...results);
          } catch (err) {
            const errMsg = err instanceof Error ? err.message : String(err);
            for (const p of chunk) {
              allResults.push({
                path: p.path,
                ok: false,
                error: errMsg,
              });
            }
          }
          setSaveProgress({
            total: targets.length,
            done: Math.min(i + chunkSize, targets.length),
            results: [...allResults],
            running: true,
          });
        }
      } finally {
        finished = true;
        unlistenSave?.();
      }

      const okPaths = new Set(allResults.filter((r) => r.ok).map((r) => r.path));
      // Disk truth = exactly what was written (not whatever the session holds now).
      const written = new Map(
        targets.map((t) => [
          t.path,
          { gps: t.gps ? { ...t.gps } : null, direction: t.gps ? t.direction : null },
        ]),
      );
      setPhotos((prev) =>
        prev.map((p) => {
          if (!okPaths.has(p.path)) return p;
          const w = written.get(p.path);
          if (!w) return p;
          const next = { ...p, diskGps: w.gps, diskDirection: w.direction };
          return { ...next, dirty: computeDirty(next) };
        }),
      );
      setSaveProgress({
        total: targets.length,
        done: targets.length,
        results: allResults,
        running: false,
      });
    },
    [],
  );

  return {
    photos,
    visiblePhotos,
    placedPhotos,
    selectedIds,
    selectedPhotos,
    filterMode,
    setFilterMode,
    searchQuery,
    setSearchQuery,
    resetFilters,
    importing,
    importProgress,
    importError,
    setImportError,
    dirtyCount,
    unplacedCount,
    saveProgress,
    setSaveProgress,
    gpsClipboard,
    importFromPaths,
    loadDemoPhotos,
    selectPhoto,
    selectMany,
    clearSelection,
    placeIdsAt,
    applyGpsMap,
    clearLocationForIds,
    clearDirectionForIds,
    revertPhotosToDisk,
    removePhotosFromSession,
    clearAllPhotos,
    setDirectionForId,
    copyGpsFromSelection,
    pasteGpsToSelection,
    saveDirtyGps,
    canUndo,
    canRedo,
    undo,
    redo,
  };
}
