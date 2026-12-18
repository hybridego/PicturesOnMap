import { useEffect, useMemo, useState } from "react";
import { matchGpx } from "../lib/tauriApi";
import type {
  GpxTrack,
  MatchOptions,
  MatchSuggestion,
  Photo,
} from "../lib/types";

type Props = {
  track: GpxTrack;
  photos: Photo[];
  selectedIds: Set<string>;
  onApply: (suggestions: MatchSuggestion[]) => void;
  onFitTrack?: () => void;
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
  onApply,
  onFitTrack,
  onClose,
}: Props) {
  const timezones = useMemo(() => buildTimezones(), []);
  const defaultLocalMinutes = useMemo(
    () => -new Date().getTimezoneOffset(),
    [],
  );

  const [timezoneMinutes, setTimezoneMinutes] = useState(defaultLocalMinutes);
  const [shiftSign, setShiftSign] = useState<"+" | "-">("+");
  const [shiftMin, setShiftMin] = useState(0);
  const [shiftSec, setShiftSec] = useState(0);
  const [maxGapMinutes, setMaxGapMinutes] = useState(5);
  const [scope, setScope] = useState<"selected" | "all">(() =>
    selectedIds.size > 0 ? "selected" : "all",
  );
  const [overwriteGps, setOverwriteGps] = useState(false);

  const selectedCount = selectedIds.size;
  const totalCount = photos.length;

  // Only depend on selectedIds when scope === "selected" so clicking photos in "all" mode
  // does not re-serialize the GPX track over IPC.
  const effectiveSelectedIds = scope === "selected" ? selectedIds : null;

  const targetPhotos = useMemo(() => {
    let list = effectiveSelectedIds
      ? photos.filter((p) => effectiveSelectedIds.has(p.id))
      : photos;
    if (!overwriteGps) {
      list = list.filter((p) => !p.gps);
    }
    return list;
  }, [photos, effectiveSelectedIds, overwriteGps]);

  // A preview belongs to one exact set of inputs, including the track. Invalidate
  // it during render so Apply is safe even before the debounce timer starts.
  const request = useMemo(() => {
    const options: MatchOptions = {
      defaultOffsetMinutes: timezoneMinutes,
      clockShiftSeconds:
        (shiftSign === "-" ? -1 : 1) * (shiftMin * 60 + shiftSec),
      maxGapSeconds: maxGapMinutes * 60,
    };
    return { track, targetPhotos, options };
  }, [
    track,
    targetPhotos,
    timezoneMinutes,
    shiftSign,
    shiftMin,
    shiftSec,
    maxGapMinutes,
  ]);

  const [preview, setPreview] = useState<{
    request: typeof request;
    suggestions: MatchSuggestion[];
    error?: string;
  } | null>(null);
  const [retry, setRetry] = useState(0);
  const current = preview?.request === request ? preview : null;
  const suggestions = current?.suggestions;
  useEffect(() => {
    if (!request.targetPhotos.length) return;
    let active = true;
    const timer = window.setTimeout(async () => {
      try {
        const inputs = request.targetPhotos.map(
          ({ id, takenAt, takenOffset }) => ({
            photoId: id,
            takenAt,
            takenOffset,
          }),
        );
        const results = await matchGpx(request.track, inputs, request.options);
        if (active) setPreview({ request, suggestions: results });
      } catch (e) {
        if (active) setPreview({ request, suggestions: [], error: String(e) });
      }
    }, 300);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [request, retry]);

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
    <div
      data-testid="pom-gpx-panel"
      className="pointer-events-auto absolute inset-y-0 left-0 z-30 flex w-[min(308px,calc(100%-16px))] flex-col overflow-hidden border-r border-[#111113] bg-[#242426] text-[#e4e4e7] shadow-[4px_0_20px_rgba(0,0,0,0.42)]"
    >
      {/* Sticky header */}
      <div className="flex shrink-0 items-start justify-between gap-2 border-b border-[#111113] bg-[#2b2b2e] px-3.5 py-2.5">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5">
            <span
              className="h-2 w-2 shrink-0 rounded-[2px] bg-[#378ef0]"
              aria-hidden
            />
            <h3 className="truncate text-[13px] font-semibold tracking-tight text-[#f4f4f6]">
              GPX 트랙 맞추기
            </h3>
          </div>
          <p className="mt-0.5 text-[11px] leading-snug text-[#9c9ca4]">
            사진의 촬영 시각과 트랙을 비교해 위치를 찾습니다.
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="grid h-6 w-6 shrink-0 place-items-center rounded-[4px] text-xs text-[#9c9ca4] transition hover:bg-[#3f3f45] hover:text-[#f4f4f6]"
          title="닫기"
          aria-label="닫기"
        >
          ✕
        </button>
      </div>

      {/* Scrollable body */}
      <div className="pom-scroll min-h-0 flex-1 overflow-y-auto px-3.5 py-3">
        {/* Track summary well */}
        <div className="mb-3">
          <div className="mb-1.5 flex items-center justify-between gap-2">
            <p className="text-[10.5px] font-semibold uppercase tracking-[0.08em] text-[#9c9ca4]">
              트랙 정보
            </p>
            {onFitTrack && (
              <button
                type="button"
                onClick={onFitTrack}
                className="rounded-[3px] border border-[#3a3a3f] bg-[#343438] px-1.5 py-0.5 text-[10px] font-medium leading-none text-[#e4e4e7] transition hover:bg-[#3f3f45] hover:text-[#f4f4f6]"
                title="GPX 트랙 전체 범위로 지도 맞추기"
              >
                트랙 보기
              </button>
            )}
          </div>
          <div className="rounded-[4px] border border-[#3a3a3f] bg-[#18181a] px-2.5 py-2 text-xs text-[#e4e4e7]">
            <div className="flex items-center justify-between gap-2">
              <span className="truncate font-medium text-[#f4f4f6]">
                {track.name ?? "이름 없는 트랙"}
              </span>
              <span className="shrink-0 text-[11px] tabular-nums text-[#9c9ca4]">
                {track.pointCount}포인트 (시각 {track.timedCount})
              </span>
            </div>
            <p className="mt-1 font-mono text-[11px] tabular-nums text-[#9c9ca4]">
              {formatTrackRange(
                track.startUnix,
                track.endUnix,
                timezoneMinutes,
              )}
            </p>
          </div>
        </div>

        <div className="space-y-3 border-t border-[#3a3a3f] pt-3">
          {/* Camera timezone select */}
          <div>
            <label
              htmlFor="gpx-timezone"
              className="block text-[11px] font-semibold tracking-wide text-[#9c9ca4]"
            >
              카메라 시간대
            </label>
            <select
              id="gpx-timezone"
              value={timezoneMinutes}
              onChange={(e) => setTimezoneMinutes(Number(e.target.value))}
              className="mt-1.5 h-[28px] w-full rounded-[4px] border border-[#3a3a3f] bg-[#18181a] px-2 text-xs text-[#e4e4e7] transition focus:border-[#2680eb] focus:outline-none focus:ring-2 focus:ring-[#2680eb]/45"
            >
              {timezones.map((tz) => (
                <option
                  key={tz.offsetMinutes}
                  value={tz.offsetMinutes}
                  className="bg-[#18181a] text-[#e4e4e7]"
                >
                  {tz.label}
                </option>
              ))}
            </select>
            <p className="mt-1 text-[10.5px] leading-snug text-[var(--pom-muted)]">
              파일에 시간대 정보가 있는 사진은 파일 값을 우선 사용
            </p>
          </div>

          {/* Camera clock shift */}
          <div className="border-t border-[#3a3a3f] pt-3">
            <span className="block text-[11px] font-semibold tracking-wide text-[#9c9ca4]">
              카메라 시계 보정
            </span>
            <div className="mt-1.5 flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setShiftSign((s) => (s === "+" ? "-" : "+"))}
                className="h-[28px] w-[28px] shrink-0 rounded-[4px] border border-[#3a3a3f] bg-[#343438] font-mono text-xs font-semibold text-[#f4f4f6] transition hover:bg-[#3f3f45] active:bg-[#4a4a52]"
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
                    setShiftMin(
                      Math.min(
                        1440,
                        Math.max(0, Math.trunc(Number(e.target.value))),
                      ),
                    )
                  }
                  className="h-[28px] w-full rounded-[4px] border border-[#3a3a3f] bg-[#18181a] px-2 text-center text-xs tabular-nums text-[#e4e4e7] transition focus:border-[#2680eb] focus:outline-none focus:ring-2 focus:ring-[#2680eb]/45"
                />
                <span className="text-[11px] text-[#9c9ca4]">분</span>
              </label>
              <label className="flex flex-1 items-center gap-1">
                <input
                  type="number"
                  min={0}
                  max={59}
                  value={shiftSec}
                  onChange={(e) =>
                    setShiftSec(
                      Math.min(
                        59,
                        Math.max(0, Math.trunc(Number(e.target.value))),
                      ),
                    )
                  }
                  className="h-[28px] w-full rounded-[4px] border border-[#3a3a3f] bg-[#18181a] px-2 text-center text-xs tabular-nums text-[#e4e4e7] transition focus:border-[#2680eb] focus:outline-none focus:ring-2 focus:ring-[#2680eb]/45"
                />
                <span className="text-[11px] text-[#9c9ca4]">초</span>
              </label>
            </div>
          </div>

          {/* Max gap & target scope */}
          <div className="space-y-2.5 border-t border-[#3a3a3f] pt-3">
            <label className="flex items-center justify-between gap-2 text-xs text-[#e4e4e7]">
              <span className="shrink-0 text-[11px] font-semibold tracking-wide text-[#9c9ca4]">
                허용 간격
              </span>
              <span className="flex items-center gap-1.5">
                <input
                  type="number"
                  min={1}
                  max={1440}
                  value={maxGapMinutes}
                  onChange={(e) =>
                    setMaxGapMinutes(
                      Math.min(
                        1440,
                        Math.max(1, Math.trunc(Number(e.target.value))),
                      ),
                    )
                  }
                  className="h-[26px] w-16 rounded-[4px] border border-[#3a3a3f] bg-[#18181a] px-2 text-center text-xs tabular-nums text-[#e4e4e7] transition focus:border-[#2680eb] focus:outline-none focus:ring-2 focus:ring-[#2680eb]/45"
                />
                <span className="text-[11px] text-[#9c9ca4]">분</span>
              </span>
            </label>

            <label className="flex items-center justify-between gap-2 text-xs text-[#e4e4e7]">
              <span className="shrink-0 text-[11px] font-semibold tracking-wide text-[#9c9ca4]">
                대상
              </span>
              <select
                value={scope}
                onChange={(e) => setScope(e.target.value as "selected" | "all")}
                className="h-[26px] w-[164px] rounded-[4px] border border-[#3a3a3f] bg-[#18181a] px-2 text-xs text-[#e4e4e7] transition focus:border-[#2680eb] focus:outline-none focus:ring-2 focus:ring-[#2680eb]/45 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {(selectedCount > 0 || scope === "selected") && (
                  <option
                    value="selected"
                    className="bg-[#18181a] text-[#e4e4e7]"
                  >
                    선택한 {selectedCount}장
                  </option>
                )}
                <option value="all" className="bg-[#18181a] text-[#e4e4e7]">
                  전체 ({totalCount}장)
                </option>
              </select>
            </label>

            {/* Overwrite GPS checkbox */}
            <label className="flex cursor-pointer items-center gap-2 pt-0.5 text-xs text-[#e4e4e7]">
              <input
                type="checkbox"
                checked={overwriteGps}
                onChange={(e) => setOverwriteGps(e.target.checked)}
                className="h-3.5 w-3.5 rounded-[3px] accent-[#2680eb]"
              />
              <span>이미 위치가 있는 사진도 덮어쓰기</span>
            </label>
          </div>
        </div>

        {failures.length > 0 && (
          <div className="mt-3 border-t border-[#3a3a3f] pt-3">
            <p className="mb-1.5 text-[10.5px] font-semibold tracking-wide text-[#9c9ca4]">
              매칭 실패 ({failures.length})
            </p>
            <div className="pom-scroll max-h-24 overflow-y-auto rounded-[4px] border border-[#3a3a3f] bg-[#18181a] p-2">
              <div className="space-y-1">
                {failures.map((f) => (
                  <div
                    key={f.photoId}
                    className="flex items-center justify-between gap-2 text-[11px]"
                  >
                    <span className="truncate font-medium text-[#e4e4e7]">
                      {f.photoName}
                    </span>
                    <span className="shrink-0 text-[#e5534b]">{f.message}</span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Sticky footer */}
      <div className="shrink-0 border-t border-[#111113] bg-[#2b2b2e] px-3.5 py-2.5">
        <div
          role="status"
          className="text-[11.5px] tabular-nums text-[var(--pom-muted)]"
        >
          {totalCount === 0 ? (
            "사진을 먼저 가져오세요."
          ) : scope === "selected" && selectedCount === 0 ? (
            "사진을 선택하거나 대상을 전체로 바꾸세요."
          ) : targetPhotos.length === 0 ? (
            "대상 사진에 모두 위치가 있습니다."
          ) : current?.error ? (
            <span
              className="block truncate text-[#f28b82]"
              title={current.error}
            >
              매칭 실패 · {current.error}
            </span>
          ) : !suggestions ? (
            "촬영 시각을 비교하는 중…"
          ) : (
            `매칭 ${matchedCount}장 · 보간 ${interpolateCount} · 최근접 ${nearestCount} · 실패 ${failCount}`
          )}
        </div>
        <div className="mt-2 flex gap-2">
          <button
            type="button"
            disabled={!current?.error && matchedCount === 0}
            onClick={() => {
              if (current?.error) {
                setPreview(null);
                setRetry((n) => n + 1);
              } else if (suggestions) {
                onApply(suggestions);
              }
            }}
            className="pom-primary h-[30px] w-full px-3 text-xs"
          >
            {current?.error ? "다시 시도" : `적용 (${matchedCount})`}
          </button>
        </div>
      </div>
    </div>
  );
}
