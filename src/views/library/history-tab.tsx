import { isCompletedPlayback } from "@/lib/continuity";
import { clearLocalCw, listLocalCw, localCwVersion, subscribeLocalCw, type LocalCwEntry } from "@/lib/local-cw";
import { lumaStore, useLuma, type LumaResumeEntry } from "@/lib/luma";
import {
  dismissManualWatched,
  manualWatchedLibraryItems,
  manualWatchedVersion,
  subscribeManualWatched,
} from "@/lib/manual-watched";
import { clearResume } from "@/lib/resume";
import { Clock } from "lucide-react";
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { useAuth } from "@/lib/auth";
import { readLibrarySnapshot, writeLibrarySnapshot } from "@/views/home/home-snapshot";
import {
  episodeFromVideoId,
  library,
  libraryMetaType,
  removeStremioHistoryItem,
  type LibraryItem,
} from "@/lib/stremio";
import { fetchWatchedHistory, type HistoryItem } from "@/lib/trakt/history";
import { useTrakt } from "@/lib/trakt/provider";
import { useSettings } from "@/lib/settings";
import { useT } from "@/lib/i18n";
import { useView } from "@/lib/view";
import {
  applyFilter,
  countByType,
  FilterBar,
  groupByDate,
  GroupedGrid,
  parseTs,
  SortControl,
  sortedGroups,
  type TypeKey,
  type WatchlistMerged,
} from "./shared";
import { HistoryEpisodeCard } from "./history-episode-card";

export type HistoryEntry = WatchlistMerged & {
  season?: number;
  episode?: number;
  progress: number;
  watched: boolean;
  durationMs: number;
  timeOffsetMs: number;
  watchedAt: number | null;
  item?: LibraryItem;
};

type HistoryView = "posters" | "episodes";

export function HistoryTab() {
  const t = useT();
  const { setView: navigateView } = useView();
  const { authKey, user } = useAuth();
  const { settings } = useSettings();
  const { isConnected: traktConnected } = useTrakt();
  const [stremio, setStremio] = useState<LibraryItem[]>(() => {
    if (!authKey) return [];
    const snap = readLibrarySnapshot(user?._id);
    return snap ? filterHistory(snap) : [];
  });
  const [stremioLoading, setStremioLoading] = useState(() => {
    if (!authKey) return false;
    return !readLibrarySnapshot(user?._id);
  });
  const [trakt, setTrakt] = useState<HistoryItem[]>([]);
  const [traktStatus, setTraktStatus] = useState<"idle" | "loading" | "ready" | "error">("idle");

  useEffect(() => {
    if (!authKey) {
      setStremio([]);
      setStremioLoading(false);
      return;
    }
    let cancelled = false;
    const snap = readLibrarySnapshot(user?._id);
    if (snap) {
      setStremio(filterHistory(snap));
      setStremioLoading(false);
    } else {
      setStremioLoading(true);
    }
    library(authKey)
      .then((items) => {
        if (cancelled) return;
        writeLibrarySnapshot(user?._id, items);
        setStremio(filterHistory(items));
        setStremioLoading(false);
      })
      .catch(() => {
        if (!cancelled) setStremioLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [authKey, user?._id]);

  const localCwVer = useSyncExternalStore(subscribeLocalCw, localCwVersion, localCwVersion);
  const manualWatchedVer = useSyncExternalStore(
    subscribeManualWatched,
    manualWatchedVersion,
    manualWatchedVersion,
  );
  const { document } = useLuma();
  const merged = useMemo(() => {
    void localCwVer;
    void manualWatchedVer;
    const remember = document.preferences.rememberActivity;
    return mergeHistory(
      stremio,
      trakt,
      remember ? document.resumes : [],
      remember ? document.completed ?? [] : [],
      listLocalCw(),
      manualWatchedLibraryItems(),
    );
  }, [stremio, trakt, document, localCwVer, manualWatchedVer]);

  const handleRemove = useCallback(
    async (id: string) => {
      const target = merged.find((entry) => entry.key === id || entry.stremioId === id);
      lumaStore().clearResumeForMeta(id);
      clearLocalCw(id);
      clearResume(id);
      if (target?.season != null && target?.episode != null) {
        clearResume(id, target.season, target.episode);
      }
      dismissManualWatched(id);
      const hasStremio = stremio.some((i) => i._id === id);
      if (!authKey || !hasStremio) return;
      setStremio((prev) => prev.filter((i) => i._id !== id));
      try {
        await removeStremioHistoryItem(authKey, id);
      } catch {
        library(authKey)
          .then((items) => setStremio(filterHistory(items)))
          .catch(() => {});
      }
    },
    [authKey, merged, stremio],
  );
  useEffect(() => {
    if (!traktConnected) {
      setTrakt([]);
      setTraktStatus("idle");
      return;
    }
    let cancelled = false;
    setTraktStatus("loading");
    fetchWatchedHistory(200)
      .then((items) => {
        if (!cancelled) {
          setTrakt(items);
          setTraktStatus("ready");
        }
      })
      .catch(() => {
        if (!cancelled) setTraktStatus("error");
      });
    return () => {
      cancelled = true;
    };
  }, [traktConnected]);

  const [type, setType] = useState<TypeKey>("all");
  const [query, setQuery] = useState("");
  const [flat, setFlat] = useState(() => localStorage.getItem("harbor.history.flat") === "1");
  const toggleFlat = useCallback(() => {
    setFlat((v) => {
      const next = !v;
      try {
        localStorage.setItem("harbor.history.flat", next ? "1" : "0");
      } catch {}
      return next;
    });
  }, []);
  const [view, setView] = useState<HistoryView>(
    () => (localStorage.getItem("harbor.history.view") === "episodes" ? "episodes" : "posters"),
  );
  const setViewPersist = useCallback((next: HistoryView) => {
    setView(next);
    try {
      localStorage.setItem("harbor.history.view", next);
    } catch {}
  }, []);
  const counts = useMemo(() => countByType(merged), [merged]);
  const initialLoading = merged.length === 0 && (stremioLoading || (traktConnected && traktStatus === "loading"));
  const visible = useMemo(() => applyFilter(merged, type, query), [merged, type, query]);
  const groups = useMemo(() => {
    if (settings.librarySort !== "recent") return sortedGroups(visible, settings.librarySort);
    if (flat) {
      return [
        {
          label: "Everything",
          items: [...visible].sort((a, b) => (b.date ?? -Infinity) - (a.date ?? -Infinity)),
        },
      ];
    }
    return groupByDate(visible);
  }, [visible, settings.librarySort, flat]);

  if (!authKey && !traktConnected && !merged.length) {
    return (
      <div className="vayra-surface flex flex-col items-center gap-4 px-8 py-16 text-center">
        <span className="flex h-14 w-14 items-center justify-center rounded-2xl border border-edge/70 bg-elevated/80 text-ink-subtle">
          <Clock size={24} strokeWidth={1.7} />
        </span>
        <div className="flex flex-col gap-1.5">
          <h2 className="font-display text-[20px] font-semibold tracking-[-0.015em] text-ink">{t("No history yet")}</h2>
          <p className="max-w-md text-[13.5px] leading-relaxed text-ink-muted">
            {t("Sign in to Stremio or connect Trakt to see what you've been watching here.")}
          </p>
        </div>
        <button type="button" className="mac-secondary-button mt-1" onClick={() => navigateView("settings")}>
          {t("Settings")}
        </button>
      </div>
    );
  }

  return (
    <section className="flex flex-col gap-4">
      {merged.length > 0 && (
        <FilterBar
          type={type}
          setType={setType}
          query={query}
          setQuery={setQuery}
          counts={counts}
          trailing={
            <>
              <HistoryViewToggle view={view} onChange={setViewPersist} />
              <SortControl />
              {settings.librarySort === "recent" && (
                <ViewModeToggle flat={flat} onToggle={toggleFlat} />
              )}
            </>
          }
        />
      )}
      <div className="flex items-center justify-between">
        <span className="text-[12px] tabular-nums text-ink-muted">
          {merged.length === 1
            ? t("{n} item", { n: merged.length })
            : t("{n} items", { n: merged.length })}
          {traktConnected && traktStatus === "loading" ? t(" · Syncing Trakt…") : ""}
        </span>
      </div>
      {initialLoading ? (
        <div role="status" aria-label={t("Loading…")} className="grid grid-cols-[repeat(auto-fill,minmax(145px,1fr))] gap-4">
          {Array.from({ length: 8 }).map((_, idx) => (
            <div
              key={idx}
              aria-hidden
              className="aspect-[2/3] animate-pulse rounded-xl bg-elevated/60 ring-1 ring-edge/70"
            />
          ))}
        </div>
      ) : merged.length === 0 ? (
        <div className="vayra-surface flex flex-col items-center gap-4 px-8 py-16 text-center">
          <span className="flex h-14 w-14 items-center justify-center rounded-2xl border border-edge/70 bg-elevated/80 text-ink-subtle">
            <Clock size={24} strokeWidth={1.7} />
          </span>
          <div className="flex flex-col gap-1.5">
            <h2 className="font-display text-[20px] font-semibold tracking-[-0.015em] text-ink">{t("Nothing watched yet")}</h2>
            <p className="max-w-md text-[13.5px] leading-relaxed text-ink-muted">
              {t("Press play on something. It'll show up here once you start watching.")}
            </p>
          </div>
          <button type="button" className="mac-primary-button mt-1" onClick={() => navigateView("discover")}>
            {t("Explore")}
          </button>
        </div>
      ) : visible.length === 0 ? (
        <div className="vayra-surface flex flex-col items-center gap-3.5 px-6 py-12 text-center">
          <p className="text-[14px] text-ink-muted">{t("No matches for these filters.")}</p>
          <button
            type="button"
            className="mac-secondary-button"
            onClick={() => {
              setType("all");
              setQuery("");
            }}
          >
            {t("Clear filters")}
          </button>
        </div>
      ) : view === "episodes" ? (
        <EpisodesGrid groups={groups} onRemove={handleRemove} />
      ) : (
        <GroupedGrid groups={groups} onRemove={handleRemove} />
      )}
    </section>
  );
}

function ViewModeToggle({ flat, onToggle }: { flat: boolean; onToggle: () => void }) {
  const t = useT();
  return (
    <div className="vayra-pill-track">
      <button
        type="button"
        aria-pressed={!flat}
        onClick={() => flat && onToggle()}
        className={`rounded-lg px-3 py-1.5 text-[12px] font-medium transition-[background-color,color,box-shadow] duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60 ${
          !flat
            ? "bg-accent/16 text-ink ring-1 ring-inset ring-accent/35 font-semibold"
            : "text-ink-muted hover:bg-elevated/80 hover:text-ink"
        }`}
      >
        {t("Grouped")}
      </button>
      <button
        type="button"
        aria-pressed={flat}
        onClick={() => !flat && onToggle()}
        className={`rounded-lg px-3 py-1.5 text-[12px] font-medium transition-[background-color,color,box-shadow] duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60 ${
          flat
            ? "bg-accent/16 text-ink ring-1 ring-inset ring-accent/35 font-semibold"
            : "text-ink-muted hover:bg-elevated/80 hover:text-ink"
        }`}
      >
        {t("One list")}
      </button>
    </div>
  );
}

function HistoryViewToggle({
  view,
  onChange,
}: {
  view: HistoryView;
  onChange: (v: HistoryView) => void;
}) {
  const t = useT();
  return (
    <div className="vayra-pill-track">
      <button
        type="button"
        aria-pressed={view === "posters"}
        onClick={() => view !== "posters" && onChange("posters")}
        className={`rounded-lg px-3 py-1.5 text-[12px] font-medium transition-[background-color,color,box-shadow] duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60 ${
          view === "posters"
            ? "bg-accent/16 text-ink ring-1 ring-inset ring-accent/35 font-semibold"
            : "text-ink-muted hover:bg-elevated/80 hover:text-ink"
        }`}
      >
        {t("Posters")}
      </button>
      <button
        type="button"
        aria-pressed={view === "episodes"}
        onClick={() => view !== "episodes" && onChange("episodes")}
        className={`rounded-lg px-3 py-1.5 text-[12px] font-medium transition-[background-color,color,box-shadow] duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60 ${
          view === "episodes"
            ? "bg-accent/16 text-ink ring-1 ring-inset ring-accent/35 font-semibold"
            : "text-ink-muted hover:bg-elevated/80 hover:text-ink"
        }`}
      >
        {t("Episodes")}
      </button>
    </div>
  );
}

function EpisodesGrid({
  groups,
  onRemove,
}: {
  groups: Array<{ label: string; items: HistoryEntry[] }>;
  onRemove: (stremioId: string) => void;
}) {
  const t = useT();
  return (
    <div className="flex flex-col gap-7">
      {groups.map((g) => (
        <div key={g.label} className="flex flex-col gap-3">
          <div className="flex items-center gap-3">
            <h3 className="vayra-kicker shrink-0">
              {t(g.label)}
            </h3>
            <span className="rounded-full border border-edge/70 bg-surface/85 px-2 py-0.5 text-[10.5px] font-semibold tabular-nums text-ink-subtle">
              {g.items.length}
            </span>
            <div className="vayra-header-rule flex-1" aria-hidden="true" />
          </div>
          <div className="grid grid-cols-2 gap-4 lg:grid-cols-3 xl:grid-cols-4">
            {g.items.map((it) => (
              <HistoryEpisodeCard key={it.key} entry={it} onRemove={onRemove} />
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

function filterHistory(items: LibraryItem[]): LibraryItem[] {
  return items
    .filter((i) => !i.removed || i.temp)
    .filter((i) => i.state?.flaggedWatched === 1 || (i.state?.timeOffset ?? 0) > 0)
    .sort(
      (a, b) =>
        Date.parse(b.state?.lastWatched ?? b._mtime) -
        Date.parse(a.state?.lastWatched ?? a._mtime),
    );
}

function episodeOf(i: LibraryItem): { season: number; episode: number } | null {
  const s = i.state?.season;
  const e = i.state?.episode;
  if (s != null && s >= 0 && e != null && e > 0) return { season: s, episode: e };
  const vid = i.state?.video_id ?? "";
  if (/^(kitsu|mal|anilist|anidb):/.test(i._id) && vid.split(":").length === 3) {
    const ep = Number(vid.split(":")[2]);
    return ep > 0 ? { season: 1, episode: ep } : null;
  }
  const parsed = episodeFromVideoId(vid);
  return parsed && parsed.episode > 0 ? parsed : null;
}

function mergeHistory(
  stremio: LibraryItem[],
  trakt: HistoryItem[],
  resumes: LumaResumeEntry[],
  completed: LumaResumeEntry[] = [],
  localCw: LocalCwEntry[] = [],
  manualWatched: LibraryItem[] = [],
): HistoryEntry[] {
  const out = new Map<string, HistoryEntry>();
  for (const item of stremio) {
    const dur = item.state?.duration ?? 0;
    const off = item.state?.timeOffset ?? 0;
    const progress = dur > 0 ? Math.min(1, off / dur) : 0;
    const ep = item.type === "movie" ? null : episodeOf(item);
    out.set(item._id, {
      key: item._id,
      meta: {
        id: item._id,
        type: libraryMetaType(item.type),
        name: item.name,
        poster: item.poster,
        background: item.background,
      },
      date: parseTs(item._mtime),
      stremioId: item._id,
      season: ep?.season,
      episode: ep?.episode,
      progress,
      watched: item.state?.flaggedWatched === 1 || isCompletedPlayback(off, dur),
      durationMs: dur,
      timeOffsetMs: off,
      watchedAt: parseTs(item.state?.lastWatched ?? item._mtime),
      item,
    });
  }
  for (const entry of completed) {
    const id =
      entry.ref.kind === "catalog" ? entry.ref.metaId : `local:${entry.ref.entryId}`;
    const previous = out.get(id);
    if ((previous?.watchedAt ?? previous?.date ?? 0) >= entry.updatedAt) continue;
    out.set(id, {
      key: id,
      meta: {
        id,
        type: entry.ref.mediaType,
        name: entry.presentation.title,
        poster: entry.presentation.artwork,
      },
      date: entry.updatedAt,
      stremioId: id,
      watchedAt: entry.updatedAt,
      season: entry.ref.episode?.season,
      episode: entry.ref.episode?.episode,
      timeOffsetMs: entry.durationMs,
      durationMs: entry.durationMs,
      watched: true,
      progress: 1,
    });
  }
  for (const entry of resumes) {
    const id =
      entry.ref.kind === "catalog" ? entry.ref.metaId : `local:${entry.ref.entryId}`;
    const { mediaType, episode } = entry.ref;
    const previous = out.get(id);
    if ((previous?.watchedAt ?? previous?.date ?? 0) >= entry.updatedAt) continue;
    const watched = isCompletedPlayback(entry.positionMs, entry.durationMs);
    out.set(id, {
      key: id,
      meta: {
        id,
        type: mediaType,
        name: entry.presentation.title,
        poster: entry.presentation.artwork,
      },
      date: entry.updatedAt,
      stremioId: id,
      watchedAt: entry.updatedAt,
      season: episode?.season,
      episode: episode?.episode,
      timeOffsetMs: entry.positionMs,
      durationMs: entry.durationMs,
      watched,
      progress: entry.durationMs > 0 ? Math.min(1, entry.positionMs / entry.durationMs) : 0,
    });
  }
  for (const entry of localCw) {
    const previous = out.get(entry.id);
    if ((previous?.watchedAt ?? previous?.date ?? 0) >= entry.t) continue;
    const watched =
      entry.finished === true || isCompletedPlayback(entry.positionMs, entry.durationMs);
    out.set(entry.id, {
      key: entry.id,
      meta: {
        id: entry.id,
        type: entry.type,
        name: entry.name,
        poster: entry.poster,
        background: entry.background,
      },
      date: entry.t,
      stremioId: entry.id,
      watchedAt: entry.t,
      season: entry.season,
      episode: entry.episode,
      timeOffsetMs: entry.positionMs,
      durationMs: entry.durationMs,
      watched,
      progress:
        entry.durationMs > 0
          ? Math.min(1, entry.positionMs / entry.durationMs)
          : watched
            ? 1
            : 0,
    });
  }
  for (const item of manualWatched) {
    const ts = parseTs(item.state?.lastWatched ?? item._mtime);
    const previous = out.get(item._id);
    if (previous && ((previous.watchedAt ?? previous.date ?? 0) >= (ts ?? 0) || previous.watched)) {
      continue;
    }
    const ep = episodeOf(item);
    out.set(item._id, {
      key: item._id,
      meta: {
        id: item._id,
        type: libraryMetaType(item.type),
        name: item.name,
        poster: item.poster,
        background: item.background,
      },
      date: ts,
      stremioId: item._id,
      season: ep?.season,
      episode: ep?.episode,
      progress: 1,
      watched: true,
      durationMs: 0,
      timeOffsetMs: 0,
      watchedAt: ts,
      item,
    });
  }
  for (const h of trakt) {
    const id = h.type === "movie" ? h.imdb : h.showImdb;
    if (!id || out.has(id)) continue;
    out.set(id, {
      key: id,
      meta: {
        id,
        type: h.type === "movie" ? "movie" : "series",
        name: h.type === "movie" ? h.title : (h.showImdb ? "" : h.title),
      },
      date: parseTs(h.watchedAt),
      season: h.type === "episode" ? h.season : undefined,
      episode: h.type === "episode" ? h.number : undefined,
      progress: 0,
      watched: false,
      durationMs: 0,
      timeOffsetMs: 0,
      watchedAt: parseTs(h.watchedAt),
    });
  }
  return Array.from(out.values());
}

export function historyItemsToDated(items: HistoryItem[]): WatchlistMerged[] {
  const seen = new Set<string>();
  const out: WatchlistMerged[] = [];
  for (const h of items) {
    const id = h.type === "movie" ? h.imdb : h.showImdb;
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push({
      key: id,
      meta: {
        id,
        type: h.type === "movie" ? "movie" : "series",
        name: h.title,
      },
      date: parseTs(h.watchedAt),
    });
  }
  return out;
}
