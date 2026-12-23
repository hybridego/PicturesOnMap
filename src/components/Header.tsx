import { memo } from "react";
import { isTauri } from "../lib/tauriApi";
import type { AppSettings } from "../lib/types";

type Props = {
  dirtyCount: number;
  onSave: () => void;
  saving: boolean;
  importing: boolean;
  backendOk: boolean | null;
  onOpenFiles: () => void;
  onOpenFolder: () => void;
  onOpenGpx: () => void;
  onOpenAbsorb: () => void;
  gpxActive?: boolean;
  settings: AppSettings;
  onSettingsChange: (patch: Partial<AppSettings>) => void;
  searchSlot: React.ReactNode;
  canUndo?: boolean;
  canRedo?: boolean;
  onUndo?: () => void;
  onRedo?: () => void;
  onOpenShortcutHelp?: () => void;
};

export const Header = memo(function Header({
  dirtyCount,
  onSave,
  saving,
  importing,
  backendOk,
  onOpenFiles,
  onOpenFolder,
  onOpenGpx,
  onOpenAbsorb,
  gpxActive = false,
  settings,
  onSettingsChange,
  searchSlot,
  canUndo = false,
  canRedo = false,
  onUndo,
  onRedo,
  onOpenShortcutHelp,
}: Props) {
  const desktop = isTauri();
  const canSave = desktop && dirtyCount > 0 && !saving && !importing && backendOk === true;
  const desktopHint = "데스크톱 앱에서 사용할 수 있습니다";

  let saveTitle = "저장할 위치 변경이 없습니다";
  if (!desktop) saveTitle = desktopHint;
  else if (backendOk === false) saveTitle = "ExifTool을 설치한 뒤 다시 실행하세요";
  else if (saving) saveTitle = "저장 중…";
  else if (importing) saveTitle = "사진을 가져오는 중…";
  else if (canSave) saveTitle = `변경된 사진 ${dirtyCount}장에 저장 (⌘S)`;

  return (
    <header
      data-testid="pom-header"
      className="pointer-events-auto relative z-30 flex min-h-[42px] shrink-0 flex-wrap items-center gap-x-2 gap-y-1.5 border-b border-[var(--pom-seam)] bg-[var(--pom-surface-elev)] px-2.5 py-1.5 shadow-[inset_0_1px_0_var(--pom-line-subtle)] lg:px-3"
    >
      {/* Lightroom Classic Identity Plate + Module Indicator */}
      <div
        data-testid="pom-brand"
        className="flex shrink-0 items-center gap-2 pr-0.5 select-none"
      >
        <img src="/pictures-on-map.svg" width="26" height="26" alt="" />
        <h1 className="whitespace-nowrap text-[13px] font-semibold leading-none tracking-[-0.015em] text-[var(--pom-ink-strong)]">
          PicturesOnMap
        </h1>
        {!desktop && (
          <span className="whitespace-nowrap border-l border-[var(--pom-line)] pl-2 text-[11px] text-[var(--pom-map-accent-bright)]">
            미리보기
          </span>
        )}
      </div>

      {/* Recessed dark Lightroom Address Search */}
      <div className="min-w-[136px] flex-1 max-w-[260px]">{searchSlot}</div>

      {/* Right-aligned compact desktop toolbars */}
      <div className="ml-auto flex shrink-0 flex-wrap items-center justify-end gap-1.5 lg:flex-nowrap lg:gap-2">
        {/* Import & Geotag tools */}
        <div className="flex h-[28px] items-stretch overflow-hidden [&_button:disabled]:opacity-45 rounded-[4px] border border-[var(--pom-line)] bg-[var(--pom-control)] divide-x divide-[var(--pom-seam)]">
          <button
            type="button"
            disabled={!desktop || importing}
            onClick={onOpenFiles}
            className="whitespace-nowrap px-2 text-[12px] font-medium text-[var(--pom-ink)] transition hover:bg-[var(--pom-control-hover)] hover:text-[var(--pom-ink-strong)] lg:px-2.5"
            title={desktop ? "파일 열기" : desktopHint}
          >
            열기
          </button>
          <button
            type="button"
            disabled={!desktop || importing}
            onClick={onOpenFolder}
            className="whitespace-nowrap px-2 text-[12px] font-medium text-[var(--pom-ink)] transition hover:bg-[var(--pom-control-hover)] hover:text-[var(--pom-ink-strong)] lg:px-2.5"
            title={desktop ? "폴더 열기" : desktopHint}
          >
            폴더
          </button>
          <button
            type="button"
            onClick={onOpenAbsorb}
            className="whitespace-nowrap px-2 text-[12px] text-[var(--pom-muted)] transition hover:bg-[var(--pom-control-hover)] hover:text-[var(--pom-ink-strong)] lg:px-2.5"
            title="스마트폰 GPS를 카메라 사진에 흡수"
          >
            위치흡수
          </button>
          <button
            type="button"
            disabled={!desktop || importing}
            onClick={onOpenGpx}
            aria-pressed={gpxActive}
            className={`whitespace-nowrap px-2 text-[12px] transition lg:px-2.5 ${
              gpxActive
                ? "bg-[var(--pom-accent-soft)] font-medium text-[var(--pom-accent-strong)]"
                : "text-[var(--pom-muted)] hover:bg-[var(--pom-control-hover)] hover:text-[var(--pom-ink-strong)]"
            }`}
            title={desktop ? "GPX 트랙 맞추기" : desktopHint}
          >
            GPX
          </button>
        </div>

        {/* Preserve file mtime switch */}
        <button
          type="button"
          role="switch"
          aria-checked={settings.preserveMtime}
          onClick={() =>
            onSettingsChange({ preserveMtime: !settings.preserveMtime })
          }
          className={`inline-flex h-[28px] items-center gap-1.5 whitespace-nowrap rounded-[4px] border px-2 text-[11.5px] transition lg:px-2.5 ${
            settings.preserveMtime
              ? "border-[var(--pom-line)] bg-[var(--pom-control)] font-medium text-[var(--pom-ink)] hover:bg-[var(--pom-control-hover)]"
              : "border-[var(--pom-line)]/70 bg-transparent text-[var(--pom-subtle)] hover:bg-[var(--pom-control)] hover:text-[var(--pom-muted)]"
          }`}
          title="ExifTool -P: 저장 시 원본 파일 수정 시각 보존 (클라우드/NAS 정렬)"
        >
          <span
            className={`h-1.5 w-1.5 rounded-full transition ${
              settings.preserveMtime
                ? "bg-[var(--pom-success)]"
                : "bg-[var(--pom-subtle)]/50"
            }`}
            aria-hidden
          />
          수정 시각 보존
        </button>

        {/* Undo / Redo / Shortcut Help */}
        <div className="flex h-[28px] items-stretch overflow-hidden rounded-[4px] border border-[var(--pom-line)] bg-[var(--pom-control)] divide-x divide-[var(--pom-seam)]">
          <button
            type="button"
            onClick={onUndo}
            disabled={!canUndo}
            className="grid w-[26px] place-items-center text-[var(--pom-ink)] transition enabled:hover:bg-[var(--pom-control-hover)] enabled:hover:text-[var(--pom-ink-strong)] disabled:cursor-not-allowed disabled:opacity-30 lg:w-[28px]"
            title="실행 취소 (⌘Z)"
            aria-label="실행 취소"
          >
            <UndoIcon />
          </button>
          <button
            type="button"
            onClick={onRedo}
            disabled={!canRedo}
            className="grid w-[26px] place-items-center text-[var(--pom-ink)] transition enabled:hover:bg-[var(--pom-control-hover)] enabled:hover:text-[var(--pom-ink-strong)] disabled:cursor-not-allowed disabled:opacity-30 lg:w-[28px]"
            title="다시 실행 (⇧⌘Z)"
            aria-label="다시 실행"
          >
            <RedoIcon />
          </button>
          <button
            type="button"
            onClick={onOpenShortcutHelp}
            className="grid w-[26px] place-items-center text-[12px] font-semibold text-[var(--pom-muted)] transition hover:bg-[var(--pom-control-hover)] hover:text-[var(--pom-ink-strong)] lg:w-[28px]"
            title="단축키 안내 (?)"
            aria-label="단축키 안내"
          >
            ?
          </button>
        </div>

        {/* Primary CTA — Adobe Spectrum Blue */}
        <button
          type="button"
          onClick={onSave}
          disabled={!canSave}
          className={`inline-flex h-[28px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-[4px] border px-2.5 text-[12px] font-semibold transition lg:px-3 ${
            canSave
              ? "pom-primary border-[var(--pom-accent-strong)]/50"
              : "cursor-not-allowed border-[var(--pom-line)] bg-[var(--pom-surface)] text-[var(--pom-subtle)]"
          }`}
          title={saveTitle}
        >
          <span>GPS 저장</span>
          {dirtyCount > 0 && (
            <span
              className={`rounded-[3px] px-1.5 py-0.5 text-[10.5px] font-semibold tabular-nums leading-none ${
                canSave
                  ? "bg-black/28 text-white"
                  : "bg-[var(--pom-control)] text-[var(--pom-muted)]"
              }`}
            >
              {dirtyCount}
            </span>
          )}
          <SaveIcon />
        </button>
      </div>
    </header>
  );
});

function UndoIcon() {
  return (
    <svg
      width="13"
      height="13"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.1"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      <path d="M9 14 4 9l5-5" />
      <path d="M4 9h10.5a5.5 5.5 0 0 1 5.5 5.5v0a5.5 5.5 0 0 1-5.5 5.5H11" />
    </svg>
  );
}

function RedoIcon() {
  return (
    <svg
      width="13"
      height="13"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.1"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      <path d="m15 14 5-5-5-5" />
      <path d="M20 9H9.5A5.5 5.5 0 0 0 4 14.5v0A5.5 5.5 0 0 0 9.5 20H13" />
    </svg>
  );
}

function SaveIcon() {
  return (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" aria-hidden>
      <path
        d="M4 3h12l5 5v13H3V3h1Zm3 0v7h9V3M7 21v-7h10v7"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinejoin="round"
      />
    </svg>
  );
}
