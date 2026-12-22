import { Check, ChevronDown, Play } from "lucide-react";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import type { Meta } from "@/lib/cinemeta";
import { EpisodeWatchedMenu, type WatchedMenuTarget } from "@/components/episode-watched-menu";
import { getEpisodeProgress } from "@/lib/episode-progress";
import { manualWatchedVersion, subscribeManualWatched } from "@/lib/manual-watched";
import { getLastSeason, setLastSeason } from "@/lib/last-season";
import { lastPlayedEpisode } from "@/lib/resume";
import { Poster } from "@/components/poster";
import { useSettings } from "@/lib/settings";
import { SPOILER_TEXT_CLASS, SPOILER_THUMB_CLASS, spoilerMaskFor, type SpoilerMask } from "@/lib/spoilers";
import { useLocalAwareSeriesPlay } from "@/lib/local-library/use-series-play";
import { useT, getUiLanguage } from "@/lib/i18n";
import { EpisodeDownloadButton } from "./episode-download-button";

type Translator = (key: string, vars?: Record<string, string | number>) => string;

type CinemetaVideo = NonNullable<Meta["videos"]>[number];
const EMPTY_WATCHED = new Set<string>();

function pickDefaultSeason(metaId: string, seasons: number[]): number {
  const has = (n: number) => seasons.includes(n);
  const saved = getLastSeason(metaId);
  if (saved != null && has(saved)) return saved;
  const lp = lastPlayedEpisode(metaId);
  if (lp && has(lp.season)) return lp.season;
  const real = seasons.filter((s) => s > 0);
  return real[real.length - 1] ?? seasons[seasons.length - 1] ?? 1;
}

export function CinemetaEpisodes({
  meta,
  videos,
}: {
  meta: Meta;
  videos: NonNullable<Meta["videos"]>;
}) {
  const t = useT();
  const { settings } = useSettings();
  const mwVersion = useSyncExternalStore(subscribeManualWatched, manualWatchedVersion);
  const [watchedMenu, setWatchedMenu] = useState<WatchedMenuTarget | null>(null);
  const openWatchedMenu = (e: React.MouseEvent, season: number, episode: number, watched: boolean) => {
    e.preventDefault();
    setWatchedMenu({ x: e.clientX, y: e.clientY, season, episode, watched });
  };
  const grouped = useMemo(() => {
    const map = new Map<number, CinemetaVideo[]>();
    const flat: CinemetaVideo[] = [];
    for (const v of videos) {
      if (v.season == null || (v.episode ?? v.number) == null) {
        flat.push(v);
        continue;
      }
      const arr = map.get(v.season) ?? [];
      arr.push(v);
      map.set(v.season, arr);
    }
    const numbered = Array.from(map.entries())
      .sort(([a], [b]) => a - b)
      .map(([s, eps]) => ({
        seasonNumber: s,
        episodes: eps.slice().sort((a, b) => ((a.episode ?? a.number) ?? 0) - ((b.episode ?? b.number) ?? 0)),
      }));
    if (flat.length > 0 && numbered.length === 0) {
      flat.sort((a, b) => (a.released ?? "").localeCompare(b.released ?? ""));
      return [{ seasonNumber: -1, episodes: flat }];
    }
    return numbered;
  }, [videos]);

  const allEpisodesOrdered = useMemo(
    () =>
      grouped.flatMap((g) =>
        g.episodes.map((ep, i) => ({
          season: ep.season ?? 0,
          episode: ep.episode ?? ep.number ?? (ep.season == null ? i + 1 : 1),
        })),
      ),
    [grouped],
  );

  const [active, setActive] = useState<number>(() =>
    pickDefaultSeason(meta.id, grouped.map((g) => g.seasonNumber)),
  );
  const userPickedRef = useRef(false);

  useEffect(() => {
    userPickedRef.current = false;
  }, [meta.id]);

  useEffect(() => {
    if (userPickedRef.current) return;
    setActive(pickDefaultSeason(meta.id, grouped.map((g) => g.seasonNumber)));
  }, [meta.id, grouped.length, grouped]);

  const activeEps = useMemo(
    () => grouped.find((g) => g.seasonNumber === active)?.episodes ?? [],
    [grouped, active],
  );
  const watchedMap = useMemo(() => {
    void mwVersion;
    const map = new Map<string, boolean>();
    const imdbKey = meta.id.startsWith("tt") ? meta.id : null;
    for (let i = 0; i < activeEps.length; i += 1) {
      const ep = activeEps[i];
      const season = ep.season ?? 0;
      const epNumber = ep.episode ?? ep.number ?? (ep.season == null ? i + 1 : 1);
      map.set(`${season}:${epNumber}`, getEpisodeProgress(meta.id, season, epNumber, null, imdbKey, EMPTY_WATCHED).watched);
    }
    return map;
  }, [activeEps, meta.id, mwVersion]);
  const nextUpKey = useMemo(() => {
    for (let i = 0; i < activeEps.length; i += 1) {
      const ep = activeEps[i];
      const season = ep.season ?? 0;
      const epNumber = ep.episode ?? ep.number ?? (ep.season == null ? i + 1 : 1);
      const key = `${season}:${epNumber}`;
      if (!watchedMap.get(key)) return key;
    }
    return null;
  }, [activeEps, watchedMap]);

  if (grouped.length === 0) return null;

  return (
    <div data-episodes className="flex scroll-mt-24 flex-col gap-6">
      <div className="flex items-end justify-between gap-6">
        <h3 className="text-[22px] font-medium tracking-tight text-ink">{t("Episodes")}</h3>
        {grouped.length > 1 && (
          <SeasonDropdown
            seasons={grouped.map((g) => g.seasonNumber)}
            active={active}
            onChange={(n) => {
              userPickedRef.current = true;
              setLastSeason(meta.id, n);
              setActive(n);
            }}
          />
        )}
      </div>
      <p className="text-[13px] text-ink-subtle">
        {activeEps.length === 1
          ? t("{n} episode", { n: activeEps.length })
          : t("{n} episodes", { n: activeEps.length })}
      </p>
      <div className="flex flex-col gap-1">
        {activeEps.map((ep, i) => {
          const season = ep.season ?? 0;
          const epNumber = ep.episode ?? ep.number ?? (ep.season == null ? i + 1 : 1);
          const key = `${season}:${epNumber}`;
          const watched = watchedMap.get(key) === true;
          return (
            <CinemetaEpisodeRow
              key={ep.id ?? `${ep.season ?? "x"}-${ep.episode ?? i}`}
              meta={meta}
              ep={ep}
              flatIndex={ep.season == null ? i + 1 : undefined}
              watched={watched}
              spoiler={spoilerMaskFor(settings, { watched, isNextUp: key === nextUpKey })}
              onContextMenu={openWatchedMenu}
            />
          );
        })}
      </div>
      {watchedMenu && (
        <EpisodeWatchedMenu
          metaId={meta.id}
          meta={{ type: "series", name: meta.name, poster: meta.poster, background: meta.background }}
          target={watchedMenu}
          allEpisodes={allEpisodesOrdered}
          onClose={() => setWatchedMenu(null)}
        />
      )}
    </div>
  );
}

export function CinemetaEpisodeRow({
  meta,
  ep,
  flatIndex,
  watched = false,
  spoiler,
  onContextMenu,
}: {
  meta: Meta;
  ep: CinemetaVideo;
  flatIndex?: number;
  watched?: boolean;
  spoiler?: SpoilerMask;
  onContextMenu?: (e: React.MouseEvent, season: number, episode: number, watched: boolean) => void;
}) {
  const t = useT();
  const playLocalAware = useLocalAwareSeriesPlay();
  const { settings } = useSettings();
  const aired = ep.released ?? ep.firstAired ?? null;
  const epNumber = ep.episode ?? ep.number ?? flatIndex ?? 1;
  const season = ep.season ?? 0;
  const effectiveWatched =
    watched ||
    getEpisodeProgress(meta.id, season, epNumber, null, meta.id.startsWith("tt") ? meta.id : null, EMPTY_WATCHED).watched;
  const mask = spoiler ?? spoilerMaskFor(settings, { watched: effectiveWatched, isNextUp: false });
  const playEpisode = {
    season: ep.season ?? 0,
    episode: epNumber,
    name: ep.name || ep.title || undefined,
    videoId: ep.id || undefined,
    still: ep.thumbnail || undefined,
    overview: undefined,
  };
  const rawTitle = ep.name || ep.title || formatAired(aired) || t("Episode {n}", { n: epNumber });
  return (
    <div
      data-no-card-ring
      onContextMenu={onContextMenu ? (e) => onContextMenu(e, season, epNumber, effectiveWatched) : undefined}
      className="group flex items-center gap-4 rounded-2xl px-4 py-5 transition-colors hover:bg-elevated/30"
    >
      <button
        onClick={() =>
          playLocalAware({
            meta,
            episode: playEpisode,
            opts: { autoPlay: settings.instantPlay || settings.seasonSourceLock },
          })
        }
        className="flex min-w-0 flex-1 gap-6 text-start"
      >
        <div className="relative w-[200px] shrink-0 overflow-hidden rounded-lg">
          <div className={mask.thumb ? SPOILER_THUMB_CLASS : undefined}>
            <Poster
              src={mask.thumb ? undefined : ep.thumbnail}
              seed={ep.id ?? `${meta.id}-${ep.season}-${epNumber}`}
              ratio="landscape"
              lazy
            />
          </div>
          <div className="absolute inset-0 flex items-center justify-center bg-[#0c141b]/45 opacity-0 transition-opacity group-hover:opacity-100">
            <div className="flex h-12 w-12 items-center justify-center rounded-full bg-white text-[#0c141b] shadow-[0_8px_24px_rgba(0,0,0,0.45)]">
              <Play size={18} fill="currentColor" />
            </div>
          </div>
          {ep.season != null && (
            <span className="absolute start-2 top-2 rounded-md border border-white/12 bg-[#0e1a26]/88 px-1.5 py-0.5 text-[11px] font-semibold text-white backdrop-blur-sm">
              {epNumber}
            </span>
          )}
          {effectiveWatched && (
            <span className="absolute end-2 top-2 flex h-6 w-6 items-center justify-center rounded-full border border-white/12 bg-[#0e1a26]/88 text-white shadow-[0_2px_8px_rgba(0,0,0,0.4)] backdrop-blur-sm">
              <Check size={13} strokeWidth={3} />
            </span>
          )}
        </div>
        <div className="flex min-w-0 flex-1 flex-col gap-1.5">
          <h4 className="truncate text-[16px] font-semibold text-ink">
            {mask.title ? (
              <span data-spoiler-masked="title" aria-label={t("Episode {n}", { n: epNumber })}>
                <span aria-hidden="true" className={SPOILER_TEXT_CLASS}>
                  {t("Episode {n}", { n: epNumber })}
                </span>
              </span>
            ) : (
              rawTitle
            )}
          </h4>
          <p className="text-[12px] text-ink-subtle">
            {[ep.season != null ? `S${ep.season} E${epNumber}` : null, formatAired(aired)]
              .filter(Boolean)
              .join("  ·  ")}
          </p>
        </div>
      </button>
      <EpisodeDownloadButton meta={meta} episode={playEpisode} />
    </div>
  );
}

function SeasonDropdown({
  seasons,
  active,
  onChange,
}: {
  seasons: number[];
  active: number;
  onChange: (n: number) => void;
}) {
  const t = useT();
  const [menu, setMenu] = useState<{ right: number; top?: number; bottom?: number; maxH: number } | null>(null);
  const btnRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const open = menu != null;

  useEffect(() => {
    if (!menu) return;
    const close = () => setMenu(null);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
    };
    const onScroll = (e: Event) => {
      if (menuRef.current?.contains(e.target as Node)) return;
      close();
    };
    window.addEventListener("mousedown", close);
    window.addEventListener("keydown", onKey);
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", close);
    return () => {
      window.removeEventListener("mousedown", close);
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", close);
    };
  }, [menu]);

  const openMenu = () => {
    const r = btnRef.current?.getBoundingClientRect();
    if (!r) return;
    const margin = 16;
    const below = window.innerHeight - r.bottom - margin;
    const above = r.top - margin;
    const up = below < 240 && above > below;
    const maxH = Math.max(160, Math.min(0.6 * window.innerHeight, up ? above : below));
    const right = Math.max(margin, window.innerWidth - r.right);
    setMenu(
      up
        ? { right, bottom: window.innerHeight - r.top + 8, maxH }
        : { right, top: r.bottom + 8, maxH },
    );
  };

  return (
    <>
      <button
        ref={btnRef}
        onMouseDown={(e) => e.stopPropagation()}
        onClick={() => (menu ? setMenu(null) : openMenu())}
        className="flex h-10 items-center gap-2 rounded-full border border-[var(--cinema-rule,var(--color-edge-soft))] bg-surface/90 ps-4 pe-3 text-[13.5px] font-medium text-ink transition-colors hover:bg-elevated focus-visible:ring-2 focus-visible:ring-accent/60"
      >
        <span>{seasonLabel(t, active)}</span>
        <ChevronDown
          size={15}
          className={`text-ink-muted transition-transform ${open ? "rotate-180" : ""}`}
        />
      </button>
      {menu &&
        createPortal(
          <div
            ref={menuRef}
            onMouseDown={(e) => e.stopPropagation()}
            style={{ right: menu.right, top: menu.top, bottom: menu.bottom }}
            className="animate-fade-in fixed z-[200] w-44 overflow-hidden rounded-2xl border border-[var(--cinema-rule,var(--color-edge-soft))] bg-surface/95 shadow-2xl backdrop-blur-2xl"
          >
            <div className="flex flex-col gap-0.5 overflow-y-auto p-1.5 [scrollbar-width:thin]" style={{ maxHeight: menu.maxH }}>
              {seasons.map((s) => {
                const isActive = s === active;
                return (
                  <button
                    key={s}
                    onClick={() => {
                      onChange(s);
                      setMenu(null);
                    }}
                    className={`flex w-full items-center rounded-xl px-3 py-2 text-start text-[13.5px] transition-colors ${
                      isActive
                        ? "bg-accent/14 font-semibold text-ink"
                        : "text-ink-muted hover:bg-elevated/60 hover:text-ink"
                    }`}
                  >
                    {seasonLabel(t, s)}
                  </button>
                );
              })}
            </div>
          </div>,
          document.body,
        )}
    </>
  );
}

function seasonLabel(t: Translator, n: number): string {
  if (n === 0) return t("Specials");
  if (n === -1) return t("Videos");
  return t("Season {n}", { n });
}

function formatAired(date: string | null | undefined): string | null {
  if (!date) return null;
  const d = new Date(date);
  if (Number.isNaN(d.getTime())) return null;
  return d.toLocaleDateString(getUiLanguage(), { month: "short", day: "numeric", year: "numeric" });
}
