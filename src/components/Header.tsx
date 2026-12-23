import { memo } from "react";
import { isTauri } from "../lib/tauriApi";
import type { AppSettings } from "../lib/types";
import { InspectorIcon } from "./Icons";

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
  rightPanelOpen?: boolean;
  onToggleRightPanel?: () => void;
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
  rightPanelOpen = false,
  onToggleRightPanel,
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
      className="pom-lr-bar pointer-events-auto relative z-30 flex min-h-[42px] shrink-0 flex-wrap items-center gap-x-2 gap-y-1.5 border-b border-[var(--pom-seam)] px-2.5 py-1 lg:px-3"
    >
      {/* Adobe Lightroom Classic Identity Plate + Active Map Module Plate */}
      <div
        data-testid="pom-brand"
        className="flex shrink-0 items-center gap-2 pr-1 select-none"
      >
        <div className="flex items-center gap-1.5">
          <img
            src="/pictures-on-map.svg"
            width="24"
            height="24"
            alt=""
            className="rounded-[3px]"
          />
          <h1 className="whitespace-nowrap text-[13px] font-semibold leading-none tracking-[-0.015em] text-[var(--pom-ink-strong)]">
            PicturesOnMap
          </h1>
        </div>
        <span className="h-3.5 w-px bg-[#1a1a1a] shadow-[1px_0_0_rgba(255,255,255,0.08)]" aria-hidden />
        <span className="relative hidden h-[34px] items-center whitespace-nowrap px-1 text-[12px] font-semibold tracking-[0.01em] text-[var(--pom-ink-strong)] sm:inline-flex">
          지도
          <span
            aria-hidden
            className="absolute bottom-[-4px] left-0 right-0 h-[2px] bg-[var(--pom-map-accent)]"
          />
        </span>
        {!desktop && (
          <span className="whitespace-nowrap rounded-[2px] border border-[#181818] bg-[#242424] px-1.5 py-0.5 text-[10.5px] font-medium leading-none text-[var(--pom-map-accent-bright)]">
            미리보기
          </span>
        )}
      </div>

      {/* Recessed dark Lightroom Address & Coordinate Search */}
      <div className="min-w-[136px] flex-1 max-w-[260px]">{searchSlot}</div>

      {/* Right-aligned beveled Lightroom desktop toolbars */}
      <div className="ml-auto flex shrink-0 flex-wrap items-center justify-end gap-1.5 lg:flex-nowrap lg:gap-2">
        {/* Import & Geotag tools */}
        <div className="flex h-[26px] items-stretch overflow-hidden rounded-[3px] border border-[#191919] bg-[#3d3d3d] shadow-[inset_0_1px_0_rgba(255,255,255,0.08)] divide-x divide-[#1c1c1c] [&_button:disabled]:opacity-42">
          <button
            type="button"
            disabled={!desktop || importing}
            onClick={onOpenFiles}
            className="whitespace-nowrap bg-gradient-to-b from-[#474747] to-[#3a3a3a] px-2 text-[11.5px] font-medium text-[var(--pom-ink)] transition enabled:hover:from-[#535353] enabled:hover:to-[#454545] enabled:hover:text-[var(--pom-ink-strong)] active:bg-[#262626] lg:px-2.5"
            title={desktop ? "파일 열기" : desktopHint}
          >
            열기
          </button>
          <button
            type="button"
            disabled={!desktop || importing}
            onClick={onOpenFolder}
            className="whitespace-nowrap bg-gradient-to-b from-[#474747] to-[#3a3a3a] px-2 text-[11.5px] font-medium text-[var(--pom-ink)] transition enabled:hover:from-[#535353] enabled:hover:to-[#454545] enabled:hover:text-[var(--pom-ink-strong)] active:bg-[#262626] lg:px-2.5"
            title={desktop ? "폴더 열기" : desktopHint}
          >
            폴더
          </button>
          <button
            type="button"
            onClick={onOpenAbsorb}
            className="whitespace-nowrap bg-gradient-to-b from-[#474747] to-[#3a3a3a] px-2 text-[11.5px] text-[var(--pom-ink)] transition hover:from-[#535353] hover:to-[#454545] hover:text-[var(--pom-ink-strong)] active:bg-[#262626] lg:px-2.5"
            title="스마트폰 GPS를 카메라 사진에 흡수"
          >
            위치흡수
          </button>
          <button
            type="button"
            disabled={!desktop || importing}
            onClick={onOpenGpx}
            aria-pressed={gpxActive}
            className={`whitespace-nowrap px-2 text-[11.5px] transition lg:px-2.5 ${
              gpxActive
                ? "bg-[#232323] font-semibold text-[var(--pom-link)] shadow-[inset_0_1px_2px_rgba(0,0,0,0.6)]"
                : "bg-gradient-to-b from-[#474747] to-[#3a3a3a] text-[var(--pom-ink)] enabled:hover:from-[#535353] enabled:hover:to-[#454545] enabled:hover:text-[var(--pom-ink-strong)]"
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
          className={`inline-flex h-[26px] items-center gap-1.5 whitespace-nowrap rounded-[3px] border px-2 text-[11.5px] transition lg:px-2.5 ${
            settings.preserveMtime
              ? "border-[#191919] bg-gradient-to-b from-[#464646] to-[#393939] font-medium text-[var(--pom-ink)] shadow-[inset_0_1px_0_rgba(255,255,255,0.08)] hover:from-[#525252] hover:to-[#444444]"
              : "border-[#1b1b1b] bg-[#252525] text-[var(--pom-subtle)] shadow-[inset_0_1px_2px_rgba(0,0,0,0.45)] hover:text-[var(--pom-muted)]"
          }`}
          title="ExifTool -P: 저장 시 원본 파일 수정 시각 보존 (클라우드/NAS 정렬)"
        >
          <span
            className={`h-1.5 w-1.5 rounded-full transition ${
              settings.preserveMtime
                ? "bg-[var(--pom-success)]"
                : "bg-[#666666]"
            }`}
            aria-hidden
          />
          수정 시각 보존
        </button>

        {/* Undo / Redo / Shortcut Help / Right Metadata Panel toggle */}
        <div className="flex h-[26px] items-stretch overflow-hidden rounded-[3px] border border-[#191919] bg-[#3d3d3d] shadow-[inset_0_1px_0_rgba(255,255,255,0.08)] divide-x divide-[#1c1c1c]">
          <button
            type="button"
            onClick={onUndo}
            disabled={!canUndo}
            className="grid w-[26px] place-items-center bg-gradient-to-b from-[#474747] to-[#3a3a3a] text-[var(--pom-ink)] transition enabled:hover:from-[#535353] enabled:hover:to-[#454545] enabled:hover:text-[var(--pom-ink-strong)] disabled:cursor-not-allowed disabled:opacity-30 lg:w-[27px]"
            title="실행 취소 (⌘Z)"
            aria-label="실행 취소"
          >
            <UndoIcon />
          </button>
          <button
            type="button"
            onClick={onRedo}
            disabled={!canRedo}
            className="grid w-[26px] place-items-center bg-gradient-to-b from-[#474747] to-[#3a3a3a] text-[var(--pom-ink)] transition enabled:hover:from-[#535353] enabled:hover:to-[#454545] enabled:hover:text-[var(--pom-ink-strong)] disabled:cursor-not-allowed disabled:opacity-30 lg:w-[27px]"
            title="다시 실행 (⇧⌘Z)"
            aria-label="다시 실행"
          >
            <RedoIcon />
          </button>
          <button
            type="button"
            onClick={onOpenShortcutHelp}
            className="grid w-[26px] place-items-center bg-gradient-to-b from-[#474747] to-[#3a3a3a] text-[11.5px] font-semibold text-[var(--pom-muted)] transition hover:from-[#535353] hover:to-[#454545] hover:text-[var(--pom-ink-strong)] lg:w-[27px]"
            title="단축키 안내 (?)"
            aria-label="단축키 안내"
          >
            ?
          </button>
          {onToggleRightPanel && (
            <button
              type="button"
              data-testid="pom-toggle-inspector"
              aria-pressed={rightPanelOpen}
              onClick={onToggleRightPanel}
              className={`grid w-[26px] place-items-center transition lg:w-[27px] ${
                rightPanelOpen
                  ? "bg-[#232323] text-[var(--pom-ink-strong)] shadow-[inset_0_1px_2px_rgba(0,0,0,0.6)]"
                  : "bg-gradient-to-b from-[#474747] to-[#3a3a3a] text-[var(--pom-muted)] hover:from-[#535353] hover:to-[#454545] hover:text-[var(--pom-ink-strong)]"
              }`}
              title="메타데이터 패널 열기/닫기 (F8)"
              aria-label="메타데이터 패널 토글"
            >
              <InspectorIcon size={13} />
            </button>
          )}
        </div>

        {/* Primary CTA — Adobe Spectrum Blue */}
        <button
          type="button"
          onClick={onSave}
          disabled={!canSave}
          className={`inline-flex h-[26px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-[3px] border px-2.5 text-[11.5px] font-semibold transition lg:px-3 ${
            canSave
              ? "pom-primary border-[#0f488f]"
              : "cursor-not-allowed border-[#1b1b1b] bg-[#2a2a2a] text-[var(--pom-subtle)]"
          }`}
          title={saveTitle}
        >
          <span>GPS 저장</span>
          {dirtyCount > 0 && (
            <span
              className={`rounded-[2px] px-1.5 py-0.5 text-[10px] font-semibold tabular-nums leading-none ${
                canSave
                  ? "bg-black/30 text-white"
                  : "bg-[#3a3a3a] text-[var(--pom-muted)]"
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
    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" aria-hidden>
      <path
        d="M4 3h12l5 5v13H3V3h1Zm3 0v7h9V3M7 21v-7h10v7"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinejoin="round"
      />
    </svg>
  );
}
