import type { AppSettings } from "./types";

const KEY = "pom.settings.v1";
const FILMSTRIP_HEIGHT_KEY = "pom.filmstripThumbHeight.v1";

export const MIN_FILMSTRIP_THUMB_HEIGHT = 52;
export const DEFAULT_FILMSTRIP_THUMB_HEIGHT = 88;
export const MAX_FILMSTRIP_THUMB_HEIGHT = 168;

export const DEFAULT_SETTINGS: AppSettings = {
  preserveMtime: true,
  showBreadcrumb: false,
  absorbWindowMinutes: 5,
  filmstripSort: "taken",
};

export function loadSettings(): AppSettings {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return { ...DEFAULT_SETTINGS };
    const parsed = JSON.parse(raw) as Partial<AppSettings>;
    return {
      preserveMtime: parsed.preserveMtime ?? true,
      showBreadcrumb: parsed.showBreadcrumb ?? false,
      absorbWindowMinutes:
        typeof parsed.absorbWindowMinutes === "number"
          ? parsed.absorbWindowMinutes
          : 5,
      filmstripSort: parsed.filmstripSort === "name" ? "name" : "taken",
    };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function saveSettings(settings: AppSettings) {
  try {
    localStorage.setItem(KEY, JSON.stringify(settings));
  } catch {
    // The current session remains usable if persistent storage is unavailable.
  }
}

function clampFilmstripThumbHeight(height: number): number {
  if (!Number.isFinite(height)) return DEFAULT_FILMSTRIP_THUMB_HEIGHT;
  return Math.min(
    MAX_FILMSTRIP_THUMB_HEIGHT,
    Math.max(MIN_FILMSTRIP_THUMB_HEIGHT, Math.round(height)),
  );
}

export function loadFilmstripThumbHeight(): number {
  try {
    const raw = localStorage.getItem(FILMSTRIP_HEIGHT_KEY);
    if (raw === null || raw.trim() === "") {
      return DEFAULT_FILMSTRIP_THUMB_HEIGHT;
    }
    return clampFilmstripThumbHeight(Number(raw));
  } catch {
    return DEFAULT_FILMSTRIP_THUMB_HEIGHT;
  }
}

export function saveFilmstripThumbHeight(height: number): void {
  try {
    const clamped = clampFilmstripThumbHeight(height);
    localStorage.setItem(FILMSTRIP_HEIGHT_KEY, String(clamped));
  } catch {
    /* ignore storage errors */
  }
}
