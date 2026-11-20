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
    <div
      data-testid="pom-empty-state"
      className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center p-4"
    >
      <div className="pointer-events-auto pom-fade-up pom-scroll max-h-full w-full max-w-[440px] overflow-y-auto rounded-[6px] border border-[#3a3a3f] bg-[#242426]/95 p-5 text-center text-[#e4e4e7] shadow-2xl sm:p-6">
        <div className="mx-auto mb-2.5 grid h-9 w-9 place-items-center rounded-[5px] border border-[#3a3a3f] bg-[#161618] text-[#f5ad38]">
          <PinEmblem />
        </div>
        <div className="flex items-center justify-center gap-1.5">
          <p className="text-[10.5px] font-semibold uppercase tracking-[0.14em] text-[#9c9ca4]">
            PicturesOnMap
          </p>
          <span className="rounded-[3px] bg-[#e8921c]/18 px-1.5 py-0.5 text-[9.5px] font-bold tracking-[0.1em] text-[#f5ad38]">
            MAP
          </span>
        </div>
        <h2 className="mt-1.5 text-[18px] font-semibold tracking-tight text-[#f4f4f6] sm:text-[20px]">
          사진을 가져와 지도에 배치하세요
        </h2>
        <p className="mt-1.5 text-[12.5px] leading-relaxed text-[#9c9ca4]">
          JPEG·PNG·HEIC를 열거나 폴더를 통째로 불러온 뒤, 필름스트립에서 고르고
          지도를 클릭하거나 끌어다 놓으면 GPS가 심깁니다.
        </p>
        <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
          <button
            type="button"
            disabled={importing}
            onClick={onOpenFiles}
            className="h-[32px] rounded-[4px] bg-[#2680eb] px-3.5 text-xs font-semibold text-white transition enabled:hover:bg-[#378ef0] enabled:active:bg-[#1473e6] disabled:cursor-not-allowed disabled:opacity-50"
          >
            {fileButtonText}
          </button>
          <button
            type="button"
            disabled={importing}
            onClick={onOpenFolder}
            className="h-[32px] rounded-[4px] border border-[#3a3a3f] bg-[#343438] px-3.5 text-xs font-medium text-[#e4e4e7] transition enabled:hover:bg-[#3f3f45] enabled:hover:text-[#f4f4f6] enabled:active:bg-[#4a4a52] disabled:cursor-not-allowed disabled:opacity-50"
          >
            폴더 열기
          </button>
          {onLoadSamples && (
            <button
              type="button"
              disabled={importing}
              onClick={onLoadSamples}
              className="h-[32px] rounded-[4px] border border-[#3a3a3f] bg-[#343438] px-3.5 text-xs font-medium text-[#e4e4e7] transition enabled:hover:border-[#52525a] enabled:hover:bg-[#3f3f45] enabled:hover:text-[#f4f4f6] enabled:active:bg-[#4a4a52] disabled:cursor-not-allowed disabled:opacity-50"
            >
              샘플 불러오기
            </button>
          )}
        </div>
        <p className="mt-3.5 text-[11px] text-[#6e6e76]">
          또는 창에 파일을 드래그앤드롭하세요
        </p>
      </div>
    </div>
  );
}

function PinEmblem() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden>
      <path
        d="M12 22s7-6.2 7-12a7 7 0 1 0-14 0c0 5.8 7 12 7 12Z"
        stroke="currentColor"
        strokeWidth="2"
      />
      <circle cx="12" cy="10" r="2.6" fill="currentColor" />
    </svg>
  );
}
