import { Play, RotateCcw, Trash2 } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { emitAppFeedback } from "@/lib/app-feedback";
import { type Meta } from "@/lib/cinemeta";
import { useContextMenu } from "@/lib/context-menu";
import { useT } from "@/lib/i18n";
import { readLocalLibrary } from "@/lib/local-library";
import { localPlayerSrc } from "@/lib/local-library/player-src";
import { useSettings } from "@/lib/settings";
import { useView } from "@/lib/view";
import { fetchSeasonEpisodes } from "@/lib/series-episodes";
import { type HistoryEntry } from "./history-tab";

export function HistoryEpisodeCard({
  entry,
  onRemove,
}: {
  entry: HistoryEntry;
  onRemove?: (stremioId: string) => void;
}) {
  const t = useT();
  const { openMeta, openPicker, openPlayer } = useView();
  const { settings } = useSettings();
  const { open: openContextMenu } = useContextMenu();
  const cardRef = useRef<HTMLButtonElement>(null);
  const [still, setStill] = useState<string | undefined>();
  const [epTitle, setEpTitle] = useState<string | null>(null);
  const [imgIdx, setImgIdx] = useState(0);

  const isLocal = entry.meta.id.startsWith("local:");
  const { season, episode: number } = entry;
  const isEpisode = entry.meta.type === "series" && season != null && season >= 0 && number != null && number > 0;

  useEffect(() => {
    setStill(undefined);
    setEpTitle(null);
    if (!isEpisode || isLocal) return;
    const el = cardRef.current;
    if (!el) return;
    let cancelled = false;
    let started = false;
    const run = () => {
      if (started) return;
      started = true;
      const metaLike: Meta = { id: entry.meta.id, type: "series", name: entry.meta.name };
      fetchSeasonEpisodes(metaLike, season, { tmdbKey: settings.tmdbKey })
        .then((eps) => {
          if (cancelled) return;
          const found = eps.find((e) => e.episode === number);
          if (found?.still) setStill(found.still);
          if (found?.name) setEpTitle(found.name);
        })
        .catch(() => {});
    };
    const io = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) {
          run();
          io.disconnect();
        }
      },
      { rootMargin: "200px 0px" },
    );
    io.observe(el);
    return () => {
      cancelled = true;
      io.disconnect();
    };
  }, [entry.meta.id, entry.meta.name, season, number, isEpisode, isLocal, settings.tmdbKey]);

  useEffect(() => setImgIdx(0), [still]);

  const candidates = useMemo(() => {
    const seen = new Set<string>();
    const out: string[] = [];
    for (const u of [still, entry.meta.background, entry.meta.poster]) {
      if (!u) continue;
      const d = downscale(u);
      if (seen.has(d)) continue;
      seen.add(d);
      out.push(d);
    }
    return out;
  }, [still, entry.meta.background, entry.meta.poster]);

  const src = candidates[imgIdx];
  const remaining =
    entry.durationMs > 0 && !entry.watched
      ? formatRemaining(t, entry.durationMs - entry.timeOffsetMs)
      : "";

  const episode = isEpisode ? { season, episode: number } : undefined;
  const open = () => openMeta(entry.meta, episode ? { episodeHint: episode } : undefined);
  const play = () => {
    if (isLocal) {
      const local = readLocalLibrary().find((item) => `local:${item.id}` === entry.meta.id);
      if (local) openPlayer(localPlayerSrc(local));
      else emitAppFeedback({ kind: "error", text: t("This local file is no longer in your library.") });
      return;
    }
    // History can include a series with no episode identity. Let the viewer choose it.
    if (!episode && entry.meta.type !== "movie") return open();
    openPicker(entry.meta, episode, { autoPlay: true, resume: true });
  };

  return (
    <div className="group relative w-full min-w-0">
      <button
        ref={cardRef}
        onClick={open}
        onContextMenu={(e) => openContextMenu(e, { kind: "meta", meta: entry.meta })}
        className="flex w-full min-w-0 flex-col gap-2.5 text-start"
      >
        <div className="relative aspect-[16/9] overflow-hidden rounded-xl bg-elevated shadow-[0_2px_8px_-2px_rgba(0,0,0,0.4),inset_0_1px_0_rgba(255,255,255,0.06)] transition-transform duration-[220ms] ease-[cubic-bezier(0.22,0.61,0.36,1)] group-hover:scale-[1.02]">
          <div className="absolute inset-0 bg-gradient-to-br from-raised via-elevated to-surface" />
          {src && (
            <img
              key={src}
              src={src}
              alt=""
              decoding="async"
              loading="lazy"
              onError={() => setImgIdx((i) => i + 1)}
              className="absolute inset-0 h-full w-full object-cover brightness-95"
            />
          )}
          <div className="absolute inset-0 shadow-[inset_0_0_90px_rgba(0,0,0,0.4)]" />
          <div className="absolute inset-x-0 bottom-0 h-1/3 bg-gradient-to-t from-black/75 to-transparent" />
          {entry.watched ? (
            <div className="absolute bottom-2.5 start-2 flex items-center gap-1.5 rounded-md bg-[#0e1a26]/88 px-2 py-1 text-[11px] text-white backdrop-blur-sm">
              <RotateCcw size={11} strokeWidth={2.4} className="shrink-0 text-accent" />
              <span className="shrink-0 font-medium text-white">{t("Watched")}</span>
            </div>
          ) : remaining ? (
            <div className="absolute bottom-2.5 start-2 flex items-center gap-1.5 rounded-md bg-[#0e1a26]/88 px-2 py-1 text-[11px] text-white backdrop-blur-sm">
              <Play size={11} fill="currentColor" className="shrink-0 text-white" />
              <span className="shrink-0 text-white/80">{remaining}</span>
            </div>
          ) : null}
          {entry.progress > 0 && (
            <div className="absolute inset-x-0 bottom-0 h-1 bg-black/55">
              <div
                className="h-full rounded-e-full bg-accent transition-[width] duration-300 motion-reduce:transition-none"
                style={{ width: `${entry.progress * 100}%` }}
              />
            </div>
          )}
        </div>
        <div className="flex min-w-0 flex-col gap-1">
          {isEpisode ? (
            <>
              <p className="truncate text-[10.5px] font-semibold uppercase tracking-[0.14em] text-ink-subtle">
                {entry.meta.name || entry.meta.id}
              </p>
              <p className="truncate text-[13px] font-medium text-ink">
                S{entry.season} E{entry.episode}
                {epTitle ? ` - ${epTitle}` : ""}
              </p>
            </>
          ) : (
            <p className="truncate text-[13px] font-medium text-ink">
              {entry.meta.name || entry.meta.id}
            </p>
          )}
          {entry.watchedAt && (
            <p className="text-[11px] text-ink-subtle">{formatShortDate(entry.watchedAt)}</p>
          )}
        </div>
      </button>
      <div className="pointer-events-none absolute inset-x-0 top-0 z-10 flex aspect-[16/9] items-center justify-center opacity-0 transition-opacity duration-[220ms] group-hover:opacity-100 group-focus-within:opacity-100">
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            play();
          }}
          aria-label={t("Play")}
          title={t("Play")}
          className="pointer-events-auto flex h-12 w-12 items-center justify-center rounded-full bg-white text-[#0c141b] shadow-[0_10px_28px_-8px_rgba(0,0,0,0.6)] transition-transform duration-150 hover:scale-[1.06] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60"
        >
          <Play size={20} fill="currentColor" className="ml-0.5 text-[#0c141b]" />
        </button>
      </div>
      {onRemove && entry.stremioId && (
        <RemoveButton onRemove={() => onRemove(entry.stremioId as string)} />
      )}
    </div>
  );
}

function RemoveButton({ onRemove }: { onRemove: () => void }) {
  const t = useT();
  const [confirm, setConfirm] = useState(false);
  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        if (confirm) {
          onRemove();
          setConfirm(false);
        } else {
          setConfirm(true);
        }
      }}
      onMouseLeave={() => setConfirm(false)}
      aria-label={confirm ? t("Confirm remove from history") : t("Remove from history")}
      className={`absolute end-2 top-2 z-10 flex h-7 items-center justify-center gap-1 rounded-full text-white shadow-[0_2px_8px_rgba(0,0,0,0.4)] transition-[background-color,border-color,color,opacity,box-shadow] duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60 ${
        confirm
          ? "bg-danger px-2.5 text-[11px] font-semibold"
          : "w-7 bg-[#0e1a26]/88 opacity-0 backdrop-blur-sm hover:bg-[#182b3e] group-hover:opacity-100 group-focus-within:opacity-100"
      }`}
    >
      <Trash2 size={12} strokeWidth={2.2} />
      {confirm && t("Remove")}
    </button>
  );
}

function downscale(url: string): string {
  return url.replace(/\/t\/p\/(original|w1280|w780|w500)\//, "/t/p/w500/");
}

function formatShortDate(ts: number): string {
  const d = new Date(ts);
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${mm}/${dd}/${d.getFullYear()}`;
}

function formatRemaining(
  t: (key: string, vars?: Record<string, string | number>) => string,
  ms: number,
): string {
  const minutes = Math.max(0, Math.round(ms / 60000));
  if (minutes < 60) return t("{m}m left", { m: minutes });
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m === 0 ? t("{h}h left", { h }) : t("{h}h {m}m left", { h, m });
}
