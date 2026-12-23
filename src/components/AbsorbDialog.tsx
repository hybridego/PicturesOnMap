import { Modal } from "./Modal";
import { CloseIcon } from "./Icons";
import { useState } from "react";
import type { AbsorbProposal } from "../lib/types";

function clampInt(raw: string, min: number, max: number, fallback: number): number {
  if (raw.trim() === "") return fallback;
  const n = Number(raw);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.trunc(n)));
}

type Props = {
  proposals: AbsorbProposal[];
  windowMinutes: number;
  onWindowMinutes: (m: number) => void;
  clockShiftSeconds?: number;
  onClockShiftChange?: (shiftSeconds: number) => void;
  onConfirm: () => void;
  onCancel: () => void;
};

export function AbsorbDialog({
  proposals,
  windowMinutes,
  onWindowMinutes,
  clockShiftSeconds = 0,
  onClockShiftChange,
  onConfirm,
  onCancel,
}: Props) {
  const [shiftSign, setShiftSign] = useState<"+" | "-">(
    clockShiftSeconds < 0 ? "-" : "+",
  );
  const [shiftMin, setShiftMin] = useState<number>(
    Math.floor(Math.abs(clockShiftSeconds) / 60),
  );
  const [shiftSec, setShiftSec] = useState<number>(
    Math.abs(clockShiftSeconds) % 60,
  );

  const hasClockShift = shiftMin !== 0 || shiftSec !== 0;
  const interpolateCount = proposals.filter((p) => p.mode === "interpolate").length;
  const nearestCount = proposals.length - interpolateCount;

  return (
    <Modal labelledBy="absorb-dialog-title" onDismiss={onCancel}>
      <div className="pom-pop-in flex max-h-[85vh] w-full max-w-lg flex-col overflow-hidden rounded-[6px] border border-[var(--pom-line)] bg-[var(--pom-surface-elev)] text-[var(--pom-ink)] shadow-[var(--pom-shadow-lg)]">
        <div className="shrink-0 border-b border-[var(--pom-seam)] bg-[var(--pom-surface)] px-4 py-3.5">
          <div className="flex items-start justify-between gap-2">
            <div>
              <h2
                id="absorb-dialog-title"
                className="text-[14px] font-semibold text-[var(--pom-ink-strong)]"
              >
                스마트폰 위치 흡수
              </h2>
              <p className="mt-1 text-xs leading-relaxed text-[var(--pom-muted)]">
                촬영 시각이 가까운 사진에서 위치를 가져옵니다. 이미 위치가 있는
                사진은 그대로 둡니다.
              </p>
            </div>
            <button
              type="button"
              onClick={onCancel}
              className="grid h-6 w-6 shrink-0 place-items-center rounded-[4px] text-[var(--pom-muted)] transition hover:bg-[var(--pom-control-hover)] hover:text-[var(--pom-ink-strong)]"
              title="닫기 (Esc)"
              aria-label="닫기"
            >
              <CloseIcon size={12} />
            </button>
          </div>

          <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-[var(--pom-line)]/80 pt-3 text-xs text-[var(--pom-ink)]">
            <label className="flex items-center gap-1.5">
              <span className="text-[11px] font-medium text-[var(--pom-muted)]">
                허용 간격
              </span>
              <input
                type="number"
                min={1}
                max={120}
                value={windowMinutes}
                onChange={(e) =>
                  onWindowMinutes(clampInt(e.target.value, 1, 120, 1))
                }
                className="h-[26px] w-14 rounded-[4px] border border-[var(--pom-line)] bg-[var(--pom-bg)] px-2 text-center text-xs tabular-nums text-[var(--pom-ink)] transition focus:border-[var(--pom-accent)] focus:outline-none focus:ring-2 focus:ring-[var(--pom-ring)]"
              />
              <span className="text-[11px] text-[var(--pom-muted)]">분</span>
            </label>

            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] font-medium text-[var(--pom-muted)]">
                카메라 시계 보정
              </span>
              <button
                type="button"
                onClick={() => {
                  const nextSign = shiftSign === "+" ? "-" : "+";
                  setShiftSign(nextSign);
                  onClockShiftChange?.(
                    (nextSign === "-" ? -1 : 1) * (shiftMin * 60 + shiftSec),
                  );
                }}
                className="h-[26px] w-[26px] rounded-[4px] border border-[var(--pom-line)] bg-[var(--pom-control)] font-mono text-xs font-semibold text-[var(--pom-ink-strong)] transition hover:bg-[var(--pom-control-hover)] active:bg-[var(--pom-control-active)]"
                title="부호 전환 (+ 느린 시계 / − 빠른 시계)"
              >
                {shiftSign}
              </button>
              <label className="flex items-center gap-1">
                <input
                  type="number"
                  min={0}
                  max={1440}
                  value={shiftMin}
                  onChange={(e) => {
                    const val = clampInt(e.target.value, 0, 1440, 0);
                    setShiftMin(val);
                    onClockShiftChange?.(
                      (shiftSign === "-" ? -1 : 1) * (val * 60 + shiftSec),
                    );
                  }}
                  className="h-[26px] w-14 rounded-[4px] border border-[var(--pom-line)] bg-[var(--pom-bg)] px-2 text-center text-xs tabular-nums text-[var(--pom-ink)] transition focus:border-[var(--pom-accent)] focus:outline-none focus:ring-2 focus:ring-[var(--pom-ring)]"
                />
                <span className="text-[11px] text-[var(--pom-muted)]">분</span>
              </label>
              <label className="flex items-center gap-1">
                <input
                  type="number"
                  min={0}
                  max={59}
                  value={shiftSec}
                  onChange={(e) => {
                    const val = clampInt(e.target.value, 0, 59, 0);
                    setShiftSec(val);
                    onClockShiftChange?.(
                      (shiftSign === "-" ? -1 : 1) * (shiftMin * 60 + val),
                    );
                  }}
                  className="h-[26px] w-14 rounded-[4px] border border-[var(--pom-line)] bg-[var(--pom-bg)] px-2 text-center text-xs tabular-nums text-[var(--pom-ink)] transition focus:border-[var(--pom-accent)] focus:outline-none focus:ring-2 focus:ring-[var(--pom-ring)]"
                />
                <span className="text-[11px] text-[var(--pom-muted)]">초</span>
              </label>
              {hasClockShift && (
                <button
                  type="button"
                  onClick={() => {
                    setShiftSign("+");
                    setShiftMin(0);
                    setShiftSec(0);
                    onClockShiftChange?.(0);
                  }}
                  className="rounded-[3px] px-1.5 py-0.5 text-[10.5px] font-medium text-[var(--pom-link)] transition hover:bg-[var(--pom-accent-soft)]"
                >
                  0초로
                </button>
              )}
            </div>
          </div>
        </div>

        <div className="pom-scroll min-h-0 flex-1 overflow-y-auto px-4 py-3">
          {proposals.length === 0 ? (
            <p className="py-8 text-center text-xs leading-relaxed text-[var(--pom-muted)]">
              촬영 시각이 맞는 사진이 없습니다.
              <br />
              위치가 기록된 사진과 미배치 사진을 함께 열거나 허용 간격을 늘려
              보세요.
            </p>
          ) : (
            <>
              <p className="mb-2 text-[11px] tabular-nums text-[var(--pom-muted)]">
                매칭 제안 {proposals.length}장 · 보간 {interpolateCount} · 최근접{" "}
                {nearestCount}
              </p>
              <ul className="space-y-1.5">
                {proposals.map((p) => (
                  <li
                    key={p.photoId}
                    className="rounded-[4px] border border-[var(--pom-line)] bg-[var(--pom-surface)] px-3 py-2"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="truncate text-[12.5px] font-medium text-[var(--pom-ink-strong)]">
                          {p.photoName}
                        </p>
                        <p className="mt-0.5 break-all text-[11px] text-[var(--pom-muted)]">
                          {p.message}
                        </p>
                      </div>
                      <span
                        className={`shrink-0 rounded-[3px] px-1.5 py-0.5 text-[10px] font-semibold ${
                          p.mode === "interpolate"
                            ? "bg-[var(--pom-accent-soft)] text-[var(--pom-link)]"
                            : "border border-[var(--pom-line)] bg-[var(--pom-bg)] text-[var(--pom-muted)]"
                        }`}
                      >
                        {p.mode === "interpolate" ? "보간" : "최근접"}
                      </span>
                    </div>
                    <p className="mt-1 font-mono text-[11px] tabular-nums text-[var(--pom-map-accent-bright)]">
                      {p.gps.lat.toFixed(5)}, {p.gps.lon.toFixed(5)}
                    </p>
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>

        <div className="flex shrink-0 justify-end gap-2 border-t border-[var(--pom-seam)] bg-[var(--pom-surface)] px-4 py-2.5">
          <button
            type="button"
            onClick={onCancel}
            className="h-[28px] rounded-[4px] border border-[var(--pom-line)] bg-[var(--pom-control)] px-3.5 text-xs font-medium text-[var(--pom-ink)] transition hover:bg-[var(--pom-control-hover)] hover:text-[var(--pom-ink-strong)] active:bg-[var(--pom-control-active)]"
          >
            취소
          </button>
          <button
            type="button"
            disabled={proposals.length === 0}
            onClick={onConfirm}
            className="pom-primary h-[28px] px-3.5 text-xs"
          >
            {proposals.length}장 적용
          </button>
        </div>
      </div>
    </Modal>
  );
}
