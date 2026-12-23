import { memo } from "react";
import { ESRI_SAT_ATTRIBUTION } from "../lib/tileSources";
import type { BaseMapMode } from "../lib/types";

type MapControlsProps = {
  onZoomIn: () => void;
  onZoomOut: () => void;
  onFitAll: () => void;
  canZoomIn: boolean;
  canZoomOut: boolean;
  placedCount: number;
};

type MapToolbarProps = MapControlsProps & {
  baseMap: BaseMapMode;
  onBaseMapChange: (mode: BaseMapMode) => void;
  showBreadcrumb: boolean;
  onToggleBreadcrumb: () => void;
  statusHint: string | null;
  backendWarning: boolean;
  isWebglFallback: boolean;
};

/**
 * Docked Adobe Lightroom Classic Map Toolbar Strip (~34px),
 * anchored directly between the Map stage and the Filmstrip tray.
 *
 * Left: Map style (지도|위성), Breadcrumb (경로), system badges, attribution
 * Center: Contextual status hint (flex-1 truncate)
 * Right: Horizontal Zoom (−/+) stepper + Fit All (모두 보기)
 */
export const MapToolbar = memo(function MapToolbar({
  baseMap,
  onBaseMapChange,
  showBreadcrumb,
  onToggleBreadcrumb,
  statusHint,
  backendWarning,
  isWebglFallback,
  onZoomIn,
  onZoomOut,
  onFitAll,
  canZoomIn,
  canZoomOut,
  placedCount,
}: MapToolbarProps) {
  return (
    <div
      data-testid="pom-map-toolbar"
      className="pointer-events-auto relative z-20 flex h-[34px] shrink-0 items-center justify-between gap-2.5 border-t border-[var(--pom-seam)] bg-[var(--pom-surface)] px-3 shadow-[inset_0_1px_0_var(--pom-line-subtle)]"
    >
      {/* Left: Lightroom Map Style + Breadcrumb + Attribution */}
      <div className="flex shrink-0 items-center gap-2">
        <div
          role="group"
          aria-label="지도 스타일"
          className="flex h-[24px] items-stretch overflow-hidden rounded-[4px] border border-[var(--pom-line)] bg-[var(--pom-bg)] p-[1px]"
        >
          {(
            [
              ["map", "지도"],
              ["satellite", "위성"],
            ] as const
          ).map(([mode, label]) => {
            const active = baseMap === mode;
            return (
              <button
                key={mode}
                type="button"
                aria-pressed={active}
                onClick={() => onBaseMapChange(mode)}
                className={`h-full whitespace-nowrap rounded-[3px] px-2.5 text-[11.5px] leading-none transition ${
                  active
                    ? "bg-[var(--pom-control-active)] font-medium text-[var(--pom-ink-strong)] shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]"
                    : "text-[var(--pom-muted)] hover:bg-[var(--pom-control)] hover:text-[var(--pom-ink)]"
                }`}
              >
                {label}
              </button>
            );
          })}
        </div>

        <button
          type="button"
          role="switch"
          aria-checked={showBreadcrumb}
          onClick={onToggleBreadcrumb}
          className={`inline-flex h-[24px] items-center gap-1.5 whitespace-nowrap rounded-[4px] border px-2 text-[11.5px] leading-none transition ${
            showBreadcrumb
              ? "border-[var(--pom-map-accent)]/55 bg-[var(--pom-map-accent)]/15 font-medium text-[var(--pom-map-accent-bright)]"
              : "border-[var(--pom-line)] bg-[var(--pom-control)]/55 text-[var(--pom-muted)] hover:bg-[var(--pom-control)] hover:text-[var(--pom-ink)]"
          }`}
          title="촬영 시각 순으로 핀을 점선으로 연결"
        >
          <span
            className={`h-1.5 w-1.5 rounded-full transition ${
              showBreadcrumb
                ? "bg-[var(--pom-map-accent)]"
                : "bg-[var(--pom-subtle)]/50"
            }`}
            aria-hidden
          />
          경로
        </button>

        <span className="h-3.5 w-px shrink-0 bg-[var(--pom-line)]" aria-hidden />

        {backendWarning && (
          <div
            className="shrink-0 whitespace-nowrap rounded-[3px] border border-[var(--pom-danger)]/45 bg-[var(--pom-danger-soft)] px-1.5 py-0.5 text-[10px] font-medium leading-none text-[var(--pom-danger-ink)]"
            title="exiftool이 설치되어 있지 않아 GPS 읽기/쓰기가 불가합니다"
          >
            exiftool 필요
          </div>
        )}
        {isWebglFallback && (
          <div
            className="shrink-0 whitespace-nowrap rounded-[3px] border border-[var(--pom-line)] bg-[var(--pom-control)] px-1.5 py-0.5 text-[10px] leading-none text-[var(--pom-muted)]"
            title="WebGL 불가 → DOM 타일 폴백"
          >
            DOM 타일
          </div>
        )}

        <MapAttribution baseMap={baseMap} />
      </div>

      {/* Center: Truncated contextual status hint */}
      <div className="flex min-w-0 flex-1 items-center justify-center">
        {statusHint && (
          <div
            data-testid="pom-status-hint"
            title={statusHint}
            className="max-w-full truncate text-[11.5px] leading-none text-[var(--pom-muted)] select-none"
          >
            {statusHint}
          </div>
        )}
      </div>

      {/* Right: Horizontal Zoom stepper (− / +) + Fit All */}
      <MapControls
        onZoomIn={onZoomIn}
        onZoomOut={onZoomOut}
        onFitAll={onFitAll}
        canZoomIn={canZoomIn}
        canZoomOut={canZoomOut}
        placedCount={placedCount}
      />
    </div>
  );
});

/** Compact dark Lightroom horizontal zoom stepper (− / +) + Fit All control. */
export const MapControls = memo(function MapControls({
  onZoomIn,
  onZoomOut,
  onFitAll,
  canZoomIn,
  canZoomOut,
  placedCount,
}: MapControlsProps) {
  const hasPlaced = placedCount > 0;

  return (
    <div
      data-testid="pom-map-controls"
      className="flex shrink-0 items-center gap-1.5"
    >
      <div
        className="flex h-[24px] items-stretch overflow-hidden rounded-[4px] border border-[var(--pom-line)] bg-[var(--pom-control)]"
        role="group"
        aria-label="지도 확대·축소"
      >
        <button
          type="button"
          data-testid="pom-zoom-out"
          onClick={onZoomOut}
          disabled={!canZoomOut}
          aria-label="지도 축소"
          title="축소 (−)"
          className="grid w-[26px] place-items-center text-[var(--pom-ink)] transition enabled:hover:bg-[var(--pom-control-hover)] enabled:hover:text-[var(--pom-ink-strong)] disabled:cursor-not-allowed disabled:opacity-35"
        >
          <MinusIcon />
        </button>
        <div className="w-px bg-[var(--pom-seam)]" />
        <button
          type="button"
          data-testid="pom-zoom-in"
          onClick={onZoomIn}
          disabled={!canZoomIn}
          aria-label="지도 확대"
          title="확대 (+)"
          className="grid w-[26px] place-items-center text-[var(--pom-ink)] transition enabled:hover:bg-[var(--pom-control-hover)] enabled:hover:text-[var(--pom-ink-strong)] disabled:cursor-not-allowed disabled:opacity-35"
        >
          <PlusIcon />
        </button>
      </div>

      <button
        type="button"
        data-testid="pom-fit-all"
        onClick={onFitAll}
        disabled={!hasPlaced}
        aria-label="모두 보기"
        title={
          hasPlaced
            ? `배치된 사진 ${placedCount}장 모두 보기 (F)`
            : "배치된 사진이 없습니다"
        }
        className="inline-flex h-[24px] items-center gap-1.5 whitespace-nowrap rounded-[4px] border border-[var(--pom-line)] bg-[var(--pom-control)] px-2.5 text-[11.5px] font-medium leading-none text-[var(--pom-ink)] transition enabled:hover:border-[var(--pom-control-border-hover)] enabled:hover:bg-[var(--pom-control-hover)] enabled:hover:text-[var(--pom-ink-strong)] disabled:cursor-not-allowed disabled:opacity-40"
      >
        <FitIcon active={hasPlaced} />
        <span>모두 보기</span>
      </button>
    </div>
  );
});

/** Subtle inline tile attribution inside the docked Lightroom Map Toolbar. */
export const MapAttribution = memo(function MapAttribution({
  baseMap,
}: {
  baseMap: BaseMapMode;
}) {
  const isSatellite = baseMap === "satellite";
  const shortText = isSatellite
    ? "© Esri, Maxar, Earthstar Geographics"
    : "© OpenStreetMap contributors";
  const fullTitle = isSatellite ? ESRI_SAT_ATTRIBUTION : shortText;

  return (
    <div
      data-testid="pom-attribution"
      title={fullTitle}
      className="max-w-[130px] truncate text-[10.5px] leading-none text-[var(--pom-subtle)] select-none md:max-w-[165px] xl:max-w-[215px]"
    >
      {shortText}
    </div>
  );
});

function PlusIcon() {
  return (
    <svg
      width="13"
      height="13"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.2"
      strokeLinecap="round"
      aria-hidden
    >
      <path d="M12 5v14M5 12h14" />
    </svg>
  );
}

function MinusIcon() {
  return (
    <svg
      width="13"
      height="13"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.2"
      strokeLinecap="round"
      aria-hidden
    >
      <path d="M5 12h14" />
    </svg>
  );
}

function FitIcon({ active }: { active: boolean }) {
  return (
    <svg
      width="12"
      height="12"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.1"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={active ? "text-[var(--pom-map-accent-bright)]" : undefined}
      aria-hidden
    >
      <path d="M8 3H5a2 2 0 0 0-2 2v3m18 0V5a2 2 0 0 0-2-2h-3m0 18h3a2 2 0 0 0 2-2v-3M3 16v3a2 2 0 0 0 2 2h3" />
    </svg>
  );
}
