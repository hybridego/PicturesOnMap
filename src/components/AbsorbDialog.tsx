import { useEffect, useState } from "react";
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

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onCancel();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onCancel]);

  return (
    <div
      className="fixed inset-0 z-50 grid place-items-center bg-black/62 p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onCancel();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="absorb-dialog-title"
        className="pom-pop-in flex max-h-[85vh] w-full max-w-lg flex-col overflow-hidden rounded-[6px] border border-[#3a3a3f] bg-[#2b2b2e] text-[#e4e4e7] shadow-[0_24px_64px_rgba(0,0,0,0.65)]"
      >
        <div className="shrink-0 border-b border-[#111113] bg-[#242426] px-4 py-3.5">
          <div className="flex items-start justify-between gap-2">
            <div>
              <h2
                id="absorb-dialog-title"
                className="text-[14px] font-semibold text-[#f4f4f6]"
              >
                스마트폰 위치 흡수
              </h2>
              <p className="mt-1 text-xs leading-relaxed text-[#9c9ca4]">
                GPS 있는 사진(폰)의 시각으로, GPS 없는 사진에 좌표를 제안합니다.
                확인 후에만 세션에 적용됩니다.
              </p>
            </div>
            <button
              type="button"
              onClick={onCancel}
              className="grid h-6 w-6 shrink-0 place-items-center rounded-[4px] text-xs text-[#9c9ca4] transition hover:bg-[#3f3f45] hover:text-[#f4f4f6]"
              title="닫기 (Esc)"
              aria-label="닫기"
            >
              ✕
            </button>
          </div>

          <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-[#3a3a3f]/80 pt-3 text-xs text-[#e4e4e7]">
            <label className="flex items-center gap-1.5">
              <span className="text-[11px] font-medium text-[#9c9ca4]">
                시간 창
              </span>
              <input
                type="number"
                min={1}
                max={120}
                value={windowMinutes}
                onChange={(e) =>
                  onWindowMinutes(Math.max(1, Number(e.target.value) || 5))
                }
                className="h-[26px] w-14 rounded-[4px] border border-[#3a3a3f] bg-[#161618] px-2 text-center text-xs tabular-nums text-[#e4e4e7] transition focus:border-[#2680eb] focus:outline-none focus:ring-2 focus:ring-[#2680eb]/45"
              />
              <span className="text-[11px] text-[#9c9ca4]">분</span>
            </label>

            <div className="flex items-center gap-1.5">
              <span className="text-[11px] font-medium text-[#9c9ca4]">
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
                className="h-[26px] w-[26px] rounded-[4px] border border-[#3a3a3f] bg-[#343438] font-mono text-xs font-semibold text-[#f4f4f6] transition hover:bg-[#3f3f45] active:bg-[#4a4a52]"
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
                  className="h-[26px] w-14 rounded-[4px] border border-[#3a3a3f] bg-[#161618] px-2 text-center text-xs tabular-nums text-[#e4e4e7] transition focus:border-[#2680eb] focus:outline-none focus:ring-2 focus:ring-[#2680eb]/45"
                />
                <span className="text-[11px] text-[#9c9ca4]">분</span>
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
                  className="h-[26px] w-14 rounded-[4px] border border-[#3a3a3f] bg-[#161618] px-2 text-center text-xs tabular-nums text-[#e4e4e7] transition focus:border-[#2680eb] focus:outline-none focus:ring-2 focus:ring-[#2680eb]/45"
                />
                <span className="text-[11px] text-[#9c9ca4]">초</span>
              </label>
            </div>
          </div>
        </div>

        <div className="pom-scroll min-h-0 flex-1 overflow-y-auto px-4 py-3">
          {proposals.length === 0 ? (
            <p className="py-8 text-center text-xs leading-relaxed text-[#9c9ca4]">
              제안할 항목이 없습니다. GPS 있는 사진과 시각이 있는 미배치 사진이
              같은 창 안에 있어야 합니다.
            </p>
          ) : (
            <ul className="space-y-1.5">
              {proposals.map((p) => (
                <li
                  key={p.photoId}
                  className="rounded-[4px] border border-[#3a3a3f] bg-[#242426] px-3 py-2"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="truncate text-[12.5px] font-medium text-[#f4f4f6]">
                        {p.photoName}
                      </p>
                      <p className="mt-0.5 text-[11px] text-[#9c9ca4]">
                        {p.message}
                      </p>
                    </div>
                    <span
                      className={`shrink-0 rounded-[3px] px-1.5 py-0.5 text-[10px] font-semibold ${
                        p.mode === "interpolate"
                          ? "bg-[#2680eb]/20 text-[#5aa2f5]"
                          : "border border-[#3a3a3f] bg-[#161618] text-[#9c9ca4]"
                      }`}
                    >
                      {p.mode === "interpolate" ? "보간" : "최근접"}
                    </span>
                  </div>
                  <p className="mt-1 font-mono text-[11px] tabular-nums text-[#f5ad38]">
                    {p.gps.lat.toFixed(5)}, {p.gps.lon.toFixed(5)}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="flex shrink-0 justify-end gap-2 border-t border-[#111113] bg-[#242426] px-4 py-2.5">
          <button
            type="button"
            onClick={onCancel}
            className="h-[28px] rounded-[4px] border border-[#3a3a3f] bg-[#343438] px-3.5 text-xs font-medium text-[#e4e4e7] transition hover:bg-[#3f3f45] hover:text-[#f4f4f6] active:bg-[#4a4a52]"
          >
            취소
          </button>
          <button
            type="button"
            disabled={proposals.length === 0}
            onClick={onConfirm}
            className="h-[28px] rounded-[4px] bg-[#2680eb] px-3.5 text-xs font-semibold text-white transition enabled:hover:bg-[#378ef0] enabled:active:bg-[#1473e6] disabled:cursor-not-allowed disabled:opacity-40"
          >
            {proposals.length}장 적용
          </button>
        </div>
      </div>
    </div>
  );
}
