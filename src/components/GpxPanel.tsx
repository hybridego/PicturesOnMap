import { useState } from "react";
import type { GpxTrack, MatchSuggestion, Photo } from "../lib/types";

type Props = {
  track: GpxTrack;
  photos: Photo[];
  suggestions: MatchSuggestion[] | null;
  matching: boolean;
  onMatch: (offsetSeconds: number) => void;
  onApply: () => void;
  onClose: () => void;
};

export function GpxPanel({
  track,
  photos,
  suggestions,
  matching,
  onMatch,
  onApply,
  onClose,
}: Props) {
  const [offsetMin, setOffsetMin] = useState(0);
  const matched = suggestions?.filter((s) => s.matched).length ?? 0;

  return (
    <div className="pointer-events-auto absolute left-4 top-20 z-30 w-[320px] rounded-3xl border border-[var(--pom-line)] bg-white/95 p-4 shadow-[var(--pom-shadow)] backdrop-blur">
      <div className="flex items-start justify-between gap-2">
        <div>
          <h3 className="font-semibold">GPX 트랙 맞추기</h3>
          <p className="mt-0.5 text-xs text-[var(--pom-muted)]">
            {track.name ?? "이름 없는 트랙"} · {track.pointCount}포인트 · 시각{" "}
            {track.timedCount}
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="rounded-full px-2 py-1 text-sm text-[var(--pom-muted)] hover:bg-[var(--pom-bg)]"
        >
          닫기
        </button>
      </div>

      <label className="mt-3 block text-sm">
        시간 오프셋 (분)
        <input
          type="number"
          value={offsetMin}
          onChange={(e) => setOffsetMin(Number(e.target.value) || 0)}
          className="mt-1 w-full rounded-xl border border-[var(--pom-line)] px-3 py-2"
        />
      </label>

      <div className="mt-3 flex gap-2">
        <button
          type="button"
          disabled={matching || photos.length === 0}
          onClick={() => onMatch(offsetMin * 60)}
          className="flex-1 rounded-full bg-[var(--pom-accent)] px-3 py-2 text-sm font-medium text-white disabled:opacity-50"
        >
          {matching ? "매칭 중…" : "제안 만들기"}
        </button>
        <button
          type="button"
          disabled={!suggestions || matched === 0}
          onClick={onApply}
          className="flex-1 rounded-full border border-[var(--pom-line)] px-3 py-2 text-sm font-medium disabled:opacity-50"
        >
          적용 ({matched})
        </button>
      </div>

      {suggestions && (
        <p className="mt-3 text-xs text-[var(--pom-muted)]">
          {matched}/{suggestions.length}장 매칭 · 허용 ±2분 · 촬영 시각 기준
        </p>
      )}
    </div>
  );
}
