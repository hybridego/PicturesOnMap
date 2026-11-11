export type GpsPoint = {
  lat: number;
  lon: number;
};

export type Photo = {
  id: string;
  path: string;
  name: string;
  format: string;
  gps: GpsPoint | null;
  /** Compass bearing degrees 0–360 (True), optional */
  direction: number | null;
  /** Session change not yet written to disk (place, move, or clear) */
  dirty: boolean;
  /** Had GPS tags on disk at import — clearing must persist via ExifTool */
  fileHadGps: boolean;
  takenAt: string | null;
  takenOffset: string | null;
  thumbUrl: string | null;
  thumbError: string | null;
};

export type PhotoDto = {
  id: string;
  path: string;
  name: string;
  format: string;
  gps: GpsPoint | null;
  takenAt: string | null;
  takenOffset?: string | null;
  orientation?: number | null;
  direction?: number | null;
  thumbPath: string | null;
  thumbError: string | null;
};

export type WriteResult = {
  path: string;
  ok: boolean;
  error: string | null;
};

export type BaseMapMode = "map" | "satellite";

export type SaveProgress = {
  total: number;
  done: number;
  results: WriteResult[];
  running: boolean;
};

export type GpxTrack = {
  name: string | null;
  points: Array<{ lat: number; lon: number; timeUnix: number | null }>;
  pointCount: number;
  timedCount: number;
  startUnix: number | null;
  endUnix: number | null;
};

export type MatchOptions = {
  defaultOffsetMinutes: number;
  clockShiftSeconds: number;
  maxGapSeconds: number;
};

export type MatchSuggestion = {
  photoId: string;
  gps: GpsPoint | null;
  matched: boolean;
  message: string | null;
  method?: string | null;
  deltaSeconds?: number | null;
};

export type AbsorbMode = "nearest" | "interpolate";

export type AbsorbProposal = {
  photoId: string;
  photoName: string;
  takenAt: string | null;
  gps: GpsPoint;
  mode: AbsorbMode;
  message: string;
  donorIds: string[];
};

export type AppSettings = {
  /** ExifTool -P — preserve file mtime on write (default true) */
  preserveMtime: boolean;
  showBreadcrumb: boolean;
  absorbWindowMinutes: number;
};
