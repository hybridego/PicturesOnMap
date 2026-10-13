import type { SaveProgress } from "../lib/types";

type Props = {
  progress: SaveProgress;
  onClose: () => void;
};

export function SaveModal({ progress, onClose }: Props) {
  const failures = progress.results.filter((r) => !r.ok);
  const successes = progress.results.filter((r) => r.ok).length;
  const pct =
    progress.total === 0
      ? 0
      : Math.round((progress.done / progress.total) * 100);

  return (
    <div className="absolute inset-0 z-40 grid place-items-center bg-[rgba(26,35,48,0.28)] p-4 backdrop-blur-[2px]">
      <div className="w-full max-w-md rounded-3xl border border-[var(--pom-line)] bg-white p-5 shadow-[var(--pom-shadow)]">
        <h3 className="text-lg font-semibold">GPS 저장</h3>
        <p className="mt-1 text-sm text-[var(--pom-muted)]">
          {progress.running
            ? `원본 EXIF에 좌표를 쓰는 중… ${progress.done}/${progress.total}`
            : `완료 — 성공 ${successes} · 실패 ${failures.length}`}
        </p>
        <div className="mt-4 h-2 overflow-hidden rounded-full bg-[var(--pom-bg)]">
          <div
            className="h-full rounded-full bg-[var(--pom-accent)] transition-all"
            style={{ width: `${pct}%` }}
          />
        </div>

        {failures.length > 0 && !progress.running && (
          <ul className="mt-4 max-h-40 overflow-auto rounded-2xl border border-[var(--pom-line)] bg-[var(--pom-bg)] p-3 text-sm">
            {failures.map((f) => (
              <li key={f.path} className="mb-2 last:mb-0">
                <div className="truncate font-medium text-[var(--pom-danger)]">
                  {f.path.split(/[/\\]/).pop()}
                </div>
                <div className="text-xs text-[var(--pom-muted)]">{f.error}</div>
              </li>
            ))}
          </ul>
        )}

        {!progress.running && (
          <div className="mt-4 flex justify-end">
            <button
              type="button"
              onClick={onClose}
              className="rounded-full bg-[var(--pom-accent)] px-4 py-2 text-sm font-medium text-white"
            >
              닫기
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
