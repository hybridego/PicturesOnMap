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
 * Docked Adobe Lightroom Classic Map Toolbar Strip (32px),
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
      className="pom-lr-toolbar pointer-events-auto relative z-20 flex h-[32px] shrink-0 items-center justify-between gap-2.5 border-t border-[var(--pom-seam)] px-3"
    >
      {/* Left: Lightroom Map Style + Breadcrumb + Attribution */}
      <div className="flex shrink-0 items-center gap-2">
        <div
          role="group"
          aria-label="지도 스타일"
          className="pom-lr-well flex h-[22px] items-stretch overflow-hidden rounded-[3px] p-[1px]"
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
                className={`h-full whitespace-nowrap rounded-[2px] px-2.5 text-[11px] leading-none transition ${
                  active
                    ? "bg-gradient-to-b from-[#555555] to-[#474747] font-semibold text-[var(--pom-ink-strong)] shadow-[inset_0_1px_0_rgba(255,255,255,0.12)]"
                    : "text-[var(--pom-muted)] hover:bg-[#303030] hover:text-[var(--pom-ink)]"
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
          className={`inline-flex h-[22px] items-center gap-1.5 whitespace-nowrap rounded-[3px] border px-2 text-[11px] leading-none transition ${
            showBreadcrumb
              ? "border-[#181818] bg-[#242424] font-semibold text-[var(--pom-map-accent-bright)] shadow-[inset_0_1px_2px_rgba(0,0,0,0.55)]"
              : "border-[#1b1b1b] bg-gradient-to-b from-[#454545] to-[#393939] text-[var(--pom-muted)] shadow-[inset_0_1px_0_rgba(255,255,255,0.08)] hover:from-[#505050] hover:to-[#434343] hover:text-[var(--pom-ink)]"
          }`}
          title="촬영 시각 순으로 핀을 점선으로 연결"
        >
          <span
            className={`h-1.5 w-1.5 rounded-full transition ${
              showBreadcrumb
                ? "bg-[var(--pom-map-accent)]"
                : "bg-[#707070]"
            }`}
            aria-hidden
          />
          경로
        </button>

        <span
          className="h-3.5 w-px shrink-0 bg-[#1a1a1a] shadow-[1px_0_0_rgba(255,255,255,0.06)]"
          aria-hidden
        />

        {backendWarning && (
          <div
            className="shrink-0 whitespace-nowrap rounded-[2px] border border-[var(--pom-danger)]/45 bg-[var(--pom-danger-soft)] px-1.5 py-0.5 text-[10px] font-medium leading-none text-[var(--pom-danger-ink)]"
            title="ExifTool 런타임을 실행할 수 없어 파일에 GPS를 저장할 수 없습니다"
          >
            ExifTool 확인 필요
          </div>
        )}
        {isWebglFallback && (
          <div
            className="shrink-0 whitespace-nowrap rounded-[2px] border border-[#1a1a1a] bg-[#363636] px-1.5 py-0.5 text-[10px] leading-none text-[var(--pom-muted)]"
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
            className="max-w-full truncate text-[11px] leading-none text-[var(--pom-muted)] select-none"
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

/** Compact beveled Lightroom Classic horizontal zoom stepper (− / +) + Fit All control. */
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
        className="flex h-[22px] items-stretch overflow-hidden rounded-[3px] border border-[#191919] bg-[#3d3d3d] shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]"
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
          className="grid w-[25px] place-items-center bg-gradient-to-b from-[#474747] to-[#3a3a3a] text-[var(--pom-ink)] transition enabled:hover:from-[#545454] enabled:hover:to-[#454545] enabled:hover:text-[var(--pom-ink-strong)] disabled:cursor-not-allowed disabled:opacity-35"
        >
          <MinusIcon />
        </button>
        <div className="w-px bg-[#1a1a1a]" />
        <button
          type="button"
          data-testid="pom-zoom-in"
          onClick={onZoomIn}
          disabled={!canZoomIn}
          aria-label="지도 확대"
          title="확대 (+)"
          className="grid w-[25px] place-items-center bg-gradient-to-b from-[#474747] to-[#3a3a3a] text-[var(--pom-ink)] transition enabled:hover:from-[#545454] enabled:hover:to-[#454545] enabled:hover:text-[var(--pom-ink-strong)] disabled:cursor-not-allowed disabled:opacity-35"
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
        className="pom-lr-btn inline-flex h-[22px] items-center gap-1.5 whitespace-nowrap rounded-[3px] px-2.5 text-[11px] font-medium leading-none"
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
      width="12"
      height="12"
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
      width="12"
      height="12"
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
      width="11"
      height="11"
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
