import { useEffect, useMemo, useState } from "react";
import { matchGpx } from "../lib/tauriApi";
import { CloseIcon, TriangleDownIcon, TriangleRightIcon } from "./Icons";
import type {
  GpxTrack,
  MatchOptions,
  MatchSuggestion,
  Photo,
} from "../lib/types";

function clampInt(raw: string, min: number, max: number, fallback: number): number {
  if (raw.trim() === "") return fallback;
  const n = Number(raw);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.trunc(n)));
}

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

  const [trackSecOpen, setTrackSecOpen] = useState(true);
  const [clockSecOpen, setClockSecOpen] = useState(true);
  const [matchSecOpen, setMatchSecOpen] = useState(true);
  const [failSecOpen, setFailSecOpen] = useState(true);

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
  const hasClockShift = shiftMin !== 0 || shiftSec !== 0;

  return (
    <aside
      data-testid="pom-gpx-panel"
      aria-label="GPX 트랙 맞추기 패널"
      className="pointer-events-auto absolute inset-y-0 left-0 z-30 flex w-[min(308px,calc(100%-16px))] flex-col overflow-hidden border-r border-[var(--pom-seam)] bg-[var(--pom-surface)] text-[var(--pom-ink)] shadow-[4px_0_18px_rgba(0,0,0,0.42)]"
    >
      {/* Lightroom Side Panel Header Strip */}
      <div className="pom-lr-bar flex h-[30px] shrink-0 items-center justify-between gap-2 border-b border-[var(--pom-seam)] px-3">
        <div className="flex min-w-0 items-center gap-1.5">
          <span
            className="h-2 w-2 shrink-0 rounded-[1px] bg-[var(--pom-accent-strong)]"
            aria-hidden
          />
          <h3 className="truncate text-[12px] font-semibold tracking-tight text-[var(--pom-ink-strong)]">
            GPX 트랙 맞추기
          </h3>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {onFitTrack && (
            <button
              type="button"
              onClick={onFitTrack}
              className="pom-lr-btn h-[20px] rounded-[2px] px-1.5 text-[10px] font-medium leading-none"
              title="GPX 트랙 전체 범위로 지도 맞추기"
            >
              트랙 보기
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            className="grid h-5 w-5 shrink-0 place-items-center rounded-[2px] text-[var(--pom-muted)] transition hover:bg-[var(--pom-control-hover)] hover:text-[var(--pom-ink-strong)]"
            title="닫기"
            aria-label="닫기"
          >
            <CloseIcon size={10} />
          </button>
        </div>
      </div>

      {/* Scrollable Accordion Stack */}
      <div className="pom-scroll min-h-0 flex-1 overflow-y-auto">
        {/* Accordion 1: Track Summary */}
        <section>
          <button
            type="button"
            aria-expanded={trackSecOpen}
            onClick={() => setTrackSecOpen((v) => !v)}
            className="pom-lr-accordion flex h-[26px] w-full items-center gap-1.5 px-2.5 text-left text-[11.5px] font-semibold text-[var(--pom-ink-strong)]"
          >
            <span className="text-[var(--pom-muted)]">
              {trackSecOpen ? (
                <TriangleDownIcon size={8} />
              ) : (
                <TriangleRightIcon size={8} />
              )}
            </span>
            <span>트랙 정보</span>
          </button>
          {trackSecOpen && (
            <div className="px-3 py-2.5">
              <div className="pom-lr-well rounded-[2px] px-2.5 py-2 text-xs text-[var(--pom-ink)]">
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate font-medium text-[var(--pom-ink-strong)]">
                    {track.name ?? "이름 없는 트랙"}
                  </span>
                  <span className="shrink-0 text-[10.5px] tabular-nums text-[var(--pom-muted)]">
                    {track.pointCount}포인트 (시각 {track.timedCount})
                  </span>
                </div>
                <p className="mt-1 font-mono text-[10.5px] tabular-nums text-[var(--pom-subtle)]">
                  {formatTrackRange(
                    track.startUnix,
                    track.endUnix,
                    timezoneMinutes,
                  )}
                </p>
              </div>
            </div>
          )}
        </section>

        {/* Accordion 2: Timezone & Clock Shift */}
        <section>
          <button
            type="button"
            aria-expanded={clockSecOpen}
            onClick={() => setClockSecOpen((v) => !v)}
            className="pom-lr-accordion flex h-[26px] w-full items-center gap-1.5 px-2.5 text-left text-[11.5px] font-semibold text-[var(--pom-ink-strong)]"
          >
            <span className="text-[var(--pom-muted)]">
              {clockSecOpen ? (
                <TriangleDownIcon size={8} />
              ) : (
                <TriangleRightIcon size={8} />
              )}
            </span>
            <span>시간대 및 시계 보정</span>
          </button>
          {clockSecOpen && (
            <div className="space-y-2.5 px-3 py-2.5">
              <div>
                <label
                  htmlFor="gpx-timezone"
                  className="block text-[11px] font-medium text-[var(--pom-muted)]"
                >
                  카메라 시간대
                </label>
                <select
                  id="gpx-timezone"
                  value={timezoneMinutes}
                  onChange={(e) => setTimezoneMinutes(Number(e.target.value))}
                  className="pom-lr-well mt-1 h-[26px] w-full rounded-[2px] px-2 text-xs text-[var(--pom-ink)] transition focus:border-[var(--pom-accent)] focus:outline-none focus:ring-1 focus:ring-[var(--pom-ring)]"
                >
                  {timezones.map((tz) => (
                    <option
                      key={tz.offsetMinutes}
                      value={tz.offsetMinutes}
                      className="bg-[var(--pom-bg)] text-[var(--pom-ink)]"
                    >
                      {tz.label}
                    </option>
                  ))}
                </select>
                <p className="mt-1 text-[10px] leading-snug text-[var(--pom-subtle)]">
                  파일에 시간대 정보가 있는 사진은 파일 값을 우선 사용
                </p>
              </div>

              <div className="border-t border-[#363636] pt-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="block text-[11px] font-medium text-[var(--pom-muted)]">
                    카메라 시계 보정
                  </span>
                  {hasClockShift && (
                    <button
                      type="button"
                      onClick={() => {
                        setShiftSign("+");
                        setShiftMin(0);
                        setShiftSec(0);
                      }}
                      className="rounded-[2px] px-1.5 py-0.5 text-[10px] font-medium leading-none text-[var(--pom-link)] transition hover:bg-[var(--pom-accent-soft)]"
                    >
                      0초로
                    </button>
                  )}
                </div>
                <div className="mt-1.5 flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setShiftSign((s) => (s === "+" ? "-" : "+"))}
                    className="pom-lr-btn h-[25px] w-[26px] shrink-0 rounded-[2px] font-mono text-xs font-semibold text-[var(--pom-ink-strong)]"
                    title="부호 전환 (+ / −)"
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
                        setShiftMin(clampInt(e.target.value, 0, 1440, 0))
                      }
                      className="pom-lr-well h-[25px] w-full rounded-[2px] px-2 text-center text-xs tabular-nums text-[var(--pom-ink)] transition focus:border-[var(--pom-accent)] focus:outline-none focus:ring-1 focus:ring-[var(--pom-ring)]"
                    />
                    <span className="text-[11px] text-[var(--pom-muted)]">분</span>
                  </label>
                  <label className="flex flex-1 items-center gap-1">
                    <input
                      type="number"
                      min={0}
                      max={59}
                      value={shiftSec}
                      onChange={(e) =>
                        setShiftSec(clampInt(e.target.value, 0, 59, 0))
                      }
                      className="pom-lr-well h-[25px] w-full rounded-[2px] px-2 text-center text-xs tabular-nums text-[var(--pom-ink)] transition focus:border-[var(--pom-accent)] focus:outline-none focus:ring-1 focus:ring-[var(--pom-ring)]"
                    />
                    <span className="text-[11px] text-[var(--pom-muted)]">초</span>
                  </label>
                </div>
                <p className="mt-1 text-[10px] leading-snug text-[var(--pom-subtle)]">
                  카메라 시계가 느리면 +, 빠르면 −로 보정
                </p>
              </div>
            </div>
          )}
        </section>

        {/* Accordion 3: Match Options */}
        <section>
          <button
            type="button"
            aria-expanded={matchSecOpen}
            onClick={() => setMatchSecOpen((v) => !v)}
            className="pom-lr-accordion flex h-[26px] w-full items-center gap-1.5 px-2.5 text-left text-[11.5px] font-semibold text-[var(--pom-ink-strong)]"
          >
            <span className="text-[var(--pom-muted)]">
              {matchSecOpen ? (
                <TriangleDownIcon size={8} />
              ) : (
                <TriangleRightIcon size={8} />
              )}
            </span>
            <span>매칭 설정</span>
          </button>
          {matchSecOpen && (
            <div className="space-y-2.5 px-3 py-2.5">
              <label className="flex items-center justify-between gap-2 text-xs text-[var(--pom-ink)]">
                <span className="shrink-0 text-[11px] font-medium text-[var(--pom-muted)]">
                  허용 간격
                </span>
                <span className="flex items-center gap-1.5">
                  <input
                    type="number"
                    min={1}
                    max={1440}
                    value={maxGapMinutes}
                    onChange={(e) =>
                      setMaxGapMinutes(clampInt(e.target.value, 1, 1440, 1))
                    }
                    className="pom-lr-well h-[25px] w-16 rounded-[2px] px-2 text-center text-xs tabular-nums text-[var(--pom-ink)] transition focus:border-[var(--pom-accent)] focus:outline-none focus:ring-1 focus:ring-[var(--pom-ring)]"
                  />
                  <span className="text-[11px] text-[var(--pom-muted)]">분</span>
                </span>
              </label>

              <label className="flex items-center justify-between gap-2 text-xs text-[var(--pom-ink)]">
                <span className="shrink-0 text-[11px] font-medium text-[var(--pom-muted)]">
                  대상
                </span>
                <select
                  value={scope}
                  onChange={(e) => setScope(e.target.value as "selected" | "all")}
                  className="pom-lr-well h-[25px] w-[164px] rounded-[2px] px-2 text-xs text-[var(--pom-ink)] transition focus:border-[var(--pom-accent)] focus:outline-none focus:ring-1 focus:ring-[var(--pom-ring)] disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {(selectedCount > 0 || scope === "selected") && (
                    <option
                      value="selected"
                      className="bg-[var(--pom-bg)] text-[var(--pom-ink)]"
                    >
                      선택한 {selectedCount}장
                    </option>
                  )}
                  <option
                    value="all"
                    className="bg-[var(--pom-bg)] text-[var(--pom-ink)]"
                  >
                    전체 ({totalCount}장)
                  </option>
                </select>
              </label>

              <label className="flex cursor-pointer items-center gap-2 pt-0.5 text-[11.5px] text-[var(--pom-ink)]">
                <input
                  type="checkbox"
                  checked={overwriteGps}
                  onChange={(e) => setOverwriteGps(e.target.checked)}
                  className="h-3.5 w-3.5 rounded-[2px] accent-[var(--pom-accent)]"
                />
                <span>이미 위치가 있는 사진도 덮어쓰기</span>
              </label>
            </div>
          )}
        </section>

        {/* Accordion 4: Failures (when any) */}
        {failures.length > 0 && (
          <section>
            <button
              type="button"
              aria-expanded={failSecOpen}
              onClick={() => setFailSecOpen((v) => !v)}
              className="pom-lr-accordion flex h-[26px] w-full items-center gap-1.5 px-2.5 text-left text-[11.5px] font-semibold text-[var(--pom-ink-strong)]"
            >
              <span className="text-[var(--pom-muted)]">
                {failSecOpen ? (
                  <TriangleDownIcon size={8} />
                ) : (
                  <TriangleRightIcon size={8} />
                )}
              </span>
              <span>매칭 실패 ({failures.length})</span>
            </button>
            {failSecOpen && (
              <div className="px-3 py-2">
                <div className="pom-scroll pom-lr-well max-h-24 overflow-y-auto rounded-[2px] p-2">
                  <div className="space-y-1">
                    {failures.map((f) => (
                      <div
                        key={f.photoId}
                        className="flex items-center justify-between gap-2 text-[11px]"
                      >
                        <span className="truncate font-medium text-[var(--pom-ink)]">
                          {f.photoName}
                        </span>
                        <span className="shrink-0 text-[var(--pom-danger-ink)]">
                          {f.message}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            )}
          </section>
        )}
      </div>

      {/* Beveled Lightroom Footer */}
      <div className="pom-lr-toolbar shrink-0 border-t border-[var(--pom-seam)] px-3 py-2.5">
        <div
          role="status"
          className="text-[11px] tabular-nums text-[var(--pom-muted)]"
        >
          {totalCount === 0 ? (
            "사진을 먼저 가져오세요."
          ) : scope === "selected" && selectedCount === 0 ? (
            "사진을 선택하거나 대상을 전체로 바꾸세요."
          ) : targetPhotos.length === 0 ? (
            "대상 사진에 모두 위치가 있습니다."
          ) : current?.error ? (
            <span
              className="block truncate text-[var(--pom-danger-ink)]"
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
            className="pom-primary h-[28px] w-full border border-[#0f488f] px-3 text-xs"
          >
            {current?.error ? "다시 시도" : `적용 (${matchedCount})`}
          </button>
        </div>
      </div>
    </aside>
  );
}
