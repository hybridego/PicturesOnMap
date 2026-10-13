import { useEffect, useRef, useState } from "react";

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

export function AddressSearch({ onSelect }: Props) {
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<GeocodeHit[]>([]);
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const boxRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onDoc = (e: MouseEvent) => {
      if (!boxRef.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onDoc);
    return () => document.removeEventListener("mousedown", onDoc);
  }, []);

  useEffect(() => {
    const q = query.trim();
    if (q.length < 2) {
      setHits([]);
      setError(null);
      return;
    }

    const timer = window.setTimeout(async () => {
      abortRef.current?.abort();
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
        if (!res.ok) throw new Error(`검색 실패 (${res.status})`);
        const data = (await res.json()) as NominatimResult[];
        setHits(
          data.map((d) => ({
            displayName: d.display_name,
            lat: Number(d.lat),
            lon: Number(d.lon),
          })),
        );
        setOpen(true);
      } catch (e) {
        if ((e as Error).name === "AbortError") return;
        setError(e instanceof Error ? e.message : String(e));
        setHits([]);
      } finally {
        setLoading(false);
      }
    }, 450);

    return () => window.clearTimeout(timer);
  }, [query]);

  return (
    <div ref={boxRef} className="relative w-full max-w-md">
      <div className="flex items-center gap-2 rounded-full border border-[var(--pom-line)] bg-white/95 px-3 py-2 shadow-[var(--pom-shadow)] backdrop-blur">
        <SearchIcon />
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onFocus={() => hits.length && setOpen(true)}
          placeholder="주소·장소 검색"
          className="w-full bg-transparent text-sm outline-none placeholder:text-[var(--pom-muted)]"
          aria-label="주소 검색"
        />
        {loading && (
          <span className="text-[11px] text-[var(--pom-muted)]">검색 중…</span>
        )}
      </div>
      {open && (hits.length > 0 || error) && (
        <ul className="absolute left-0 right-0 top-[calc(100%+6px)] z-30 overflow-hidden rounded-2xl border border-[var(--pom-line)] bg-white shadow-[var(--pom-shadow)]">
          {error && (
            <li className="px-3 py-2 text-sm text-[var(--pom-danger)]">{error}</li>
          )}
          {hits.map((hit) => (
            <li key={`${hit.lat},${hit.lon},${hit.displayName}`}>
              <button
                type="button"
                className="block w-full truncate px-3 py-2.5 text-left text-sm hover:bg-[var(--pom-accent-soft)]"
                onClick={() => {
                  onSelect(hit);
                  setQuery(hit.displayName);
                  setOpen(false);
                }}
              >
                {hit.displayName}
              </button>
            </li>
          ))}
          <li className="border-t border-[var(--pom-line)] px-3 py-1.5 text-[10px] text-[var(--pom-muted)]">
            © OpenStreetMap Nominatim
          </li>
        </ul>
      )}
    </div>
  );
}

function SearchIcon() {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" aria-hidden>
      <circle cx="11" cy="11" r="6.5" stroke="var(--pom-muted)" strokeWidth="2" />
      <path d="M16.5 16.5 21 21" stroke="var(--pom-muted)" strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}
