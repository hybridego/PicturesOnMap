import { Modal } from "./Modal";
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
    <Modal
      labelledBy="save-modal-title"
      onDismiss={progress.running ? undefined : onClose}
    >
      <div className="pom-pop-in w-full max-w-md overflow-hidden rounded-[6px] border border-[#3a3a3f] bg-[#2b2b2e] text-[#e4e4e7] shadow-[0_24px_64px_rgba(0,0,0,0.65)]">
        <div className="border-b border-[#111113] bg-[#242426] px-4 py-3">
          <h3
            id="save-modal-title"
            className="text-[14px] font-semibold text-[#f4f4f6]"
          >
            GPS 저장
          </h3>
          <p
            role="status"
            className="mt-0.5 text-xs tabular-nums text-[#9c9ca4]"
          >
            {progress.running
              ? `원본에 GPS 정보를 저장하는 중… ${progress.done}/${progress.total}`
              : `저장 성공 ${successes}장 · 실패 ${failures.length}장`}
          </p>
        </div>

        <div className="px-4 py-4">
          <progress
            className="block h-1.5 w-full"
            aria-label="GPS 저장 진행률"
            max={100}
            value={pct}
          />
          {!progress.running && failures.length > 0 && (
            <p className="mt-3 text-xs text-[var(--pom-ink)]">
              실패한 사진은 미저장으로 남습니다. 원인을 확인한 뒤 다시
              저장하세요.
            </p>
          )}
          {failures.length > 0 && !progress.running && (
            <ul className="pom-scroll mt-3.5 max-h-40 overflow-auto rounded-[4px] border border-[#3a3a3f] bg-[#161618] p-2.5 text-xs">
              {failures.map((f) => (
                <li
                  key={f.path}
                  className="mb-2 border-b border-[#3a3a3f]/60 pb-2 last:mb-0 last:border-b-0 last:pb-0"
                >
                  <div
                    className="truncate font-medium text-[#f28b82]"
                    title={f.path}
                  >
                    {f.path.split(/[/\\]/).pop()}
                  </div>
                  <div className="mt-0.5 break-all text-[11.5px] text-[var(--pom-muted)]">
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
              className="pom-primary h-[30px] px-4 text-xs"
            >
              닫기
            </button>
          </div>
        )}
      </div>
    </Modal>
  );
}
