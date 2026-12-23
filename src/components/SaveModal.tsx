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
      <div className="pom-pop-in w-full max-w-md overflow-hidden rounded-[6px] border border-[var(--pom-line)] bg-[var(--pom-surface-elev)] text-[var(--pom-ink)] shadow-[var(--pom-shadow-lg)]">
        <div className="border-b border-[var(--pom-seam)] bg-[var(--pom-surface)] px-4 py-3">
          <div className="flex items-center justify-between gap-2">
            <h3
              id="save-modal-title"
              className="text-[14px] font-semibold text-[var(--pom-ink-strong)]"
            >
              GPS 저장
            </h3>
            {progress.running && (
              <span className="font-mono text-[11px] tabular-nums text-[var(--pom-muted)]">
                {pct}%
              </span>
            )}
          </div>
          <p
            role="status"
            className="mt-0.5 text-xs tabular-nums text-[var(--pom-muted)]"
          >
            {progress.running
              ? `원본에 GPS 정보를 저장하는 중… ${progress.done}/${progress.total}`
              : `저장 성공 ${successes}장 · 실패 ${failures.length}장`}
          </p>
        </div>

        <div className="px-4 py-4">
          <progress
            className="pom-progress block w-full"
            aria-label="GPS 저장 진행률"
            max={100}
            value={pct}
          />
          {!progress.running && failures.length === 0 && successes > 0 && (
            <p className="mt-3 text-xs text-[var(--pom-muted)]">
              모든 변경 내용이 원본 사진 메타데이터에 저장되었습니다.
            </p>
          )}
          {!progress.running && failures.length > 0 && (
            <p className="mt-3 text-xs text-[var(--pom-ink)]">
              실패한 사진은 미저장으로 남습니다. 원인을 확인한 뒤 다시
              저장하세요.
            </p>
          )}
          {failures.length > 0 && !progress.running && (
            <ul className="pom-scroll mt-3.5 max-h-40 overflow-auto rounded-[4px] border border-[var(--pom-line)] bg-[var(--pom-bg)] p-2.5 text-xs">
              {failures.map((f) => (
                <li
                  key={f.path}
                  className="mb-2 border-b border-[var(--pom-line)]/60 pb-2 last:mb-0 last:border-b-0 last:pb-0"
                >
                  <div
                    className="truncate font-medium text-[var(--pom-danger-ink)]"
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
          <div className="flex justify-end border-t border-[var(--pom-seam)] bg-[var(--pom-surface)] px-4 py-2.5">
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
