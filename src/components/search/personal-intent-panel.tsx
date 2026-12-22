import { Bookmark, Clock, Download, Heart, MessageSquareText, PauseCircle, Play, Sparkles } from "lucide-react";
import { useMemo } from "react";
import { searchWatchedScenes, type SceneMemoryHit } from "@/lib/continuity/scene-memory";
import { validatedDownloadSource } from "@/lib/download/offline-playback";
import { MOVIE_GENRES } from "@/lib/feed/tags";
import { useT } from "@/lib/i18n";
import { saveResumeMs } from "@/lib/resume";
import type { PersonalSearchScope, SearchIntent } from "@/lib/search";
import {
  resolvePersonalCollection,
  resolveTimeBudgetSuggestions,
  type PersonalSuggestion,
} from "@/lib/search-personal-intent";
import { useView } from "@/lib/view";
import { ResultPoster } from "./result-poster";

type ActiveIntent = Extract<NonNullable<SearchIntent>, { kind: "time_budget" | "personal" | "scene_memory" }>;

function formatSec(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const rem = s % 60;
  return h > 0
    ? `${h}:${String(m).padStart(2, "0")}:${String(rem).padStart(2, "0")}`
    : `${m}:${String(rem).padStart(2, "0")}`;
}

function iconFor(intent: ActiveIntent) {
  if (intent.kind === "time_budget") return <Clock size={16} strokeWidth={2.1} />;
  if (intent.kind === "scene_memory") return <MessageSquareText size={16} strokeWidth={2.1} />;
  switch (intent.scope) {
    case "downloads":
      return <Download size={16} strokeWidth={2.1} />;
    case "abandoned":
      return <PauseCircle size={16} strokeWidth={2.1} />;
    case "favorites":
      return <Heart size={16} strokeWidth={2.1} />;
    case "watchlist":
      return <Bookmark size={16} strokeWidth={2.1} />;
    default:
      return <Sparkles size={16} strokeWidth={2.1} />;
  }
}

function headingFor(intent: ActiveIntent, t: ReturnType<typeof useT>): string {
  if (intent.kind === "time_budget") {
    return t("Fits in {minutes} min", { minutes: intent.maxMinutes });
  }
  if (intent.kind === "scene_memory") {
    return t("Matched watched scenes");
  }
  const map: Record<PersonalSearchScope, string> = {
    downloads: t("Downloaded & offline"),
    in_progress: t("In progress"),
    abandoned: t("Paused & abandoned"),
    favorites: t("Favorites"),
    watchlist: t("Watchlist"),
  };
  return map[intent.scope];
}

export function PersonalIntentPanel({
  intent,
  onClose,
}: {
  intent: ActiveIntent;
  onClose: () => void;
}) {
  const t = useT();
  const { openFilter, openMeta, openPicker, openPlayer } = useView();

  const suggestions = useMemo<PersonalSuggestion[]>(() => {
    if (intent.kind === "scene_memory") return [];
    if (intent.kind === "time_budget") {
      return resolveTimeBudgetSuggestions({
        maxMinutes: intent.maxMinutes,
        preferOffline: intent.preferOffline,
      });
    }
    return resolvePersonalCollection(intent.scope);
  }, [intent]);

  const sceneHits = useMemo<SceneMemoryHit[]>(() => {
    if (intent.kind !== "scene_memory") return [];
    return searchWatchedScenes(intent.sceneQuery);
  }, [intent]);

  const handleJumpScene = (hit: SceneMemoryHit) => {
    const ep =
      typeof hit.season === "number" && typeof hit.episode === "number"
        ? { season: hit.season, episode: hit.episode }
        : undefined;
    saveResumeMs(hit.metaId, hit.timestampSec * 1000, ep?.season, ep?.episode);
    const meta = { id: hit.metaId, type: hit.type, name: hit.title, poster: hit.poster };
    if (openPicker) {
      openPicker(meta, ep, { autoPlay: true, resume: true });
    } else {
      openMeta(meta, ep ? { episodeHint: ep } : undefined);
    }
    onClose();
  };

  const handleOpenMeta = (item: PersonalSuggestion) => {
    openMeta(
      item.meta,
      typeof item.season === "number" && typeof item.episode === "number"
        ? { episodeHint: { season: item.season, episode: item.episode } }
        : undefined,
    );
    onClose();
  };

  const handlePlay = (item: PersonalSuggestion) => {
    const ep =
      typeof item.season === "number" && typeof item.episode === "number"
        ? { season: item.season, episode: item.episode }
        : undefined;
    if (item.download && openPlayer) {
      void validatedDownloadSource(item.download, item.meta, ep)
        .then((src) => {
          if (src) {
            openPlayer({ ...src, resume: Boolean(item.positionMs && item.positionMs > 0) });
          } else if (openPicker) {
            openPicker(item.meta, ep, { autoPlay: true, resume: true });
          } else {
            openMeta(item.meta, ep ? { episodeHint: ep } : undefined);
          }
        })
        .catch(() => {
          if (openPicker) openPicker(item.meta, ep, { autoPlay: true, resume: true });
          else openMeta(item.meta, ep ? { episodeHint: ep } : undefined);
        });
      onClose();
      return;
    }
    if (openPicker) {
      openPicker(item.meta, ep, { autoPlay: true, resume: true });
    } else {
      openMeta(item.meta, ep ? { episodeHint: ep } : undefined);
    }
    onClose();
  };

  const handleBrowseRuntime = () => {
    if (intent.kind !== "time_budget") return;
    if (intent.genre && typeof MOVIE_GENRES[intent.genre] === "number") {
      openFilter({ kind: "genre", mediaType: "movie", name: intent.genre, id: MOVIE_GENRES[intent.genre] });
    } else {
      openFilter({ kind: "runtime", mediaType: "movie", value: intent.maxMinutes });
    }
    onClose();
  };

  return (
    <section
      data-personal-intent={
        intent.kind === "time_budget"
          ? `time:${intent.maxMinutes}`
          : intent.kind === "scene_memory"
            ? "scene_memory"
            : intent.scope
      }
      className="mb-6 rounded-2xl border border-accent/30 bg-elevated/70 p-4 sm:p-5"
    >
      <div className="mb-3 flex flex-wrap items-center gap-3">
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-accent/18 text-accent">
          {iconFor(intent)}
        </span>
        <div className="min-w-0 flex-1">
          <div className="vayra-kicker text-accent">
            {intent.kind === "time_budget"
              ? t("Time budget")
              : intent.kind === "scene_memory"
                ? t("Scene memory")
                : t("Your library")}
          </div>
          <h3 className="truncate text-[15px] font-semibold text-ink">
            {headingFor(intent, t)}
            {intent.kind === "time_budget" && intent.genre ? ` · ${t(intent.genre)}` : ""}
          </h3>
        </div>
        {intent.kind === "time_budget" && (
          <button
            type="button"
            onClick={handleBrowseRuntime}
            className="rounded-xl border border-edge/70 bg-surface/80 px-3 py-1.5 text-[12px] font-semibold text-ink transition-colors hover:border-accent/50 hover:bg-elevated focus-visible:ring-2 focus-visible:ring-accent/60"
          >
            {t("Browse catalog")}
          </button>
        )}
      </div>

      {intent.kind === "scene_memory" ? (
        sceneHits.length === 0 ? (
          <p className="text-[13px] text-ink-muted">
            {t("No watched dialogue matched that scene yet.")}
          </p>
        ) : (
          <div className="grid gap-2 sm:grid-cols-2">
            {sceneHits.map((hit) => {
              const epTag =
                typeof hit.season === "number" && typeof hit.episode === "number"
                  ? `S${hit.season} E${hit.episode}`
                  : null;
              return (
                <div
                  key={hit.key}
                  className="flex min-w-0 items-center gap-3 rounded-xl border border-edge/60 bg-canvas/55 p-3 transition-colors hover:border-edge"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5 text-[12px]">
                      <span className="truncate font-semibold text-ink">{hit.title}</span>
                      {epTag && <span className="font-medium text-accent">{epTag}</span>}
                      <span className="rounded bg-elevated px-1.5 py-0.5 font-mono text-[11px] text-ink-muted">
                        {formatSec(hit.timestampSec)}
                      </span>
                    </div>
                    <p className="mt-1 line-clamp-2 text-[12.5px] italic text-ink-muted">
                      “{hit.snippet}”
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleJumpScene(hit)}
                    className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-ink px-2.5 py-1.5 text-[11.5px] font-semibold text-canvas transition-opacity hover:opacity-90 focus-visible:ring-2 focus-visible:ring-accent/60"
                  >
                    <Play size={10} className="fill-current" strokeWidth={0} />
                    {t("Jump to scene")}
                  </button>
                </div>
              );
            })}
          </div>
        )
      ) : suggestions.length === 0 ? (
        <p className="text-[13px] text-ink-muted">
          {intent.kind === "time_budget"
            ? t("No personal titles fit this window yet. Browse the catalog for short picks.")
            : t("Nothing here yet.")}
        </p>
      ) : (
        <div className="grid gap-2 sm:grid-cols-2">
          {suggestions.map((item) => {
            const epTag =
              typeof item.season === "number" && typeof item.episode === "number"
                ? `S${item.season} E${item.episode}`
                : null;
            const cta = item.positionMs && item.positionMs > 0 ? t("Resume") : t("Play");
            return (
              <div
                key={item.id}
                className="flex min-w-0 items-center gap-3 rounded-xl border border-edge/60 bg-canvas/55 p-2.5 transition-colors hover:border-edge"
              >
                <button
                  type="button"
                  onClick={() => handleOpenMeta(item)}
                  className="flex min-w-0 flex-1 items-center gap-3 text-start focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60 rounded-lg"
                >
                  <div className="h-[60px] w-[42px] shrink-0 overflow-hidden rounded-md ring-1 ring-white/10">
                    <ResultPoster id={item.meta.id} poster={item.meta.poster} className="block h-full w-full" />
                  </div>
                  <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <span className="truncate text-[13.5px] font-semibold text-ink">{item.meta.name}</span>
                    <div className="flex flex-wrap items-center gap-1.5 text-[11.5px] text-ink-muted">
                      {epTag && <span className="font-medium text-accent">{epTag}</span>}
                      {item.remainingMin != null && (
                        <span>{t("{n} min left", { n: item.remainingMin })}</span>
                      )}
                      {item.pct != null && <span>{item.pct}%</span>}
                      {item.offline && (
                        <span className="inline-flex items-center gap-0.5 rounded bg-elevated px-1.5 py-0.5 text-[10.5px] font-medium text-ink">
                          <Download size={9} strokeWidth={2.3} />
                          {t("Offline")}
                        </span>
                      )}
                    </div>
                  </div>
                </button>
                <button
                  type="button"
                  onClick={() => handlePlay(item)}
                  aria-label={`${cta} ${item.meta.name}`}
                  className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-ink px-2.5 py-1.5 text-[11.5px] font-semibold text-canvas transition-opacity hover:opacity-90 focus-visible:ring-2 focus-visible:ring-accent/60"
                >
                  <Play size={10} className="fill-current" strokeWidth={0} />
                  {cta}
                </button>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
