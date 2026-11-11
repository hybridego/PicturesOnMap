import { useEffect, useMemo, useRef, useState } from "react";
import type { GpxTrack, MatchOptions, MatchSuggestion, Photo } from "../lib/types";

type Props = {
  track: GpxTrack;
  photos: Photo[];
  selectedIds: Set<string>;
  suggestions: MatchSuggestion[] | null;
  matching: boolean;
  onMatch: (photosToMatch: Photo[], options: MatchOptions) => void;
  onApply: () => void;
  onClose: () => void;
};

const BASE_TIMEZONES = [
  { offsetMinutes: -720, label: "UTC−12:00" },
  { offsetMinutes: -660, label: "UTC−11:00" },
  { offsetMinutes: -600, label: "UTC−10:00" },
  { offsetMinutes: -570, label: "UTC−09:30" },
  { offsetMinutes: -540, label: "UTC−09:00" },
  { offsetMinutes: -480, label: "UTC−08:00" },
  { offsetMinutes: -420, label: "UTC−07:00" },
  { offsetMinutes: -360, label: "UTC−06:00" },
  { offsetMinutes: -300, label: "UTC−05:00" },
  { offsetMinutes: -240, label: "UTC−04:00" },
  { offsetMinutes: -210, label: "UTC−03:30" },
  { offsetMinutes: -180, label: "UTC−03:00" },
  { offsetMinutes: -120, label: "UTC−02:00" },
  { offsetMinutes: -60, label: "UTC−01:00" },
  { offsetMinutes: 0, label: "UTC+00:00 (GMT/UTC)" },
  { offsetMinutes: 60, label: "UTC+01:00" },
  { offsetMinutes: 120, label: "UTC+02:00" },
  { offsetMinutes: 180, label: "UTC+03:00" },
  { offsetMinutes: 210, label: "UTC+03:30" },
  { offsetMinutes: 240, label: "UTC+04:00" },
  { offsetMinutes: 270, label: "UTC+04:30" },
  { offsetMinutes: 300, label: "UTC+05:00" },
  { offsetMinutes: 330, label: "UTC+05:30" },
  { offsetMinutes: 345, label: "UTC+05:45" },
  { offsetMinutes: 360, label: "UTC+06:00" },
  { offsetMinutes: 390, label: "UTC+06:30" },
  { offsetMinutes: 420, label: "UTC+07:00" },
  { offsetMinutes: 480, label: "UTC+08:00" },
  { offsetMinutes: 525, label: "UTC+08:45" },
  { offsetMinutes: 540, label: "UTC+09:00 (KST/JST)" },
  { offsetMinutes: 570, label: "UTC+09:30" },
  { offsetMinutes: 600, label: "UTC+10:00" },
  { offsetMinutes: 630, label: "UTC+10:30" },
  { offsetMinutes: 660, label: "UTC+11:00" },
  { offsetMinutes: 720, label: "UTC+12:00" },
  { offsetMinutes: 765, label: "UTC+12:45" },
  { offsetMinutes: 780, label: "UTC+13:00" },
  { offsetMinutes: 840, label: "UTC+14:00" },
];

function buildTimezones(): Array<{ offsetMinutes: number; label: string }> {
  const localMinutes = -new Date().getTimezoneOffset();
  if (BASE_TIMEZONES.some((tz) => tz.offsetMinutes === localMinutes)) {
    return BASE_TIMEZONES;
  }
  const sign = localMinutes < 0 ? "−" : "+";
  const abs = Math.abs(localMinutes);
  const h = String(Math.floor(abs / 60)).padStart(2, "0");
  const m = String(abs % 60).padStart(2, "0");
  const localItem = {
    offsetMinutes: localMinutes,
    label: `UTC${sign}${h}:${m} (현재 컴퓨터)`,
  };
  return [...BASE_TIMEZONES, localItem].sort(
    (a, b) => a.offsetMinutes - b.offsetMinutes,
  );
}

function formatTrackTime(unixSec: number, offsetMinutes: number): string {
  const d = new Date((unixSec + offsetMinutes * 60) * 1000);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, "0");
  const day = String(d.getUTCDate()).padStart(2, "0");
  const h = String(d.getUTCHours()).padStart(2, "0");
  const min = String(d.getUTCMinutes()).padStart(2, "0");
  return `${y}.${m}.${day} ${h}:${min}`;
}

function formatTrackRange(
  startUnix: number | null | undefined,
  endUnix: number | null | undefined,
  offsetMinutes: number,
): string {
  if (startUnix == null || endUnix == null) return "시각 정보 없음";
  const startStr = formatTrackTime(startUnix, offsetMinutes);
  const endStr = formatTrackTime(endUnix, offsetMinutes);
  if (startStr.slice(0, 10) === endStr.slice(0, 10)) {
    return `${startStr} ~ ${endStr.slice(11)}`;
  }
  return `${startStr} ~ ${endStr}`;
}

export function GpxPanel({
  track,
  photos,
  selectedIds,
  suggestions,
  matching,
  onMatch,
  onApply,
  onClose,
}: Props) {
  const timezones = useMemo(() => buildTimezones(), []);
  const defaultLocalMinutes = useMemo(() => -new Date().getTimezoneOffset(), []);

  const [timezoneMinutes, setTimezoneMinutes] = useState(defaultLocalMinutes);
  const [shiftSign, setShiftSign] = useState<"+" | "-">("+");
  const [shiftMin, setShiftMin] = useState(0);
  const [shiftSec, setShiftSec] = useState(0);
  const [maxGapMinutes, setMaxGapMinutes] = useState(5);
  const [scope, setScope] = useState<"selected" | "all">(() =>
    selectedIds.size > 0 ? "selected" : "all",
  );
  const [overwriteGps, setOverwriteGps] = useState(false);

  // If selection becomes empty while scope was "selected", retain scope safely
  const selectedCount = selectedIds.size;
  const totalCount = photos.length;

  const targetPhotos = useMemo(() => {
    let list =
      scope === "selected" && selectedCount > 0
        ? photos.filter((p) => selectedIds.has(p.id))
        : photos;
    if (!overwriteGps) {
      list = list.filter((p) => !p.gps);
    }
    return list;
  }, [photos, selectedIds, scope, selectedCount, overwriteGps]);

  // Parent passes an inline callback; keep it in a ref so a re-render of the parent
  // (e.g. setGpxMatching) doesn't re-trigger matching in an endless loop.
  const onMatchRef = useRef(onMatch);
  onMatchRef.current = onMatch;

  // Debounced auto-matching (~300 ms) — only when inputs actually change.
  useEffect(() => {
    const clockShiftSeconds =
      (shiftSign === "-" ? -1 : 1) * (shiftMin * 60 + shiftSec);
    const maxGapSeconds = Math.max(1, maxGapMinutes) * 60;
    const options: MatchOptions = {
      defaultOffsetMinutes: timezoneMinutes,
      clockShiftSeconds,
      maxGapSeconds,
    };

    const timer = setTimeout(() => {
      onMatchRef.current(targetPhotos, options);
    }, 300);

    return () => clearTimeout(timer);
  }, [
    targetPhotos,
    timezoneMinutes,
    shiftSign,
    shiftMin,
    shiftSec,
    maxGapMinutes,
  ]);

  const matchedCount = suggestions?.filter((s) => s.matched).length ?? 0;
  const interpolateCount =
    suggestions?.filter((s) => s.matched && s.method === "interpolate")
      .length ?? 0;
  const nearestCount =
    suggestions?.filter((s) => s.matched && s.method === "nearest").length ?? 0;

  const failures = useMemo(() => {
    if (!suggestions) return [];
    const photoNameMap = new Map(photos.map((p) => [p.id, p.name]));
    return suggestions
      .filter((s) => !s.matched)
      .map((s) => ({
        photoId: s.photoId,
        photoName: photoNameMap.get(s.photoId) ?? s.photoId,
        message: s.message ?? "매칭 실패",
      }));
  }, [suggestions, photos]);
  const failCount = failures.length;

  return (
    <div className="pointer-events-auto absolute left-4 top-20 z-30 w-[360px] rounded-3xl border border-[var(--pom-line)] bg-white/95 p-4 shadow-[var(--pom-shadow)] backdrop-blur">
      <div className="flex items-start justify-between gap-2">
        <div>
          <h3 className="font-semibold text-[var(--pom-ink)]">
            GPX 트랙 맞추기
          </h3>
          <p className="mt-0.5 text-xs text-[var(--pom-muted)]">
            촬영 시각을 트랙 포인트와 대조하여 위치를 제안합니다
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="rounded-full px-2.5 py-1 text-xs text-[var(--pom-muted)] hover:bg-[var(--pom-bg)] hover:text-[var(--pom-ink)]"
        >
          닫기
        </button>
      </div>

      {/* Track info */}
      <div className="mt-3 rounded-2xl border border-[var(--pom-line)] bg-[var(--pom-bg)] p-2.5 text-xs text-[var(--pom-ink)]">
        <div className="flex items-center justify-between font-medium">
          <span className="truncate">{track.name ?? "이름 없는 트랙"}</span>
          <span className="shrink-0 text-[var(--pom-muted)]">
            {track.pointCount}포인트 (시각 {track.timedCount})
          </span>
        </div>
        <p className="mt-1 font-mono text-[11px] text-[var(--pom-muted)]">
          {formatTrackRange(track.startUnix, track.endUnix, timezoneMinutes)}
        </p>
      </div>

      <div className="mt-3 space-y-3">
        {/* Camera timezone select */}
        <div>
          <label className="block text-xs font-medium text-[var(--pom-ink)]">
            카메라 시간대
          </label>
          <select
            value={timezoneMinutes}
            onChange={(e) => setTimezoneMinutes(Number(e.target.value))}
            className="mt-1 w-full rounded-xl border border-[var(--pom-line)] bg-white px-2.5 py-1.5 text-xs text-[var(--pom-ink)]"
          >
            {timezones.map((tz) => (
              <option key={tz.offsetMinutes} value={tz.offsetMinutes}>
                {tz.label}
              </option>
            ))}
          </select>
          <p className="mt-1 text-[11px] text-[var(--pom-muted)]">
            파일에 시간대 정보가 있는 사진은 파일 값을 우선 사용
          </p>
        </div>

        {/* Camera clock shift */}
        <div>
          <span className="block text-xs font-medium text-[var(--pom-ink)]">
            카메라 시계 보정
          </span>
          <div className="mt-1 flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setShiftSign((s) => (s === "+" ? "-" : "+"))}
              className="h-8 w-8 rounded-xl border border-[var(--pom-line)] bg-[var(--pom-bg)] font-mono text-sm font-semibold text-[var(--pom-ink)] hover:bg-white"
              title="부호 전환 (+ / -)"
            >
              {shiftSign}
            </button>
            <label className="flex flex-1 items-center gap-1">
              <input
                type="number"
                min={0}
                max={1440}
                value={shiftMin}
                onChange={(e) =>
                  setShiftMin(Math.max(0, Number(e.target.value) || 0))
                }
                className="w-full rounded-xl border border-[var(--pom-line)] px-2 py-1.5 text-center text-xs"
              />
              <span className="text-xs text-[var(--pom-muted)]">분</span>
            </label>
            <label className="flex flex-1 items-center gap-1">
              <input
                type="number"
                min={0}
                max={59}
                value={shiftSec}
                onChange={(e) =>
                  setShiftSec(
                    Math.min(59, Math.max(0, Number(e.target.value) || 0)),
                  )
                }
                className="w-full rounded-xl border border-[var(--pom-line)] px-2 py-1.5 text-center text-xs"
              />
              <span className="text-xs text-[var(--pom-muted)]">초</span>
            </label>
          </div>
        </div>

        {/* Max gap & target scope */}
        <div className="flex items-center gap-3">
          <label className="flex flex-1 items-center gap-1.5 text-xs text-[var(--pom-ink)]">
            <span className="shrink-0 font-medium">허용 간격</span>
            <input
              type="number"
              min={1}
              max={1440}
              value={maxGapMinutes}
              onChange={(e) =>
                setMaxGapMinutes(Math.max(1, Number(e.target.value) || 5))
              }
              className="w-14 rounded-xl border border-[var(--pom-line)] px-2 py-1 text-center text-xs"
            />
            <span className="text-xs text-[var(--pom-muted)]">분</span>
          </label>

          <label className="flex flex-1 items-center gap-1.5 text-xs text-[var(--pom-ink)]">
            <span className="shrink-0 font-medium">대상</span>
            <select
              value={selectedCount > 0 ? scope : "all"}
              disabled={selectedCount === 0}
              onChange={(e) => setScope(e.target.value as "selected" | "all")}
              className="w-full rounded-xl border border-[var(--pom-line)] bg-white px-2 py-1 text-xs"
            >
              {selectedCount > 0 && (
                <option value="selected">선택한 {selectedCount}장</option>
              )}
              <option value="all">전체 ({totalCount}장)</option>
            </select>
          </label>
        </div>

        {/* Overwrite GPS checkbox */}
        <label className="flex items-center gap-2 text-xs text-[var(--pom-ink)]">
          <input
            type="checkbox"
            checked={overwriteGps}
            onChange={(e) => setOverwriteGps(e.target.checked)}
            className="rounded border-[var(--pom-line)] text-[var(--pom-accent)]"
          />
          <span>이미 위치가 있는 사진도 덮어쓰기</span>
        </label>
      </div>

      {/* Results and failure list */}
      <div className="mt-4 border-t border-[var(--pom-line)] pt-3">
        <div className="flex items-center justify-between text-xs">
          <span className="text-[var(--pom-muted)]">
            {matching ? (
              <span className="pom-pulse">매칭 계산 중…</span>
            ) : suggestions ? (
              `매칭 ${matchedCount}장 · 보간 ${interpolateCount} · 최근접 ${nearestCount} · 실패 ${failCount}`
            ) : (
              "매칭 대기 중…"
            )}
          </span>
        </div>

        {failures.length > 0 && (
          <div className="mt-2 max-h-24 overflow-y-auto rounded-xl border border-[var(--pom-line)] bg-[var(--pom-bg)] p-2">
            <div className="space-y-1">
              {failures.map((f) => (
                <div
                  key={f.photoId}
                  className="flex items-center justify-between gap-2 text-[11px]"
                >
                  <span className="truncate font-medium text-[var(--pom-ink)]">
                    {f.photoName}
                  </span>
                  <span className="shrink-0 text-[var(--pom-muted)]">
                    {f.message}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}

        <div className="mt-3 flex gap-2">
          <button
            type="button"
            disabled={!suggestions || matchedCount === 0}
            onClick={onApply}
            className="w-full rounded-full bg-[var(--pom-accent)] px-3 py-2 text-sm font-medium text-white shadow-sm hover:opacity-90 disabled:opacity-40"
          >
            적용 ({matchedCount})
          </button>
        </div>
      </div>
    </div>
  );
}
