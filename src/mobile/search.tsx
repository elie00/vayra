import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { CalendarRange, Check, Clock, Download, Loader2, Search, Tag, X } from "lucide-react";
import { topMovies, topSeries, type Meta } from "@/lib/cinemeta";
import { MOVIE_GENRES, TV_GENRES } from "@/lib/feed/tags";
import { useT } from "@/lib/i18n";
import { emptySearchOutcome, useSearch } from "@/lib/search-context";
import { searchInputKind } from "@/lib/search-input";
import { useView } from "@/lib/view";
import { AddonHits } from "@/components/search/addon-hits";
import { AddonResults } from "@/components/search/addon-results";
import { animeHitMeta } from "@/components/search/anime-row";
import { LiveTvRow } from "@/components/search/live-tv-row";
import { MagnetCard } from "@/components/search/magnet-card";
import { PeopleRow } from "@/components/search/people-row";
import { PersonalIntentPanel } from "@/components/search/personal-intent-panel";
import { readPersonalTitleStatus } from "@/components/search/personal-state";
import { UrlCard } from "@/components/search/url-card";
import { haptic } from "./haptics";
import { previewMeta } from "./meta-preview";
import "@/components/search/search-field.css";

/**
 * Search on a phone, as streaming apps do it rather than the Mac's floating
 * field: the Search tab, a full page with a compact field and the keyboard up.
 * Before typing it offers recent searches, what's trending and genres; from
 * the first letter, people and a poster grid. A title opens its quick look over
 * the results, so dismissing it lands back on them. The query, history and
 * sources are the desktop search's (SearchProvider).
 */
export function MobileSearch() {
  const { open, setOpen, query, setQuery, results, status, sources, clear, retry, recent, recordRecent, removeRecent, clearRecent } = useSearch();
  const { openFilter } = useView();
  const t = useT();
  const inputRef = useRef<HTMLInputElement>(null);
  const trending = useTrending(open);

  useEffect(() => {
    if (!open) return;
    const id = window.setTimeout(() => inputRef.current?.focus(), 60);
    return () => window.clearTimeout(id);
  }, [open]);

  if (!open) return null;

  const trimmed = query.trim();
  const close = () => {
    if (trimmed && results) recordRecent(query);
    setOpen(false);
  };
  const pick = (meta: Meta) => {
    if (trimmed) recordRecent(query);
    inputRef.current?.blur();
    previewMeta(meta);
  };
  const inputKind = searchInputKind(trimmed);
  const titles = results && trimmed ? resultTitles(results) : [];
  const people = results && trimmed ? results.people : [];
  const liveTv = results && trimmed ? results.liveTv : [];
  const addons = results && trimmed ? results.addons : [];
  const addonGroups = results && trimmed ? results.addonGroups : [];
  const intent = results && trimmed ? results.intent : null;
  const searching = !!trimmed && inputKind === "text" && (status === "typing" || status === "loading");
  const outcome = emptySearchOutcome(status, sources);
  const hasAnyHit =
    titles.length > 0 ||
    people.length > 0 ||
    liveTv.length > 0 ||
    addons.length > 0 ||
    addonGroups.length > 0 ||
    intent != null;
  const nothing = status !== "error" && outcome === "no-match" && !hasAnyHit;

  const onIntent = () => {
    if (!intent) return;
    if (intent.kind === "genre") {
      const id = (intent.mediaType === "movie" ? MOVIE_GENRES : TV_GENRES)[intent.genre];
      if (typeof id === "number") {
        recordRecent(query);
        openFilter({ kind: "genre", mediaType: intent.mediaType, name: intent.genre, id });
        setOpen(false);
      }
      return;
    }
    if (intent.kind === "year") {
      recordRecent(query);
      openFilter({ kind: "year", mediaType: "movie", value: intent.year });
      setOpen(false);
    }
  };

  return createPortal(
    <div role="region" aria-label={t("Search")} className="vayra-search fixed inset-0 z-[200] flex flex-col [background:var(--vayra-canvas-bg,var(--color-canvas))]">
      <div className="shrink-0 pt-[var(--harbor-status-bar,1.75rem)]">
        <div className="flex h-[72px] items-center px-4">
          <label data-search-field className="flex h-14 min-w-0 flex-1 items-center gap-3 rounded-full border border-edge-soft/70 bg-ink/[0.08] ps-4 pe-2 backdrop-blur-md transition-colors focus-within:border-accent/60">
            <Search size={18} strokeWidth={2} className="shrink-0 text-ink-subtle" />
            <input
              ref={inputRef}
              type="search"
              inputMode="search"
              enterKeyHint="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Escape") {
                  if (query) clear();
                  else close();
                  return;
                }
                if (e.key !== "Enter" || e.nativeEvent.isComposing) return;
                if (trimmed) recordRecent(query);
                inputRef.current?.blur();
              }}
              placeholder={t("Titles, people, genres")}
              aria-label={t("Search")}
              autoComplete="off"
              autoCorrect="off"
              spellCheck={false}
              className="h-full min-w-0 flex-1 bg-transparent type-body text-ink outline-none placeholder:text-ink-subtle focus:outline-none focus-visible:outline-none [&::-webkit-search-cancel-button]:hidden"
            />
            {searching && <Loader2 aria-hidden size={16} className="shrink-0 animate-spin text-ink-subtle" />}
            {query && (
              <button
                type="button"
                onClick={() => {
                  clear();
                  inputRef.current?.focus();
                }}
                aria-label={t("Clear")}
                className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full text-ink-subtle transition-colors active:bg-elevated active:text-ink"
              >
                <X size={16} strokeWidth={2.4} />
              </button>
            )}
          </label>
        </div>
      </div>

      {/* Search is a tab: the tab bar stays over the bottom of the page. */}
      <div className="min-h-0 grow basis-0 overflow-y-auto overscroll-contain px-4 pb-[calc(1.5rem+var(--harbor-tabbar,0px))]">
        {!trimmed && (
          <div className="flex flex-col gap-8 pt-2">
            {recent.length > 0 && (
              <section className="flex flex-col gap-1">
                <SectionTitle
                  action={
                    <button
                      type="button"
                      onClick={() => {
                        haptic("tick");
                        clearRecent();
                      }}
                      className="-me-2 flex min-h-11 shrink-0 items-center rounded-full px-2 whitespace-nowrap type-caption font-medium text-ink-subtle active:bg-elevated active:text-ink"
                    >
                      {t("Clear history")}
                    </button>
                  }
                >
                  {t("Recent searches")}
                </SectionTitle>
                {recent.slice(0, 6).map((q) => (
                  <div key={q} className="flex items-center gap-3">
                    <button
                      type="button"
                      onClick={() => setQuery(q)}
                      className="flex min-w-0 flex-1 items-center gap-3 py-2.5 text-start type-callout text-ink active:opacity-60"
                    >
                      <Clock size={17} strokeWidth={2} className="shrink-0 text-ink-subtle" />
                      <span className="truncate">{q}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => removeRecent(q)}
                      aria-label={t("Remove {name}", { name: q })}
                      className="-me-3 flex h-12 w-12 items-center justify-center rounded-full text-ink-subtle active:bg-elevated"
                    >
                      <X size={16} strokeWidth={2.2} />
                    </button>
                  </div>
                ))}
              </section>
            )}
            <TrendingRails trending={trending} onPick={pick} />
          </div>
        )}

        {inputKind === "magnet" && (
          <div className="pt-2">
            <MagnetCard raw={trimmed} onClose={close} />
          </div>
        )}
        {inputKind === "video" && (
          <div className="pt-2">
            <UrlCard raw={trimmed} onClose={close} />
          </div>
        )}

        {inputKind === "link" && (
          <p role="status" className="pt-2 type-callout text-ink-muted">
            {t("This link cannot be opened here. Use a direct video URL such as a link ending in .mp4.")}
          </p>
        )}

        {trimmed && inputKind === "text" && (
          <div className="flex flex-col gap-7 pt-2">
            {status === "error" && !hasAnyHit && (
              <div role="alert" className="flex flex-col items-start gap-3">
                <p className="type-callout text-ink-muted">
                  {t(outcome === "unavailable" ? "Search could not be completed. Check your connection and try again." : "Some sources did not respond, so a match may be missing.")}
                </p>
                <button
                  type="button"
                  onClick={() => {
                    retry();
                    inputRef.current?.focus();
                  }}
                  className="h-12 rounded-full bg-ink/[0.10] px-5 type-callout font-medium text-ink active:bg-elevated"
                >
                  {t("Retry search")}
                </button>
              </div>
            )}
            {intent && (intent.kind === "year" || intent.kind === "genre") && (
              <button
                type="button"
                onClick={onIntent}
                className="flex min-h-12 items-center gap-3 rounded-2xl border border-edge-soft bg-elevated/80 px-4 py-3 text-start type-callout font-medium text-ink active:bg-elevated"
              >
                {intent.kind === "year" ? (
                  <CalendarRange size={17} className="shrink-0 text-accent" />
                ) : (
                  <Tag size={17} className="shrink-0 text-accent" />
                )}
                <span className="truncate">{intent.label}</span>
              </button>
            )}
            {intent &&
              (intent.kind === "time_budget" ||
                intent.kind === "personal" ||
                intent.kind === "scene_memory") && (
              <PersonalIntentPanel intent={intent} onClose={close} />
            )}
            {liveTv.length > 0 && <LiveTvRow items={liveTv} onClose={close} />}
            {people.length > 0 && <PeopleRow people={people} onClose={close} />}
            {titles.length > 0 && (
              <section className="flex flex-col gap-3">
                <SectionTitle>{t("Movies & shows")}</SectionTitle>
                <div className="grid grid-cols-3 gap-x-3 gap-y-4">
                  {titles.map((m) => (
                    <PosterTile key={m.id} meta={m} onPick={pick} />
                  ))}
                </div>
              </section>
            )}
            {addons.length > 0 && <AddonHits hits={addons} onClose={close} />}
            {addonGroups.length > 0 && <AddonResults groups={addonGroups} onClose={close} />}
            {searching && !hasAnyHit && (
              <div aria-hidden className="grid grid-cols-3 gap-x-3 gap-y-4">
                {Array.from({ length: 6 }).map((_, i) => (
                  <span key={i} className="aspect-[2/3] animate-pulse rounded-lg bg-elevated" />
                ))}
              </div>
            )}
            {nothing && (
              <div role="status" className="flex flex-col gap-8">
                <div className="flex flex-col gap-1.5 pt-4 text-center">
                  <span className="type-body font-semibold text-ink">{t("No matches for \"{query}\"", { query: trimmed })}</span>
                  <span className="type-footnote text-ink-muted">{t("Try another spelling, a person or a genre.")}</span>
                </div>
                <TrendingRails trending={trending} onPick={pick} />
              </div>
            )}
          </div>
        )}
      </div>
    </div>,
    document.body,
  );
}

type SearchResults = NonNullable<ReturnType<typeof useSearch>["results"]>;

/** Every title the search found, best match first, once each. */
export function resultTitles(results: SearchResults): Meta[] {
  const seen = new Set<string>();
  const out: Meta[] = [];
  const candidates = [results.topMatch?.meta, ...results.movies, ...results.series, ...results.anime.map(animeHitMeta)];
  for (const m of candidates) {
    if (!m || typeof m.id !== "string" || seen.has(m.id)) continue;
    seen.add(m.id);
    out.push(m);
  }
  return out;
}

// What's trending, as streaming apps fill their search page before a query:
// Cinemeta's top shows and movies, each its own rail. Loaded on first open.
type Trending = { series: Meta[]; movies: Meta[] };

function useTrending(open: boolean): Trending {
  const [items, setItems] = useState<Trending>({ series: [], movies: [] });
  const loaded = items.series.length + items.movies.length > 0;
  useEffect(() => {
    if (!open || loaded) return;
    let cancelled = false;
    Promise.all([topSeries(), topMovies()])
      .then(([series, movies]) => {
        if (cancelled) return;
        const usable = (list: Meta[]) => list.filter((m) => m.poster).slice(0, 16);
        setItems({ series: usable(series), movies: usable(movies) });
      })
      .catch(() => { /* No poster rails; the search field still works. */ });
    return () => {
      cancelled = true;
    };
  }, [open, loaded]);
  return items;
}

function TrendingRails({ trending, onPick }: { trending: Trending; onPick: (meta: Meta) => void }) {
  const t = useT();
  return (
    <>
      <PosterRail title={t("Trending shows")} items={trending.series} onPick={onPick} />
      <PosterRail title={t("Trending movies")} items={trending.movies} onPick={onPick} />
    </>
  );
}

// Large posters, a little over two across, as HBO Max lays out its search page.
function PosterRail({ title, items, onPick }: { title: string; items: Meta[]; onPick: (meta: Meta) => void }) {
  if (items.length === 0) return null;
  return (
    <section className="flex flex-col gap-3">
      <SectionTitle>{title}</SectionTitle>
      <div className="-mx-4 flex snap-x snap-mandatory gap-3 overflow-x-auto px-4 [scroll-padding-inline:1rem] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        {items.map((m) => (
          <button
            key={m.id}
            type="button"
            onClick={() => onPick(m)}
            aria-label={m.name}
            className="relative aspect-[2/3] w-[44%] shrink-0 snap-start overflow-hidden rounded-lg bg-elevated ring-1 ring-[var(--cinema-rule)] transition-transform active:scale-[0.97]"
          >
            <img src={m.poster} alt="" decoding="async" loading="lazy" className="absolute inset-0 h-full w-full object-cover" />
          </button>
        ))}
      </div>
    </section>
  );
}

function PosterTile({ meta, onPick }: { meta: Meta; onPick: (meta: Meta) => void }) {
  const t = useT();
  const personal = readPersonalTitleStatus(meta);
  const progressLabel = personal.inProgress
    ? typeof personal.inProgress.season === "number" && typeof personal.inProgress.episode === "number"
      ? `S${personal.inProgress.season} E${personal.inProgress.episode}`
      : personal.inProgress.pct != null
        ? `${personal.inProgress.pct}%`
        : t("In progress")
    : null;
  return (
    <button type="button" onClick={() => onPick(meta)} className="flex min-w-0 flex-col gap-1.5 text-start transition-transform active:scale-[0.97]">
      <span className="relative aspect-[2/3] w-full overflow-hidden rounded-lg bg-elevated ring-1 ring-[var(--cinema-rule)]">
        {meta.poster ? (
          <img src={meta.poster} alt="" decoding="async" loading="lazy" className="absolute inset-0 h-full w-full object-cover" />
        ) : (
          <span className="absolute inset-0 flex items-center p-2 text-center type-caption font-medium text-ink-muted">{meta.name}</span>
        )}
        {(progressLabel || personal.watched || personal.offline) && (
          <span className="absolute inset-x-1.5 top-1.5 flex flex-wrap items-center gap-1">
            {progressLabel && (
              <span
                data-personal-badge="in-progress"
                className="rounded-md bg-black/80 px-1.5 py-0.5 text-[10px] font-semibold text-accent backdrop-blur-sm"
              >
                {progressLabel}
              </span>
            )}
            {personal.watched && (
              <span
                data-personal-badge="watched"
                aria-label={t("Watched")}
                className="inline-flex items-center gap-0.5 rounded-md bg-black/80 px-1.5 py-0.5 text-[10px] font-medium text-white/90 backdrop-blur-sm"
              >
                <Check size={9} strokeWidth={2.6} />
                {t("Watched")}
              </span>
            )}
            {personal.offline && (
              <span
                data-personal-badge="offline"
                aria-label={t("Offline")}
                className="inline-flex items-center rounded-md bg-black/80 p-1 text-white/90 backdrop-blur-sm"
              >
                <Download size={10} strokeWidth={2.3} />
              </span>
            )}
          </span>
        )}
        {personal.inProgress?.pct != null && (
          <span aria-hidden className="absolute inset-x-0 bottom-0 h-1 bg-black/65">
            <span className="block h-full bg-accent" style={{ width: `${personal.inProgress.pct}%` }} />
          </span>
        )}
      </span>
      <span className="line-clamp-2 type-footnote font-medium leading-snug text-ink" dir="auto">
        {meta.name}
      </span>
    </button>
  );
}

function SectionTitle({ children, action }: { children: React.ReactNode; action?: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-2">
      <h2 className="min-w-0 truncate type-title-3 font-semibold tracking-[-0.01em] text-ink">{children}</h2>
      {action}
    </div>
  );
}
