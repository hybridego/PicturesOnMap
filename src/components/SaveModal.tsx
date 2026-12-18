import { useEffect } from "react";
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

  useEffect(() => {
    if (progress.running) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" || e.key === "Enter") {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [progress.running, onClose]);

  return (
    <div
      className="fixed inset-0 z-50 grid place-items-center bg-black/62 p-4"
      onClick={(e) => {
        if (!progress.running && e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="save-modal-title"
        className="pom-pop-in w-full max-w-md overflow-hidden rounded-[6px] border border-[#3a3a3f] bg-[#2b2b2e] text-[#e4e4e7] shadow-[0_24px_64px_rgba(0,0,0,0.65)]"
      >
        <div className="border-b border-[#111113] bg-[#242426] px-4 py-3">
          <h3
            id="save-modal-title"
            className="text-[14px] font-semibold text-[#f4f4f6]"
          >
            GPS 저장
          </h3>
          <p className="mt-0.5 text-xs tabular-nums text-[#9c9ca4]">
            {progress.running
              ? `원본 EXIF에 좌표를 쓰는 중… ${progress.done}/${progress.total}`
              : `완료 — 성공 ${successes} · 실패 ${failures.length}`}
          </p>
        </div>

        <div className="px-4 py-4">
          <div className="h-1.5 overflow-hidden rounded-[3px] border border-[#3a3a3f]/70 bg-[#161618]">
            <div
              className="h-full rounded-[2px] bg-[#2680eb] transition-all duration-200"
              style={{ width: `${pct}%` }}
            />
          </div>

          {failures.length > 0 && !progress.running && (
            <ul className="pom-scroll mt-3.5 max-h-40 overflow-auto rounded-[4px] border border-[#3a3a3f] bg-[#161618] p-2.5 text-xs">
              {failures.map((f) => (
                <li
                  key={f.path}
                  className="mb-2 border-b border-[#3a3a3f]/60 pb-2 last:mb-0 last:border-b-0 last:pb-0"
                >
                  <div className="truncate font-medium text-[#e5534b]">
                    {f.path.split(/[/\\]/).pop()}
                  </div>
                  <div className="mt-0.5 text-[11px] text-[#9c9ca4]">
                    {f.error}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>

        {!progress.running && (
          <div className="flex justify-end border-t border-[#111113] bg-[#242426] px-4 py-2.5">
            <button
              type="button"
              autoFocus
              onClick={onClose}
              className="h-[28px] rounded-[4px] bg-[#2680eb] px-4 text-xs font-semibold text-white transition hover:bg-[#378ef0] active:bg-[#1473e6]"
            >
              닫기
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
