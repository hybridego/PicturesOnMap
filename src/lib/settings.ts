import type { AppSettings } from "./types";

const KEY = "pom.settings.v1";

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
  localStorage.setItem(KEY, JSON.stringify(settings));
}
