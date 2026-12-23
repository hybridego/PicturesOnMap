import { isTauri } from "../lib/tauriApi";

type Props = {
  onOpenFiles: () => void;
  onOpenFolder: () => void;
  onLoadSamples: () => void;
  importing: boolean;
  importProgress?: { done: number; total: number } | null;
  trackOpen: boolean;
};

export function EmptyState({
  onOpenFiles,
  onOpenFolder,
  onLoadSamples,
  importing,
  importProgress,
  trackOpen,
}: Props) {
  const desktop = isTauri();
  return (
    <div
      data-testid="pom-empty-state"
      className={`pointer-events-none absolute inset-y-0 right-0 z-10 flex items-center justify-center p-4 ${trackOpen ? "left-[308px]" : "left-0"}`}
    >
      <div className="pointer-events-auto pom-fade-up pom-scroll max-h-full w-full max-w-[408px] overflow-y-auto rounded-[10px] bg-[var(--pom-surface)] p-6 text-center shadow-[var(--pom-shadow-lg)]">
        <h2 className="text-[20px] font-semibold tracking-tight text-[var(--pom-ink-strong)]">
          사진을 지도에 놓아 보세요
        </h2>
        <p className="mt-2 text-[13px] leading-relaxed text-[var(--pom-ink)]">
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
            className="mt-5 text-[13px] tabular-nums text-[var(--pom-ink)]"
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
                  className="pom-primary h-9 px-5 text-[13px]"
                >
                  파일 열기
                </button>
                <button
                  type="button"
                  onClick={onOpenFolder}
                  className="h-9 rounded-[5px] border border-[var(--pom-line)] bg-[var(--pom-control)] px-4 text-[13px] font-medium hover:bg-[var(--pom-control-hover)]"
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
                  ? "h-9 rounded-[5px] px-3 text-[12px] font-medium text-[var(--pom-link)] transition hover:bg-[var(--pom-accent-soft)]"
                  : "pom-primary h-9 px-5 text-[13px]"
              }
            >
              샘플 불러오기
            </button>
          </div>
        )}
        {desktop && (
          <p className="mt-4 text-[11.5px] font-medium tracking-wide text-[var(--pom-muted)]">
            JPEG · PNG · HEIC · HEIF
          </p>
        )}
      </div>
    </div>
  );
}
