import { useCallback, useMemo, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import type { GpsPoint, Photo, SaveProgress, WriteResult } from "../lib/types";
import { importPhotos, isTauri, writeGpsBatch } from "../lib/tauriApi";

function demoThumb(seed: number): string {
  const colors = ["#2f9e9a", "#5b8def", "#c45c5c"];
  const c = colors[(seed - 1) % colors.length];
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="120" height="88"><rect fill="${c}" width="120" height="88"/><text x="60" y="52" text-anchor="middle" fill="white" font-size="22" font-family="sans-serif">${seed}</text></svg>`;
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}

function mergePhotos(existing: Photo[], incoming: Photo[]): Photo[] {
  const byPath = new Map(existing.map((p) => [p.path, p]));
  for (const photo of incoming) {
    const prev = byPath.get(photo.path);
    if (prev) {
      byPath.set(photo.path, {
        ...photo,
        id: prev.id,
        gps: prev.dirty ? prev.gps : photo.gps ?? prev.gps,
        direction: prev.dirty ? prev.direction : photo.direction ?? prev.direction,
        dirty: prev.dirty,
        fileHadGps: prev.fileHadGps || photo.fileHadGps,
      });
    } else {
      byPath.set(photo.path, photo);
    }
  }
  return Array.from(byPath.values());
}

export function usePhotos() {
  const [photos, setPhotos] = useState<Photo[]>([]);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [unplacedOnly, setUnplacedOnly] = useState(false);
  const [importing, setImporting] = useState(false);
  const [importProgress, setImportProgress] = useState<{
    done: number;
    total: number;
  } | null>(null);
  const [importError, setImportError] = useState<string | null>(null);
  const [saveProgress, setSaveProgress] = useState<SaveProgress | null>(null);
  const [gpsClipboard, setGpsClipboard] = useState<GpsPoint | null>(null);

  const visiblePhotos = useMemo(() => {
    if (!unplacedOnly) return photos;
    return photos.filter((p) => !p.gps);
  }, [photos, unplacedOnly]);

  /** Dirty place/move (has GPS) or dirty clear (no GPS but must write). */
  const dirtyCount = useMemo(
    () =>
      photos.filter(
        (p) => p.dirty && (p.gps != null || p.fileHadGps),
      ).length,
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

  const importFromPaths = useCallback(async (paths: string[]) => {
    if (!paths.length) return;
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

    try {
      const loaded = await importPhotos(paths);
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
  }, []);

  const loadDemoPhotos = useCallback(() => {
    const demo: Photo[] = [1, 2, 3].map((n) => ({
      id: `demo-${n}-${Date.now()}`,
      path: `/demo/photo-${n}.jpg`,
      name: `demo-${n}.jpg`,
      format: "jpg",
      gps: null,
      direction: null,
      dirty: false,
      fileHadGps: false,
      takenAt: null,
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
          const list = visiblePhotos;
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
    [visiblePhotos],
  );

  const selectMany = useCallback((ids: string[]) => {
    setSelectedIds(new Set(ids));
  }, []);

  const clearSelection = useCallback(() => setSelectedIds(new Set()), []);

  const placeSelectedAt = useCallback((gps: GpsPoint) => {
    setPhotos((prev) =>
      prev.map((p) =>
        selectedIds.has(p.id) ? { ...p, gps, dirty: true } : p,
      ),
    );
  }, [selectedIds]);

  const placeIdsAt = useCallback((ids: string[], gps: GpsPoint) => {
    const idSet = new Set(ids);
    setPhotos((prev) =>
      prev.map((p) => (idSet.has(p.id) ? { ...p, gps, dirty: true } : p)),
    );
  }, []);

  const applyGpsMap = useCallback(
    (updates: Record<string, GpsPoint>) => {
      setPhotos((prev) =>
        prev.map((p) =>
          updates[p.id]
            ? { ...p, gps: updates[p.id], dirty: true }
            : p,
        ),
      );
    },
    [],
  );

  const clearLocationForIds = useCallback((ids: string[]) => {
    const idSet = new Set(ids);
    setPhotos((prev) =>
      prev.map((p) => {
        if (!idSet.has(p.id) || !p.gps) return p;
        // Session-only place → just drop dirty. File GPS → must persist clear.
        const dirty = p.fileHadGps;
        return { ...p, gps: null, direction: null, dirty };
      }),
    );
  }, []);

  const setDirectionForId = useCallback((id: string, direction: number) => {
    const d = ((direction % 360) + 360) % 360;
    setPhotos((prev) =>
      prev.map((p) =>
        p.id === id && p.gps ? { ...p, direction: d, dirty: true } : p,
      ),
    );
  }, []);

  const copyGpsFromSelection = useCallback(
    (targetId?: string): GpsPoint | null => {
      let tagged: Photo | undefined;
      if (targetId) {
        tagged = photos.find((p) => p.id === targetId && p.gps);
      }
      if (!tagged) {
        tagged = photos.find((p) => selectedIds.has(p.id) && p.gps);
      }
      if (!tagged?.gps) return null;
      setGpsClipboard({ ...tagged.gps });
      return tagged.gps;
    },
    [photos, selectedIds],
  );

  const pasteGpsToSelection = useCallback((): number => {
    if (!gpsClipboard || selectedIds.size === 0) return 0;
    const n = selectedIds.size;
    const clip = { ...gpsClipboard };
    setPhotos((prev) =>
      prev.map((p) =>
        selectedIds.has(p.id) ? { ...p, gps: clip, dirty: true } : p,
      ),
    );
    return n;
  }, [gpsClipboard, selectedIds]);

  const saveDirtyGps = useCallback(
    async (preserveMtime = true) => {
      const targets = photos.filter(
        (p) => p.dirty && (p.gps != null || p.fileHadGps),
      );
      if (!targets.length) return;

      setSaveProgress({
        total: targets.length,
        done: 0,
        results: [],
        running: true,
      });

      const chunkSize = 25;
      const allResults: WriteResult[] = [];
      for (let i = 0; i < targets.length; i += chunkSize) {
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

      const okPaths = new Set(allResults.filter((r) => r.ok).map((r) => r.path));
      setPhotos((prev) =>
        prev.map((p) =>
          okPaths.has(p.path)
            ? { ...p, dirty: false, fileHadGps: !!p.gps }
            : p,
        ),
      );
      setSaveProgress({
        total: targets.length,
        done: targets.length,
        results: allResults,
        running: false,
      });
    },
    [photos],
  );

  return {
    photos,
    visiblePhotos,
    placedPhotos,
    selectedIds,
    selectedPhotos,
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
    placeSelectedAt,
    placeIdsAt,
    applyGpsMap,
    clearLocationForIds,
    setDirectionForId,
    copyGpsFromSelection,
    pasteGpsToSelection,
    saveDirtyGps,
  };
}
