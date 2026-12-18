import { useCallback, useMemo, useRef, useState } from "react";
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

export function directionsEqual(
  a: number | null | undefined,
  b: number | null | undefined,
): boolean {
  if (a == null && b == null) return true;
  if (a == null || b == null) return false;
  return Math.abs(a - b) <= 0.01;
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
  timestamp?: number;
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

  const unplacedOnly = filterMode === "unplaced";
  const setUnplacedOnly = useCallback((v: boolean) => {
    setFilterMode(v ? "unplaced" : "all");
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
      const timeA = a.takenAtSec !== undefined ? a.takenAtSec : parseWallClock(a.takenAt);
      const timeB = b.takenAtSec !== undefined ? b.takenAtSec : parseWallClock(b.takenAt);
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

  /** Dirty place/move (has GPS) or dirty clear (no GPS but must write). */
  const dirtyCount = useMemo(
    () => photos.filter((p) => p.dirty).length,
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
      setUndoStack((prev) => {
        if (coalesceKey && prev.length > 0) {
          const last = prev[prev.length - 1];
          if (
            last.before.length === 1 &&
            last.after.length === 1 &&
            last.before[0].id === before[0].id &&
            coordsEqual(last.before[0].gps, before[0].gps) &&
            Date.now() - (last.timestamp ?? 0) < 1000
          ) {
            const updatedEntry: HistoryEntry = {
              before: last.before,
              after,
              timestamp: Date.now(),
            };
            return [...prev.slice(0, -1), updatedEntry];
          }
        }
        const entry: HistoryEntry = {
          before,
          after,
          timestamp: Date.now(),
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

  const importFromPaths = useCallback(async (paths: string[]): Promise<Photo[]> => {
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
        setSelectedIds(new Set([loaded[0].id]));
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
  }, []);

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

  const placeIdsAt = useCallback(
    (ids: string[], gps: GpsPoint) => {
      const idSet = new Set(ids);
      const cur = photosRef.current;
      const targets = cur.filter((p) => idSet.has(p.id));
      if (!targets.length) return;
      const before: PhotoSnapshot[] = targets.map((p) => ({
        id: p.id,
        gps: p.gps ? { ...p.gps } : null,
        direction: p.direction,
      }));
      const after: PhotoSnapshot[] = targets.map((p) => ({
        id: p.id,
        gps: { ...gps },
        direction: p.direction,
      }));
      setPhotos((prev) =>
        prev.map((p) => {
          if (!idSet.has(p.id)) return p;
          const next = { ...p, gps: { ...gps } };
          return { ...next, dirty: computeDirty(next) };
        }),
      );
      recordMutation(before, after);
    },
    [recordMutation],
  );

  const movePhotos = useCallback(
    (updates: Array<{ id: string; gps: GpsPoint }>) => {
      if (updates.length === 0) return;
      const updateMap = new Map<string, GpsPoint>();
      for (const u of updates) {
        updateMap.set(u.id, { lat: u.gps.lat, lon: u.gps.lon });
      }
      const cur = photosRef.current;
      const targets = cur.filter((p) => updateMap.has(p.id));
      if (!targets.length) return;
      const changed = targets.some(
        (p) => !coordsEqual(p.gps, updateMap.get(p.id)),
      );
      if (!changed) return;
      const before: PhotoSnapshot[] = targets.map((p) => ({
        id: p.id,
        gps: p.gps ? { ...p.gps } : null,
        direction: p.direction,
      }));
      const after: PhotoSnapshot[] = targets.map((p) => ({
        id: p.id,
        gps: { ...updateMap.get(p.id)! },
        direction: p.direction,
      }));
      setPhotos((prev) =>
        prev.map((p) => {
          const nextGps = updateMap.get(p.id);
          if (!nextGps) return p;
          const next = { ...p, gps: { ...nextGps } };
          return { ...next, dirty: computeDirty(next) };
        }),
      );
      recordMutation(before, after);
    },
    [recordMutation],
  );

  const applyGpsMap = useCallback(
    (updates: Record<string, GpsPoint>) => {
      const cur = photosRef.current;
      const targets = cur.filter((p) => updates[p.id] != null);
      if (!targets.length) return;
      const before: PhotoSnapshot[] = targets.map((p) => ({
        id: p.id,
        gps: p.gps ? { ...p.gps } : null,
        direction: p.direction,
      }));
      const after: PhotoSnapshot[] = targets.map((p) => ({
        id: p.id,
        gps: { ...updates[p.id] },
        direction: p.direction,
      }));
      setPhotos((prev) =>
        prev.map((p) => {
          const u = updates[p.id];
          if (!u) return p;
          const next = { ...p, gps: { ...u } };
          return { ...next, dirty: computeDirty(next) };
        }),
      );
      recordMutation(before, after);
    },
    [recordMutation],
  );

  const clearLocationForIds = useCallback(
    (ids: string[]) => {
      const idSet = new Set(ids);
      const cur = photosRef.current;
      const targets = cur.filter((p) => idSet.has(p.id) && p.gps != null);
      if (!targets.length) return;
      const before: PhotoSnapshot[] = targets.map((p) => ({
        id: p.id,
        gps: { ...p.gps! },
        direction: p.direction,
      }));
      const after: PhotoSnapshot[] = targets.map((p) => ({
        id: p.id,
        gps: null,
        direction: null,
      }));
      setPhotos((prev) =>
        prev.map((p) => {
          if (!idSet.has(p.id) || !p.gps) return p;
          const next = { ...p, gps: null, direction: null };
          return { ...next, dirty: computeDirty(next) };
        }),
      );
      recordMutation(before, after);
    },
    [recordMutation],
  );

  const setDirectionForId = useCallback(
    (id: string, direction: number) => {
      const d = ((direction % 360) + 360) % 360;
      const cur = photosRef.current;
      const target = cur.find((p) => p.id === id && p.gps);
      if (!target) return;
      const before: PhotoSnapshot[] = [
        {
          id: target.id,
          gps: target.gps ? { ...target.gps } : null,
          direction: target.direction,
        },
      ];
      const after: PhotoSnapshot[] = [
        {
          id: target.id,
          gps: target.gps ? { ...target.gps } : null,
          direction: d,
        },
      ];
      setPhotos((prev) =>
        prev.map((p) => {
          if (p.id !== id || !p.gps) return p;
          const next = { ...p, direction: d };
          return { ...next, dirty: computeDirty(next) };
        }),
      );
      recordMutation(before, after, `dir-${id}`);
    },
    [recordMutation],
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
        void navigator.clipboard?.writeText(formatGpsText(tagged.gps)).catch(() => {});
      } catch {
        /* clipboard write unavailable */
      }
      return tagged.gps;
    },
    [],
  );

  const pasteGpsToSelection = useCallback(
    (overrideGps?: GpsPoint): number => {
      const currentClip = overrideGps ?? gpsClipboardRef.current;
      const curSelected = selectedIdsRef.current;
      if (!currentClip || curSelected.size === 0) return 0;
      const clip = { ...currentClip };
      const cur = photosRef.current;
      const targets = cur.filter((p) => curSelected.has(p.id));
      if (!targets.length) return 0;
      const before: PhotoSnapshot[] = targets.map((p) => ({
        id: p.id,
        gps: p.gps ? { ...p.gps } : null,
        direction: p.direction,
      }));
      const after: PhotoSnapshot[] = targets.map((p) => ({
        id: p.id,
        gps: { ...clip },
        direction: p.direction,
      }));
      setPhotos((prev) =>
        prev.map((p) => {
          if (!curSelected.has(p.id)) return p;
          const next = { ...p, gps: { ...clip } };
          return { ...next, dirty: computeDirty(next) };
        }),
      );
      recordMutation(before, after);
      return targets.length;
    },
    [recordMutation],
  );

  const clearDirectionForIds = useCallback(
    (ids: string[]): number => {
      const idSet = new Set(ids);
      const cur = photosRef.current;
      const targets = cur.filter(
        (p) => idSet.has(p.id) && p.gps != null && p.direction != null,
      );
      if (!targets.length) return 0;
      const before: PhotoSnapshot[] = targets.map((p) => ({
        id: p.id,
        gps: p.gps ? { ...p.gps } : null,
        direction: p.direction,
      }));
      const after: PhotoSnapshot[] = targets.map((p) => ({
        id: p.id,
        gps: p.gps ? { ...p.gps } : null,
        direction: null,
      }));
      setPhotos((prev) =>
        prev.map((p) => {
          if (!idSet.has(p.id) || !p.gps || p.direction == null) return p;
          const next = { ...p, direction: null };
          return { ...next, dirty: computeDirty(next) };
        }),
      );
      recordMutation(before, after);
      return targets.length;
    },
    [recordMutation],
  );

  const revertPhotosToDisk = useCallback(
    (ids: string[]): number => {
      const idSet = new Set(ids);
      const cur = photosRef.current;
      const targets = cur.filter((p) => idSet.has(p.id) && p.dirty);
      if (!targets.length) return 0;
      const before: PhotoSnapshot[] = targets.map((p) => ({
        id: p.id,
        gps: p.gps ? { ...p.gps } : null,
        direction: p.direction,
      }));
      const after: PhotoSnapshot[] = targets.map((p) => ({
        id: p.id,
        gps: p.diskGps ? { ...p.diskGps } : null,
        direction: p.diskDirection,
      }));
      setPhotos((prev) =>
        prev.map((p) => {
          if (!idSet.has(p.id) || !p.dirty) return p;
          return {
            ...p,
            gps: p.diskGps ? { ...p.diskGps } : null,
            direction: p.diskDirection,
            dirty: false,
          };
        }),
      );
      recordMutation(before, after);
      return targets.length;
    },
    [recordMutation],
  );

  const removePhotosFromSession = useCallback((ids: string[]): number => {
    const idSet = new Set(ids);
    const cur = photosRef.current;
    const removedCount = cur.filter((p) => idSet.has(p.id)).length;
    if (removedCount === 0) return 0;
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
  }, []);

  const clearAllPhotos = useCallback(() => {
    setPhotos([]);
    setSelectedIds(new Set());
    setUndoStack([]);
    setRedoStack([]);
  }, []);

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
    unplacedOnly,
    setUnplacedOnly,
    importing,
    importProgress,
    importError,
    setImportError,
    dirtyCount,
    saveProgress,
    setSaveProgress,
    gpsClipboard,
    importFromPaths,
    loadDemoPhotos,
    selectPhoto,
    selectMany,
    clearSelection,
    placeIdsAt,
    movePhotos,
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
