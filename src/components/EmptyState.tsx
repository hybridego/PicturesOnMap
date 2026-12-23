import { isTauri } from "../lib/tauriApi";

type Props = {
  onOpenFiles: () => void;
  onOpenFolder: () => void;
  onLoadSamples: () => void;
  importing: boolean;
  importProgress?: { done: number; total: number } | null;
  trackOpen: boolean;
  rightPanelOpen?: boolean;
};

export function EmptyState({
  onOpenFiles,
  onOpenFolder,
  onLoadSamples,
  importing,
  importProgress,
  trackOpen,
  rightPanelOpen = false,
}: Props) {
  const desktop = isTauri();
  return (
    <div
      data-testid="pom-empty-state"
      className={`pointer-events-none absolute inset-y-0 z-10 flex items-center justify-center p-4 ${
        trackOpen ? "left-[308px]" : "left-0"
      } ${rightPanelOpen ? "right-[264px]" : "right-0"}`}
    >
      <div className="pointer-events-auto pom-fade-up pom-scroll max-h-full w-full max-w-[396px] overflow-y-auto rounded-[4px] border border-[#161616] bg-[var(--pom-surface)] text-center shadow-[var(--pom-shadow-lg)] ring-1 ring-inset ring-white/8">
        <div className="pom-lr-bar border-b border-[var(--pom-seam)] px-5 py-2.5 text-left">
          <h2 className="text-[13px] font-semibold tracking-tight text-[var(--pom-ink-strong)]">
            사진을 지도에 놓아 보세요
          </h2>
        </div>
        <div className="px-6 py-5">
          <p className="text-[12.5px] leading-relaxed text-[var(--pom-ink)]">
            {desktop
              ? "사진이나 폴더를 이 창에 끌어다 놓으세요."
              : "샘플 사진을 필름스트립에서 지도로 끌어다 놓으세요."}
            <br />
            {desktop
              ? "GPS 저장을 눌러야 원본에 위치가 기록됩니다."
              : "파일 열기와 GPS 저장은 데스크톱 앱에서 지원합니다."}
          </p>
          {importing ? (
            <div
              className="mt-4 text-[12.5px] tabular-nums text-[var(--pom-ink)]"
              role="status"
            >
              사진을 가져오는 중…
              {importProgress && importProgress.total > 0 && (
                <>
                  {` ${importProgress.done} / ${importProgress.total}`}
                  <progress
                    className="pom-progress mt-2 block w-full"
                    max={importProgress.total}
                    value={importProgress.done}
                  />
                </>
              )}
            </div>
          ) : (
            <div className="mt-5 flex items-center justify-center gap-2">
              {desktop && (
                <>
                  <button
                    type="button"
                    onClick={onOpenFiles}
                    className="pom-primary h-[30px] border border-[#0f488f] px-4 text-[12.5px]"
                  >
                    파일 열기
                  </button>
                  <button
                    type="button"
                    onClick={onOpenFolder}
                    className="pom-lr-btn h-[30px] rounded-[3px] px-3.5 text-[12.5px] font-medium"
                  >
                    폴더 열기
                  </button>
                </>
              )}
              <button
                type="button"
                onClick={onLoadSamples}
                className={
                  desktop
                    ? "h-[30px] rounded-[3px] px-2.5 text-[12px] font-medium text-[var(--pom-link)] transition hover:bg-[var(--pom-accent-soft)]"
                    : "pom-primary h-[30px] border border-[#0f488f] px-4 text-[12.5px]"
                }
              >
                샘플 불러오기
              </button>
            </div>
          )}
          {desktop && (
            <p className="mt-4 text-[11px] font-medium tracking-wide text-[var(--pom-subtle)]">
              JPEG · PNG · HEIC · HEIF
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
