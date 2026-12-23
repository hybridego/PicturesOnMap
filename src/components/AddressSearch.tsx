import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { parseCoordinateInput } from "../lib/coords";
import { CloseIcon } from "./Icons";

export type GeocodeHit = {
  displayName: string;
  lat: number;
  lon: number;
};

type Props = {
  onSelect: (hit: GeocodeHit) => void;
};

type NominatimResult = {
  display_name: string;
  lat: string;
  lon: string;
};

const LISTBOX_ID = "pom-address-listbox";

export const AddressSearch = memo(function AddressSearch({ onSelect }: Props) {
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<GeocodeHit[]>([]);
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [hasSearched, setHasSearched] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);

  const nextSearchAt = useRef(0);
  const abortRef = useRef<AbortController | null>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const skipQueryRef = useRef<string | null>(null);

  useEffect(() => {
    const onDoc = (e: MouseEvent) => {
      if (!boxRef.current?.contains(e.target as Node)) {
        setOpen(false);
        setActiveIndex(-1);
      }
    };
    document.addEventListener("mousedown", onDoc);
    return () => document.removeEventListener("mousedown", onDoc);
  }, []);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
      abortRef.current = null;
    };
  }, []);

  const parsedCoordHit = useMemo<GeocodeHit | null>(() => {
    const gps = parseCoordinateInput(query);
    if (!gps) return null;
    return {
      displayName: `좌표로 이동: ${gps.lat.toFixed(5)}, ${gps.lon.toFixed(5)}`,
      lat: gps.lat,
      lon: gps.lon,
    };
  }, [query]);

  useEffect(() => {
    if (skipQueryRef.current !== null && skipQueryRef.current === query) {
      skipQueryRef.current = null;
      return;
    }

    if (parsedCoordHit) {
      abortRef.current?.abort();
      abortRef.current = null;
      setLoading(false);
      setError(null);
      setHasSearched(false);
      setHits([parsedCoordHit]);
      setActiveIndex(0);
      setOpen(true);
      return;
    }

    const q = query.trim();
    if (q.length < 2) {
      abortRef.current?.abort();
      abortRef.current = null;
      setLoading(false);
      setHits([]);
      setError(null);
      setHasSearched(false);
      setOpen(false);
      setActiveIndex(-1);
      return;
    }

    // Drop stale options before a new query can be confirmed with Enter.
    setHits([]);
    setHasSearched(false);
    setActiveIndex(-1);
    setError(null);
    setLoading(false);
    const timer = window.setTimeout(
      async () => {
        nextSearchAt.current = Date.now() + 1000;
        const ac = new AbortController();
        abortRef.current = ac;
        setLoading(true);
        setError(null);
        try {
          // Nominatim usage policy: identify app, 1 req/s (debounced), no bulk scraping.
          const url = new URL("https://nominatim.openstreetmap.org/search");
          url.searchParams.set("q", q);
          url.searchParams.set("format", "json");
          url.searchParams.set("limit", "5");
          url.searchParams.set("addressdetails", "0");
          const res = await fetch(url.toString(), {
            signal: ac.signal,
            headers: {
              Accept: "application/json",
            },
          });
          if (abortRef.current !== ac) return;
          if (!res.ok) throw new Error(`검색 실패 (${res.status})`);
          const data = (await res.json()) as NominatimResult[];
          if (abortRef.current !== ac) return;
          const parsed = data.map((d) => ({
            displayName: d.display_name,
            lat: Number(d.lat),
            lon: Number(d.lon),
          }));
          setHits(parsed);
          setHasSearched(true);
          setActiveIndex(parsed.length > 0 ? 0 : -1);
          setOpen(document.activeElement === inputRef.current);
        } catch (e) {
          if ((e as Error).name === "AbortError" || abortRef.current !== ac) {
            return;
          }
          setError(e instanceof Error ? e.message : String(e));
          setHits([]);
          setHasSearched(true);
          setActiveIndex(-1);
          setOpen(document.activeElement === inputRef.current);
        } finally {
          if (abortRef.current === ac) {
            setLoading(false);
          }
        }
      },
      Math.max(450, nextSearchAt.current - Date.now()),
    );

    return () => {
      window.clearTimeout(timer);
      abortRef.current?.abort();
      abortRef.current = null;
    };
  }, [query, parsedCoordHit]);

  const selectHit = useCallback(
    (hit: GeocodeHit) => {
      abortRef.current?.abort();
      abortRef.current = null;
      setLoading(false);
      skipQueryRef.current = hit.displayName;
      onSelect(hit);
      setQuery(hit.displayName);
      setOpen(false);
      setActiveIndex(-1);
    },
    [onSelect],
  );

  const handleClear = useCallback(() => {
    abortRef.current?.abort();
    abortRef.current = null;
    skipQueryRef.current = null;
    setQuery("");
    setHits([]);
    setError(null);
    setHasSearched(false);
    setLoading(false);
    setOpen(false);
    setActiveIndex(-1);
    inputRef.current?.focus();
  }, []);

  const showDropdown =
    open && (hits.length > 0 || error !== null || (hasSearched && !loading));

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.nativeEvent.isComposing) return;
    if (e.key === "ArrowDown") {
      if (!showDropdown && hits.length > 0) {
        e.preventDefault();
        setOpen(true);
        setActiveIndex(0);
      } else if (showDropdown && hits.length > 0) {
        e.preventDefault();
        setActiveIndex((prev) => (prev + 1) % hits.length);
      }
      return;
    }

    if (e.key === "ArrowUp") {
      if (showDropdown && hits.length > 0) {
        e.preventDefault();
        setActiveIndex((prev) => (prev <= 0 ? hits.length - 1 : prev - 1));
      }
      return;
    }

    if (e.key === "Enter") {
      if (showDropdown && activeIndex >= 0 && hits[activeIndex]) {
        e.preventDefault();
        selectHit(hits[activeIndex]);
      }
      return;
    }

    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      if (showDropdown) {
        setOpen(false);
        setActiveIndex(-1);
      } else if (query.length > 0) {
        handleClear();
      } else {
        inputRef.current?.blur();
      }
    }
  };

  return (
    <div
      ref={boxRef}
      className="relative w-full"
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) setOpen(false);
      }}
    >
      <div className="flex h-[28px] items-center gap-1.5 rounded-[4px] border border-[var(--pom-line)] bg-[var(--pom-bg)] px-2.5 shadow-[inset_0_1px_2px_rgba(0,0,0,0.35)] transition focus-within:border-[var(--pom-accent)] focus-within:ring-2 focus-within:ring-[var(--pom-ring)]">
        <SearchIcon />
        <input
          ref={inputRef}
          type="text"
          role="combobox"
          aria-expanded={showDropdown}
          aria-controls={LISTBOX_ID}
          aria-autocomplete="list"
          aria-activedescendant={
            showDropdown && activeIndex >= 0
              ? `pom-address-opt-${activeIndex}`
              : undefined
          }
          aria-label="주소 검색"
          value={query}
          onChange={(e) => {
            skipQueryRef.current = null;
            setQuery(e.target.value);
          }}
          onFocus={() => {
            if (hits.length > 0 || error || hasSearched) setOpen(true);
          }}
          onKeyDown={handleKeyDown}
          placeholder="주소·장소·좌표 검색"
          className="min-w-0 flex-1 bg-transparent text-[12px] text-[var(--pom-ink)] outline-none placeholder:text-[var(--pom-subtle)]"
        />
        {loading && (
          <span className="shrink-0 text-[10.5px] text-[var(--pom-subtle)]">
            검색 중…
          </span>
        )}
        {query.length > 0 && (
          <button
            type="button"
            data-testid="pom-search-clear"
            onClick={handleClear}
            aria-label="검색어 지우기"
            title="지우기"
            className="grid h-[18px] w-[18px] shrink-0 place-items-center rounded-[3px] text-[var(--pom-subtle)] transition hover:bg-[var(--pom-control)] hover:text-[var(--pom-ink-strong)]"
          >
            <CloseIcon size={10} />
          </button>
        )}
      </div>

      {showDropdown && (
        <ul
          id={LISTBOX_ID}
          role="listbox"
          className="pom-pop-in absolute left-0 right-0 top-[calc(100%+4px)] z-40 min-w-[220px] overflow-hidden rounded-[6px] border border-[var(--pom-line)] bg-[var(--pom-surface-elev)] py-1 text-[var(--pom-ink)] shadow-[var(--pom-shadow)]"
        >
          {error && (
            <li className="px-3 py-1.5 text-[11.5px] text-[var(--pom-danger-ink)]">
              {error}
            </li>
          )}
          {!error && hits.length === 0 && hasSearched && !loading && (
            <li className="px-3 py-2.5 text-center text-[11.5px] text-[var(--pom-muted)]">
              검색 결과가 없습니다
            </li>
          )}
          {hits.map((hit, idx) => {
            const isActive = idx === activeIndex;
            return (
              <li
                key={`${hit.lat},${hit.lon},${hit.displayName}`}
                id={`pom-address-opt-${idx}`}
                role="option"
                aria-selected={isActive}
                className="px-1"
              >
                <button
                  type="button"
                  tabIndex={-1}
                  title={hit.displayName}
                  onMouseEnter={() => setActiveIndex(idx)}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => selectHit(hit)}
                  className={`flex w-full items-center gap-2 truncate rounded-[4px] px-2.5 py-1.5 text-left text-[12px] transition ${
                    isActive
                      ? "bg-[var(--pom-primary)] font-medium text-white"
                      : "text-[var(--pom-ink)] hover:bg-[var(--pom-control)]"
                  }`}
                >
                  <span className="truncate">{hit.displayName}</span>
                </button>
              </li>
            );
          })}
          {!parsedCoordHit && (
            <li className="mt-1 border-t border-[var(--pom-line)] px-3 pb-1 pt-1.5 text-[10px] text-[var(--pom-subtle)]">
              © OpenStreetMap Nominatim
            </li>
          )}
        </ul>
      )}
    </div>
  );
});

function SearchIcon() {
  return (
    <svg
      width="13"
      height="13"
      viewBox="0 0 24 24"
      fill="none"
      className="shrink-0 text-[var(--pom-subtle)]"
      aria-hidden
    >
      <circle cx="11" cy="11" r="6.5" stroke="currentColor" strokeWidth="2" />
      <path
        d="M16.5 16.5 21 21"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
      />
    </svg>
  );
}
