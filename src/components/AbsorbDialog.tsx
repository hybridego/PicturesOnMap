import { useState } from "react";
import type { AbsorbProposal } from "../lib/types";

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

  return (
    <div className="absolute inset-0 z-40 grid place-items-center bg-[rgba(26,35,48,0.28)] p-4 backdrop-blur-[1px]">
      <div className="pom-fade-up flex max-h-[85vh] w-full max-w-lg flex-col overflow-hidden rounded-3xl border border-[var(--pom-line)] bg-white shadow-[var(--pom-shadow)]">
        <div className="border-b border-[var(--pom-line)] px-5 py-4">
          <h2 className="text-lg font-semibold text-[var(--pom-ink)]">
            스마트폰 위치 흡수
          </h2>
          <p className="mt-1 text-sm text-[var(--pom-muted)]">
            GPS 있는 사진(폰)의 시각으로, GPS 없는 사진에 좌표를 제안합니다.
            확인 후에만 세션에 적용됩니다.
          </p>

          <div className="mt-3 flex flex-wrap items-center gap-4 text-sm text-[var(--pom-ink)]">
            <label className="flex items-center gap-1.5">
              <span className="text-xs text-[var(--pom-muted)]">시간 창</span>
              <input
                type="number"
                min={1}
                max={120}
                value={windowMinutes}
                onChange={(e) =>
                  onWindowMinutes(Math.max(1, Number(e.target.value) || 5))
                }
                className="w-14 rounded-xl border border-[var(--pom-line)] px-2 py-1 text-center"
              />
              <span className="text-xs text-[var(--pom-muted)]">분</span>
            </label>

            <div className="flex items-center gap-1.5">
              <span className="text-xs text-[var(--pom-muted)]">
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
                className="h-7 w-7 rounded-lg border border-[var(--pom-line)] bg-[var(--pom-bg)] font-mono text-xs font-semibold text-[var(--pom-ink)] hover:bg-white"
                title="부호 전환"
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
                    const val = Math.max(0, Number(e.target.value) || 0);
                    setShiftMin(val);
                    onClockShiftChange?.(
                      (shiftSign === "-" ? -1 : 1) * (val * 60 + shiftSec),
                    );
                  }}
                  className="w-14 rounded-xl border border-[var(--pom-line)] px-2 py-1 text-center"
                />
                <span className="text-xs text-[var(--pom-muted)]">분</span>
              </label>
              <label className="flex items-center gap-1">
                <input
                  type="number"
                  min={0}
                  max={59}
                  value={shiftSec}
                  onChange={(e) => {
                    const val = Math.min(
                      59,
                      Math.max(0, Number(e.target.value) || 0),
                    );
                    setShiftSec(val);
                    onClockShiftChange?.(
                      (shiftSign === "-" ? -1 : 1) * (shiftMin * 60 + val),
                    );
                  }}
                  className="w-14 rounded-xl border border-[var(--pom-line)] px-2 py-1 text-center"
                />
                <span className="text-xs text-[var(--pom-muted)]">초</span>
              </label>
            </div>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto px-5 py-3">
          {proposals.length === 0 ? (
            <p className="py-8 text-center text-sm text-[var(--pom-muted)]">
              제안할 항목이 없습니다. GPS 있는 사진과 시각이 있는 미배치 사진이
              같은 창 안에 있어야 합니다.
            </p>
          ) : (
            <ul className="space-y-2">
              {proposals.map((p) => (
                <li
                  key={p.photoId}
                  className="rounded-2xl border border-[var(--pom-line)] bg-[var(--pom-bg)] px-3 py-2.5"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium text-[var(--pom-ink)]">
                        {p.photoName}
                      </p>
                      <p className="text-[11px] text-[var(--pom-muted)]">
                        {p.message}
                      </p>
                    </div>
                    <span
                      className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-medium ${
                        p.mode === "interpolate"
                          ? "bg-[var(--pom-accent-soft)] text-[var(--pom-accent-strong)]"
                          : "bg-white text-[var(--pom-muted)]"
                      }`}
                    >
                      {p.mode === "interpolate" ? "보간" : "최근접"}
                    </span>
                  </div>
                  <p className="mt-1 font-mono text-[11px] text-[var(--pom-muted)]">
                    {p.gps.lat.toFixed(5)}, {p.gps.lon.toFixed(5)}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="flex justify-end gap-2 border-t border-[var(--pom-line)] px-5 py-3">
          <button
            type="button"
            onClick={onCancel}
            className="rounded-full border border-[var(--pom-line)] px-4 py-2 text-sm text-[var(--pom-ink)] hover:bg-[var(--pom-bg)]"
          >
            취소
          </button>
          <button
            type="button"
            disabled={proposals.length === 0}
            onClick={onConfirm}
            className="rounded-full bg-[var(--pom-accent)] px-4 py-2 text-sm font-medium text-white disabled:opacity-40"
          >
            {proposals.length}장 적용
          </button>
        </div>
      </div>
    </div>
  );
}
