import { ChevronRight } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { fetchGenreSample } from "@/lib/feed";
import { MOVIE_GENRES } from "@/lib/feed/tags";
import { useT } from "@/lib/i18n";
import { isMobileTauri } from "@/lib/platform";
import { useSettings } from "@/lib/settings";
import { setItemWithRecovery } from "@/lib/storage-recovery";
import { useView } from "@/lib/view";
import { Row } from "./row";

const GENRE_HUE: Record<string, number> = {
  Action: 24,
  Adventure: 145,
  Animation: 205,
  Comedy: 285,
  Crime: 245,
  Documentary: 155,
  Drama: 235,
  Family: 95,
  Fantasy: 310,
  History: 55,
  Horror: 15,
  Music: 330,
  Mystery: 215,
  Romance: 355,
  "Sci-Fi": 265,
  Thriller: 205,
  War: 250,
  Western: 45,
};

const TILES: string[] = [
  "Action",
  "Adventure",
  "Thriller",
  "Crime",
  "Drama",
  "Romance",
  "Mystery",
  "Sci-Fi",
  "Fantasy",
  "Horror",
  "Comedy",
  "Family",
  "Animation",
  "Western",
  "War",
  "History",
  "Documentary",
  "Music",
];

const GENRE_BACKDROP_STORAGE_KEY = "vayra.discover.genre-backdrops.v1";
const BACKDROP_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const backdropCache = new Map<string, string | null>();
const usedBackdrops = new Set<string>();
let saveTimer: number | null = null;

function hydrateGenreBackdropCache(): void {
  if (typeof localStorage === "undefined") return;
  try {
    const raw = localStorage.getItem(GENRE_BACKDROP_STORAGE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw) as Record<string, { url: string | null; t: number }>;
    if (!parsed || typeof parsed !== "object") return;
    const now = Date.now();
    for (const [k, entry] of Object.entries(parsed)) {
      if (entry && typeof entry.t === "number" && now - entry.t < BACKDROP_TTL_MS) {
        backdropCache.set(k, entry.url ?? null);
        if (entry.url) usedBackdrops.add(entry.url);
      }
    }
  } catch {
    /* ignore corrupt cache */
  }
}

function scheduleGenreBackdropSave(): void {
  if (typeof window === "undefined" || typeof localStorage === "undefined") return;
  if (saveTimer != null) window.clearTimeout(saveTimer);
  saveTimer = window.setTimeout(() => {
    saveTimer = null;
    const now = Date.now();
    const out: Record<string, { url: string | null; t: number }> = {};
    for (const [k, url] of backdropCache) {
      out[k] = { url, t: now };
    }
    setItemWithRecovery(GENRE_BACKDROP_STORAGE_KEY, JSON.stringify(out));
  }, 500);
}

hydrateGenreBackdropCache();

export function GenreTiles() {
  const t = useT();
  return (
    <Row
      title={t("Browse by Genre")}
      min={isMobileTauri() ? 220 : 272}
      shape="tile"
      arrowsAlways
      scrollKey="discover:genres"
      alwaysActive
    >
      {TILES.map((g, idx) => (
        <GenreTile key={g} genre={g} eager={idx < 6} />
      ))}
    </Row>
  );
}

function GenreTile({ genre, eager = false }: { genre: string; eager?: boolean }) {
  const { settings } = useSettings();
  const { openFilter } = useView();
  const t = useT();
  const ref = useRef<HTMLButtonElement>(null);
  const cacheKey = `${settings.tmdbKey ? "tmdb" : "cinemeta"}:${genre}`;
  const [inView, setInView] = useState(() => Boolean(eager) || backdropCache.has(cacheKey));
  const [backdrop, setBackdrop] = useState<string | null>(() => backdropCache.get(cacheKey) ?? null);
  const [loaded, setLoaded] = useState(false);
  const imgRef = useRef<HTMLImageElement | null>(null);
  const handleImgRef = useCallback((el: HTMLImageElement | null) => {
    imgRef.current = el;
    if (el && el.complete && el.naturalWidth > 0) setLoaded(true);
  }, []);

  const hue = GENRE_HUE[genre] ?? 235;
  const from = `oklch(0.28 0.055 ${hue})`;
  const to = `oklch(0.13 0.025 ${hue})`;

  useEffect(() => {
    if (inView) return;
    const el = ref.current;
    if (!el) return;
    if (typeof IntersectionObserver === "undefined") {
      setInView(true);
      return;
    }
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setInView(true);
          io.disconnect();
        }
      },
      { rootMargin: "450px" },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [inView]);

  useEffect(() => {
    if (!inView) return;
    if (backdropCache.has(cacheKey)) {
      setBackdrop(backdropCache.get(cacheKey) ?? null);
      return;
    }
    let cancelled = false;
    fetchGenreSample(settings.tmdbKey, genre)
      .then((list) => {
        if (cancelled) return;
        const candidates = list.map((m) => m.background).filter((u): u is string => Boolean(u));
        const picked = candidates.find((u) => !usedBackdrops.has(u)) ?? candidates[0] ?? null;
        if (picked) usedBackdrops.add(picked);
        backdropCache.set(cacheKey, picked);
        scheduleGenreBackdropSave();
        setBackdrop(picked);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [inView, cacheKey, genre, settings.tmdbKey]);

  useEffect(() => {
    const el = imgRef.current;
    if (backdrop && el && el.complete && el.naturalWidth > 0) {
      setLoaded(true);
    } else {
      setLoaded(false);
    }
  }, [backdrop]);

  const onOpen = () => {
    const id = MOVIE_GENRES[genre];
    if (id == null) return;
    openFilter({ kind: "genre", mediaType: "movie", name: genre, id });
  };

  return (
    <button
      ref={ref}
      type="button"
      onClick={onOpen}
      className="group/tile relative aspect-[16/10] w-full cursor-pointer overflow-hidden rounded-xl bg-elevated text-start shadow-[0_14px_32px_-18px_rgba(0,0,0,0.82),inset_0_1px_0_rgba(255,255,255,0.08)] ring-1 ring-inset ring-white/[0.08] transition-[transform,box-shadow] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] hover:-translate-y-0.5 hover:ring-white/[0.18] hover:shadow-[0_22px_44px_-16px_rgba(0,0,0,0.92),inset_0_1px_0_rgba(255,255,255,0.14)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60 focus-visible:ring-offset-2 focus-visible:ring-offset-canvas motion-reduce:transition-none motion-reduce:hover:translate-y-0"
    >
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0"
        style={{ background: `linear-gradient(150deg, ${from}, ${to})` }}
      />
      {backdrop && (
        <img
          ref={handleImgRef}
          src={backdrop}
          alt=""
          loading={eager ? "eager" : "lazy"}
          fetchPriority={eager ? "high" : undefined}
          decoding="async"
          draggable={false}
          data-on={loaded ? "true" : "false"}
          onLoad={() => setLoaded(true)}
          className="absolute inset-0 h-full w-full object-cover object-center opacity-0 transition-[opacity,transform] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] group-hover/tile:scale-[1.035] data-[on=true]:opacity-100 motion-reduce:transition-none motion-reduce:group-hover/tile:scale-100"
        />
      )}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 bottom-0 h-[68%] bg-gradient-to-t from-[#0c141b]/95 via-[#0c141b]/48 to-transparent"
      />
      <div className="absolute inset-x-4 bottom-3.5 z-10 flex items-end justify-between gap-2.5 max-sm:inset-x-3 max-sm:bottom-2.5">
        <h3 className="min-w-0 flex-1 line-clamp-2 font-display text-[19px] font-semibold leading-[1.15] tracking-[-0.022em] text-white drop-shadow-[0_2px_12px_rgba(0,0,0,0.75)] max-sm:text-[15.5px] max-sm:leading-[1.2]">
          {t(genre)}
        </h3>
        <span
          className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-white/[0.1] text-white/80 ring-1 ring-inset ring-white/[0.12] backdrop-blur-md transition-[background-color,color,transform] duration-200 group-hover/tile:translate-x-0.5 group-hover/tile:bg-white/[0.18] group-hover/tile:text-white motion-reduce:transition-none motion-reduce:group-hover/tile:translate-x-0"
          aria-hidden
        >
          <ChevronRight size={13} strokeWidth={2.4} className="dir-icon" />
        </span>
      </div>
    </button>
  );
}
