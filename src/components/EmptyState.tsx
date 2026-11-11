type Props = {
  onOpenFiles: () => void;
  onOpenFolder: () => void;
  onLoadSamples?: () => void;
  importing: boolean;
  importProgress?: { done: number; total: number } | null;
};

export function EmptyState({
  onOpenFiles,
  onOpenFolder,
  onLoadSamples,
  importing,
  importProgress,
}: Props) {
  const fileButtonText = importing
    ? importProgress && importProgress.total > 0
      ? `사진을 가져오는 중… ${importProgress.done}/${importProgress.total}`
      : "사진을 가져오는 중…"
    : "파일 열기";
  return (
    <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center px-6">
      <div className="pointer-events-auto pom-fade-up max-w-lg rounded-3xl border border-[var(--pom-line)] bg-white/90 p-8 text-center shadow-[var(--pom-shadow)] backdrop-blur-md">
        <p className="text-xs font-medium uppercase tracking-[0.14em] text-[var(--pom-accent)]">
          PicturesOnMap
        </p>
        <h2 className="mt-2 text-2xl font-semibold tracking-tight">
          사진을 가져와 지도에 배치하세요
        </h2>
        <p className="mt-2 text-sm leading-relaxed text-[var(--pom-muted)]">
          JPEG·PNG를 열거나 폴더를 통째로 불러온 뒤, 필름스트립에서 고르고 지도를
          클릭하거나 끌어다 놓으면 GPS가 심깁니다.
        </p>
        <div className="mt-5 flex flex-wrap items-center justify-center gap-2">
          <button
            type="button"
            disabled={importing}
            onClick={onOpenFiles}
            className="rounded-full bg-[var(--pom-accent)] px-4 py-2 text-sm font-medium text-white hover:bg-[var(--pom-accent-strong)] disabled:opacity-50"
          >
            {fileButtonText}
          </button>
          <button
            type="button"
            disabled={importing}
            onClick={onOpenFolder}
            className="rounded-full border border-[var(--pom-line)] bg-white px-4 py-2 text-sm font-medium hover:bg-[var(--pom-accent-soft)] disabled:opacity-50"
          >
            폴더 열기
          </button>
          {onLoadSamples && (
            <button
              type="button"
              disabled={importing}
              onClick={onLoadSamples}
              className="rounded-full border border-dashed border-[var(--pom-accent)] px-4 py-2 text-sm font-medium text-[var(--pom-accent-strong)] hover:bg-[var(--pom-accent-soft)] disabled:opacity-50"
            >
              샘플 불러오기
            </button>
          )}
        </div>
        <p className="mt-4 text-xs text-[var(--pom-muted)]">
          또는 창에 파일을 드래그앤드롭하세요
        </p>
      </div>
    </div>
  );
}
