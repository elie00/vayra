import { useCallback, useEffect, useRef, useState } from "react";
import { useT } from "@/lib/i18n";
import { isMobileTauri } from "@/lib/platform";
import { tmdbDiscover } from "@/lib/providers/tmdb";
import { useSettings } from "@/lib/settings";
import { setItemWithRecovery } from "@/lib/storage-recovery";
import { useView } from "@/lib/view";
import { Row } from "./row";

type Lang = { iso: string; name: string; endonym: string; hue: number };

const LANGS: Lang[] = [
  { iso: "ko", name: "Korean", endonym: "한국어", hue: 24 },
  { iso: "ja", name: "Japanese", endonym: "日本語", hue: 350 },
  { iso: "es", name: "Spanish", endonym: "Español", hue: 55 },
  { iso: "fr", name: "French", endonym: "Français", hue: 255 },
  { iso: "zh", name: "Chinese", endonym: "中文", hue: 14 },
  { iso: "hi", name: "Hindi", endonym: "हिन्दी", hue: 300 },
  { iso: "de", name: "German", endonym: "Deutsch", hue: 42 },
  { iso: "it", name: "Italian", endonym: "Italiano", hue: 148 },
  { iso: "pt", name: "Portuguese", endonym: "Português", hue: 132 },
  { iso: "tr", name: "Turkish", endonym: "Türkçe", hue: 200 },
  { iso: "sv", name: "Swedish", endonym: "Svenska", hue: 228 },
  { iso: "da", name: "Danish", endonym: "Dansk", hue: 5 },
  { iso: "no", name: "Norwegian", endonym: "Norsk", hue: 245 },
  { iso: "ru", name: "Russian", endonym: "Русский", hue: 340 },
  { iso: "pl", name: "Polish", endonym: "Polski", hue: 170 },
  { iso: "th", name: "Thai", endonym: "ไทย", hue: 318 },
  { iso: "nl", name: "Dutch", endonym: "Nederlands", hue: 78 },
  { iso: "ar", name: "Arabic", endonym: "العربية", hue: 165 },
];

const LANG_BACKDROP_STORAGE_KEY = "vayra.discover.lang-backdrops.v1";
const BACKDROP_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const langBackdropCache = new Map<string, string | null>();
const usedLangBackdrops = new Set<string>();
let saveTimer: number | null = null;

function hydrateLangBackdropCache(): void {
  if (typeof localStorage === "undefined") return;
  try {
    const raw = localStorage.getItem(LANG_BACKDROP_STORAGE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw) as Record<string, { url: string | null; t: number }>;
    if (!parsed || typeof parsed !== "object") return;
    const now = Date.now();
    for (const [k, entry] of Object.entries(parsed)) {
      if (entry && typeof entry.t === "number" && now - entry.t < BACKDROP_TTL_MS) {
        langBackdropCache.set(k, entry.url ?? null);
        if (entry.url) usedLangBackdrops.add(entry.url);
      }
    }
  } catch {
    /* ignore corrupt cache */
  }
}

function scheduleLangBackdropSave(): void {
  if (typeof window === "undefined" || typeof localStorage === "undefined") return;
  if (saveTimer != null) window.clearTimeout(saveTimer);
  saveTimer = window.setTimeout(() => {
    saveTimer = null;
    const now = Date.now();
    const out: Record<string, { url: string | null; t: number }> = {};
    for (const [k, url] of langBackdropCache) {
      out[k] = { url, t: now };
    }
    setItemWithRecovery(LANG_BACKDROP_STORAGE_KEY, JSON.stringify(out));
  }, 500);
}

hydrateLangBackdropCache();

export function LanguageTiles() {
  const t = useT();
  return (
    <Row
      title={t("Browse by Language")}
      min={isMobileTauri() ? 220 : 272}
      shape="tile"
      arrowsAlways
      scrollKey="discover:languages"
      alwaysActive
    >
      {LANGS.map((l, idx) => (
        <LanguageTile key={l.iso} lang={l} eager={idx < 6} />
      ))}
    </Row>
  );
}

function LanguageTile({ lang, eager = false }: { lang: Lang; eager?: boolean }) {
  const { settings } = useSettings();
  const { openFilter } = useView();
  const t = useT();
  const ref = useRef<HTMLButtonElement>(null);
  const cacheKey = `${settings.tmdbKey ? "tmdb" : "none"}:${lang.iso}`;
  const [inView, setInView] = useState(() => Boolean(eager) || langBackdropCache.has(cacheKey));
  const [backdrop, setBackdrop] = useState<string | null>(() => langBackdropCache.get(cacheKey) ?? null);
  const [loaded, setLoaded] = useState(false);
  const imgRef = useRef<HTMLImageElement | null>(null);
  const handleImgRef = useCallback((el: HTMLImageElement | null) => {
    imgRef.current = el;
    if (el && el.complete && el.naturalWidth > 0) setLoaded(true);
  }, []);

  const from = `oklch(0.28 0.055 ${lang.hue})`;
  const to = `oklch(0.13 0.025 ${lang.hue})`;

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
    if (!inView || !settings.tmdbKey) return;
    if (langBackdropCache.has(cacheKey)) {
      setBackdrop(langBackdropCache.get(cacheKey) ?? null);
      return;
    }
    let cancelled = false;
    void (async () => {
      const movieList = await tmdbDiscover(settings.tmdbKey, "movie", {
        with_original_language: lang.iso,
        sort_by: "popularity.desc",
        "vote_count.gte": "150",
      }).catch(() => []);
      if (cancelled) return;
      let candidates = movieList.map((m) => m.background).filter((u): u is string => Boolean(u));
      if (candidates.length === 0) {
        const tvList = await tmdbDiscover(settings.tmdbKey, "tv", {
          with_original_language: lang.iso,
          sort_by: "popularity.desc",
          "vote_count.gte": "100",
        }).catch(() => []);
        if (cancelled) return;
        candidates = tvList.map((m) => m.background).filter((u): u is string => Boolean(u));
      }
      const picked = candidates.find((u) => !usedLangBackdrops.has(u)) ?? candidates[0] ?? null;
      if (picked) usedLangBackdrops.add(picked);
      langBackdropCache.set(cacheKey, picked);
      scheduleLangBackdropSave();
      setBackdrop(picked);
    })();
    return () => {
      cancelled = true;
    };
  }, [inView, cacheKey, lang.iso, settings.tmdbKey]);

  useEffect(() => {
    const el = imgRef.current;
    if (backdrop && el && el.complete && el.naturalWidth > 0) {
      setLoaded(true);
    } else {
      setLoaded(false);
    }
  }, [backdrop]);

  const displayName = t(lang.name);
  const pillLabel =
    lang.endonym.toLowerCase() !== displayName.toLowerCase()
      ? lang.endonym
      : lang.iso.toUpperCase();

  return (
    <button
      ref={ref}
      type="button"
      onClick={() =>
        openFilter({ kind: "language", mediaType: "movie", name: lang.name, iso: lang.iso })
      }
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
          {displayName}
        </h3>
        <span className="inline-flex shrink-0 items-center rounded-full bg-white/[0.12] px-2.5 py-0.5 text-[11.5px] font-medium leading-snug text-white/92 ring-1 ring-inset ring-white/[0.1] backdrop-blur-md max-sm:px-2 max-sm:text-[10.5px]">
          {pillLabel}
        </span>
      </div>
    </button>
  );
}
