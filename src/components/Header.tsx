import type { AppSettings, BaseMapMode } from "../lib/types";

type Props = {
  baseMap: BaseMapMode;
  onBaseMapChange: (mode: BaseMapMode) => void;
  dirtyCount: number;
  onSave: () => void;
  saving: boolean;
  onOpenFiles: () => void;
  onOpenFolder: () => void;
  onOpenGpx: () => void;
  onOpenAbsorb: () => void;
  settings: AppSettings;
  onSettingsChange: (patch: Partial<AppSettings>) => void;
  searchSlot: React.ReactNode;
  canUndo?: boolean;
  canRedo?: boolean;
  onUndo?: () => void;
  onRedo?: () => void;
  onOpenShortcutHelp?: () => void;
};

export function Header({
  baseMap,
  onBaseMapChange,
  dirtyCount,
  onSave,
  saving,
  onOpenFiles,
  onOpenFolder,
  onOpenGpx,
  onOpenAbsorb,
  settings,
  onSettingsChange,
  searchSlot,
  canUndo = false,
  canRedo = false,
  onUndo,
  onRedo,
  onOpenShortcutHelp,
}: Props) {
  return (
    <header className="pointer-events-none absolute inset-x-0 top-0 z-20 flex items-start justify-between gap-4 px-5 pt-4">
      <div className="pointer-events-auto pom-fade-up flex items-center gap-3">
        <div>
          <h1 className="text-[1.35rem] font-semibold tracking-tight text-[var(--pom-ink)]">
            PicturesOnMap
          </h1>
          <p className="text-xs text-[var(--pom-muted)]">
            사진을 지도에 놓고 GPS만 심는 도구
          </p>
        </div>
      </div>

      <div
        className="pointer-events-auto pom-fade-up flex flex-1 justify-center px-2"
        style={{ animationDelay: "60ms" }}
      >
        {searchSlot}
      </div>

      <div
        className="pointer-events-auto pom-fade-up flex flex-wrap items-center justify-end gap-2"
        style={{ animationDelay: "120ms" }}
      >
        <div className="flex overflow-hidden rounded-full border border-[var(--pom-line)] bg-white/90 shadow-[var(--pom-shadow)] backdrop-blur">
          <button
            type="button"
            onClick={onOpenFiles}
            className="px-3 py-2 text-sm text-[var(--pom-ink)] hover:bg-[var(--pom-accent-soft)]"
            title="파일 열기"
          >
            열기
          </button>
          <button
            type="button"
            onClick={onOpenFolder}
            className="border-l border-[var(--pom-line)] px-3 py-2 text-sm text-[var(--pom-ink)] hover:bg-[var(--pom-accent-soft)]"
            title="폴더 열기"
          >
            폴더
          </button>
          <button
            type="button"
            onClick={onOpenAbsorb}
            className="border-l border-[var(--pom-line)] px-3 py-2 text-sm text-[var(--pom-muted)] hover:bg-[var(--pom-accent-soft)] hover:text-[var(--pom-ink)]"
            title="스마트폰 GPS를 카메라 사진에 흡수"
          >
            위치흡수
          </button>
          <button
            type="button"
            onClick={onOpenGpx}
            className="border-l border-[var(--pom-line)] px-3 py-2 text-sm text-[var(--pom-muted)] hover:bg-[var(--pom-accent-soft)] hover:text-[var(--pom-ink)]"
            title="GPX 트랙 맞추기"
          >
            GPX
          </button>
        </div>

        <div className="flex rounded-full border border-[var(--pom-line)] bg-white/90 p-1 shadow-[var(--pom-shadow)] backdrop-blur">
          {(
            [
              ["map", "지도"],
              ["satellite", "위성"],
            ] as const
          ).map(([mode, label]) => {
            const active = baseMap === mode;
            return (
              <button
                key={mode}
                type="button"
                onClick={() => onBaseMapChange(mode)}
                className={`rounded-full px-3.5 py-1.5 text-sm transition ${
                  active
                    ? "bg-[var(--pom-accent)] text-white"
                    : "text-[var(--pom-ink)] hover:bg-[var(--pom-accent-soft)]"
                }`}
              >
                {label}
              </button>
            );
          })}
        </div>

        <label
          className={`inline-flex cursor-pointer items-center gap-1.5 rounded-full border px-3 py-2 text-xs shadow-[var(--pom-shadow)] backdrop-blur ${
            settings.showBreadcrumb
              ? "border-[var(--pom-accent)] bg-[var(--pom-accent-soft)] text-[var(--pom-accent-strong)]"
              : "border-[var(--pom-line)] bg-white/90 text-[var(--pom-muted)]"
          }`}
          title="촬영 시각 순으로 핀을 점선으로 연결"
        >
          <input
            type="checkbox"
            className="sr-only"
            checked={settings.showBreadcrumb}
            onChange={(e) =>
              onSettingsChange({ showBreadcrumb: e.target.checked })
            }
          />
          경로
        </label>

        <label
          className={`inline-flex cursor-pointer items-center gap-1.5 rounded-full border px-3 py-2 text-xs shadow-[var(--pom-shadow)] backdrop-blur ${
            settings.preserveMtime
              ? "border-[var(--pom-accent)] bg-[var(--pom-accent-soft)] text-[var(--pom-accent-strong)]"
              : "border-[var(--pom-line)] bg-white/90 text-[var(--pom-muted)]"
          }`}
          title="ExifTool -P: 저장 시 원본 파일 수정 시각 보존 (클라우드/NAS 정렬)"
        >
          <input
            type="checkbox"
            className="sr-only"
            checked={settings.preserveMtime}
            onChange={(e) =>
              onSettingsChange({ preserveMtime: e.target.checked })
            }
          />
          mtime 보존
        </label>

        <div className="flex items-center gap-0.5 rounded-full border border-[var(--pom-line)] bg-white/90 p-1 shadow-[var(--pom-shadow)] backdrop-blur">
          <button
            type="button"
            onClick={onUndo}
            disabled={!canUndo}
            className="grid h-7 w-7 place-items-center rounded-full text-[var(--pom-ink)] transition hover:bg-[var(--pom-accent-soft)] disabled:cursor-not-allowed disabled:opacity-30"
            title="실행 취소 (⌘Z)"
            aria-label="실행 취소"
          >
            <UndoIcon />
          </button>
          <button
            type="button"
            onClick={onRedo}
            disabled={!canRedo}
            className="grid h-7 w-7 place-items-center rounded-full text-[var(--pom-ink)] transition hover:bg-[var(--pom-accent-soft)] disabled:cursor-not-allowed disabled:opacity-30"
            title="다시 실행 (⇧⌘Z)"
            aria-label="다시 실행"
          >
            <RedoIcon />
          </button>
          <button
            type="button"
            onClick={onOpenShortcutHelp}
            className="grid h-7 w-7 place-items-center rounded-full text-xs font-bold text-[var(--pom-muted)] transition hover:bg-[var(--pom-accent-soft)] hover:text-[var(--pom-ink)]"
            title="단축키 안내 (?)"
            aria-label="단축키 안내"
          >
            ?
          </button>
        </div>

        <button
          type="button"
          onClick={onSave}
          disabled={dirtyCount === 0 || saving}
          className="inline-flex items-center gap-2 rounded-full border border-[var(--pom-line)] bg-white px-4 py-2 text-sm font-medium text-[var(--pom-ink)] shadow-[var(--pom-shadow)] transition enabled:hover:border-[var(--pom-accent)] enabled:hover:bg-[var(--pom-accent-soft)] disabled:cursor-not-allowed disabled:opacity-45"
        >
          <span>GPS 저장</span>
          {dirtyCount > 0 && (
            <span className="rounded-full bg-[var(--pom-accent)] px-2 py-0.5 text-[11px] font-semibold text-white">
              {dirtyCount}
            </span>
          )}
          <PinIcon />
        </button>
      </div>
    </header>
  );
}

function UndoIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M9 14 4 9l5-5" />
      <path d="M4 9h10.5a5.5 5.5 0 0 1 5.5 5.5v0a5.5 5.5 0 0 1-5.5 5.5H11" />
    </svg>
  );
}

function RedoIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="m15 14 5-5-5-5" />
      <path d="M20 9H9.5A5.5 5.5 0 0 0 4 14.5v0A5.5 5.5 0 0 0 9.5 20H13" />
    </svg>
  );
}

function PinIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden>
      <path
        d="M12 22s7-6.2 7-12a7 7 0 1 0-14 0c0 5.8 7 12 7 12Z"
        stroke="var(--pom-accent)"
        strokeWidth="2"
      />
      <circle cx="12" cy="10" r="2.5" fill="var(--pom-accent)" />
    </svg>
  );
}
