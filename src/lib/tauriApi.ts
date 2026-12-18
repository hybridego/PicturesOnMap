import { convertFileSrc, invoke } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import { parseWallClock } from "./time";
import type {
  GpxTrack,
  MatchOptions,
  MatchSuggestion,
  Photo,
  PhotoDto,
  WriteResult,
} from "./types";

function fromDto(dto: PhotoDto): Photo {
  const diskGps = dto.gps ? { ...dto.gps } : null;
  const diskDirection = dto.direction ?? null;
  return {
    id: dto.id,
    path: dto.path,
    name: dto.name,
    format: dto.format,
    gps: dto.gps ? { ...dto.gps } : null,
    direction: diskDirection,
    diskGps,
    diskDirection,
    dirty: false,
    takenAt: dto.takenAt,
    takenAtSec: parseWallClock(dto.takenAt),
    takenOffset: dto.takenOffset ?? null,
    thumbUrl: dto.thumbPath
      ? isTauri()
        ? convertFileSrc(dto.thumbPath)
        : dto.thumbPath
      : null,
    thumbError: dto.thumbError,
  };
}

export async function checkBackend(): Promise<{
  exiftool: boolean;
  exiftoolVersion?: string;
  version: string;
}> {
  return invoke("check_backend");
}

export async function importPhotos(paths: string[]): Promise<Photo[]> {
  const rows = await invoke<PhotoDto[]>("import_photos", { paths });
  return rows.map(fromDto);
}

export async function pickPhotosOrFolder(): Promise<string[] | null> {
  const selected = await open({
    multiple: true,
    directory: false,
    title: "사진 열기",
    filters: [
      {
        name: "Images",
        extensions: ["jpg", "jpeg", "png", "heic", "heif"],
      },
    ],
  });
  if (selected === null) return null;
  return Array.isArray(selected) ? selected : [selected];
}

export async function pickFolder(): Promise<string[] | null> {
  const selected = await open({
    directory: true,
    multiple: false,
    title: "폴더 열기",
  });
  if (selected === null) return null;
  return Array.isArray(selected) ? selected : [selected];
}

export async function pickGpx(): Promise<string | null> {
  const selected = await open({
    multiple: false,
    directory: false,
    title: "GPX 불러오기",
    filters: [{ name: "GPX", extensions: ["gpx"] }],
  });
  if (!selected || Array.isArray(selected)) return null;
  return selected;
}

export async function writeGpsBatch(
  items: Array<{
    path: string;
    clear?: boolean;
    directionOnly?: boolean;
    lat?: number | null;
    lon?: number | null;
    direction?: number | null;
  }>,
  preserveMtime = true,
): Promise<WriteResult[]> {
  return invoke("write_gps_batch", {
    items: items.map((i) => ({
      path: i.path,
      clear: !!i.clear,
      directionOnly: !!i.directionOnly,
      lat: i.clear ? null : i.lat,
      lon: i.clear ? null : i.lon,
      direction: i.clear ? null : (i.direction ?? null),
    })),
    preserveMtime,
  });
}

export async function loadGpxTrack(path: string): Promise<GpxTrack> {
  return invoke("load_gpx_track", { path });
}

export async function matchGpx(
  track: GpxTrack,
  photos: Array<{
    photoId: string;
    takenAt: string | null;
    takenOffset?: string | null;
  }>,
  options: MatchOptions,
): Promise<MatchSuggestion[]> {
  if (track.trackId) {
    return invoke("match_gpx", {
      trackId: track.trackId,
      photos,
      options,
    });
  }
  return invoke("match_gpx", {
    track,
    photos,
    options,
  });
}

export async function previewPath(path: string): Promise<string> {
  return invoke("preview_path", { path });
}

export async function prepareSamples(): Promise<string> {
  return invoke("prepare_samples");
}

/** Asset URL for high-res preview in Tauri webview. */
export function photoSrc(path: string): string {
  try {
    if (isTauri()) return convertFileSrc(path);
  } catch {
    /* fall through */
  }
  return path.startsWith("file://") ? path : `file://${path}`;
}

export function isTauri(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}
