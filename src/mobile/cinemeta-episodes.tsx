import { useMemo, useState, useSyncExternalStore } from "react";
import { Eye, EyeOff } from "lucide-react";
import type { Meta } from "@/lib/cinemeta";
import { getEpisodeProgress } from "@/lib/episode-progress";
import { useT } from "@/lib/i18n";
import { getLastSeason, setLastSeason } from "@/lib/last-season";
import { useLocalAwareSeriesPlay } from "@/lib/local-library/use-series-play";
import {
  manualWatchedVersion,
  recordManualWatchedMeta,
  setManualWatched,
  subscribeManualWatched,
} from "@/lib/manual-watched";
import { useSettings } from "@/lib/settings";
import { spoilerMaskFor } from "@/lib/spoilers";
import { EpisodeDownloadButton } from "@/views/detail/episode-download-button";
import { MobileEpisodeItem } from "./episode-item";

type Video = NonNullable<Meta["videos"]>[number];
const EMPTY_WATCHED = new Set<string>();

/**
 * Episodes from Cinemeta (no TMDB key) on a phone: season chips, then the same
 * rows as the TMDB list, with each episode's synopsis. The desktop list kept a
 * fixed 200px still and no synopsis, too cramped for a phone.
 */
export function MobileCinemetaEpisodes({ meta, videos }: { meta: Meta; videos: Video[] }) {
  const t = useT();
  const { settings } = useSettings();
  const playLocalAware = useLocalAwareSeriesPlay();
  const mwVersion = useSyncExternalStore(subscribeManualWatched, manualWatchedVersion);

  const seasons = useMemo(() => {
    const map = new Map<number, Video[]>();
    for (const v of videos) {
      const n = v.episode ?? v.number;
      if (v.season == null || v.season < 1 || n == null) continue;
      map.set(v.season, [...(map.get(v.season) ?? []), v]);
    }
    return [...map.entries()]
      .sort(([a], [b]) => a - b)
      .map(([season, eps]) => ({ season, eps: eps.sort((a, b) => (a.episode ?? a.number ?? 0) - (b.episode ?? b.number ?? 0)) }));
  }, [videos]);
  const [active, setActive] = useState(() => {
    const last = getLastSeason(meta.id);
    return last != null && seasons.some((s) => s.season === last) ? last : seasons[0]?.season ?? 1;
  });
  const current = seasons.find((s) => s.season === active) ?? seasons[0];
  const progressByEp = useMemo(() => {
    void mwVersion;
    const map = new Map<number, ReturnType<typeof getEpisodeProgress>>();
    if (!current) return map;
    const imdbKey = meta.id.startsWith("tt") ? meta.id : null;
    for (const v of current.eps) {
      const n = v.episode ?? v.number ?? 1;
      map.set(n, getEpisodeProgress(meta.id, current.season, n, null, imdbKey, EMPTY_WATCHED));
    }
    return map;
  }, [current, meta.id, mwVersion]);
  const nextUpEp = useMemo(() => {
    if (!current) return null;
    for (const v of current.eps) {
      const n = v.episode ?? v.number ?? 1;
      if (!progressByEp.get(n)?.watched) return n;
    }
    return null;
  }, [current, progressByEp]);
  if (!current) return null;

  return (
    <section className="flex flex-col gap-2">
      {seasons.length > 1 && (
        <div className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          {seasons.map((s) => (
            <button
              key={s.season}
              type="button"
              onClick={() => {
                setActive(s.season);
                setLastSeason(meta.id, s.season);
              }}
              aria-pressed={s.season === current.season}
              className={`min-h-11 shrink-0 rounded-full px-4 py-2 type-footnote font-medium transition-colors ${
                s.season === current.season
                  ? "bg-accent/16 text-ink ring-1 ring-inset ring-accent/35 font-semibold"
                  : "bg-elevated/60 text-ink-muted"
              }`}
            >
              {t("Season {n}", { n: s.season })}
            </button>
          ))}
        </div>
      )}
      <ul className="flex flex-col divide-y divide-white/6">
        {current.eps.map((v) => {
          const n = v.episode ?? v.number ?? 1;
          const title = v.name || v.title || t("Episode {n}", { n });
          const episode = { season: current.season, episode: n, name: v.name || v.title || undefined, videoId: v.id || undefined, still: v.thumbnail || undefined };
          const aired = formatAired(v.released ?? v.firstAired);
          const progress = progressByEp.get(n);
          const watched = progress?.watched ?? false;
          const mask = spoilerMaskFor(settings, { watched, isNextUp: n === nextUpEp });
          return (
            <MobileEpisodeItem
              key={v.id ?? `${current.season}-${n}`}
              number={n}
              title={title}
              facts={aired ? [aired] : []}
              synopsis={v.overview || v.description || undefined}
              still={v.thumbnail || undefined}
              seed={v.id ?? `${meta.id}-${current.season}-${n}`}
              progress={progress?.ratio ?? 0}
              watched={watched}
              spoiler={mask}
              onPlay={() => playLocalAware({ meta, episode, opts: { autoPlay: settings.instantPlay || settings.seasonSourceLock } })}
              trailing={
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => {
                      const next = !watched;
                      if (next) {
                        recordManualWatchedMeta(meta.id, {
                          type: "series",
                          name: meta.name,
                          poster: meta.poster,
                          background: meta.background,
                        });
                      }
                      setManualWatched(meta.id, current.season, n, next);
                    }}
                    aria-label={watched ? t("Mark as unwatched") : t("Mark as watched")}
                    aria-pressed={watched}
                    className={`flex h-9 w-9 items-center justify-center rounded-full transition-colors active:scale-95 ${
                      watched ? "bg-accent/18 text-accent" : "text-ink-subtle hover:bg-elevated hover:text-ink"
                    }`}
                  >
                    {watched ? <EyeOff size={15} strokeWidth={2.1} /> : <Eye size={15} strokeWidth={2.1} />}
                  </button>
                  <EpisodeDownloadButton meta={meta} episode={episode} size={36} />
                </div>
              }
            />
          );
        })}
      </ul>
    </section>
  );
}

function formatAired(date?: string): string | null {
  if (!date) return null;
  const d = new Date(date);
  return Number.isNaN(d.getTime()) ? null : d.toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
}
