import { ArrowDownToLine, Check, HardDrive, Pause, Play, RotateCw } from "lucide-react";
import type { Meta } from "@/lib/cinemeta";
import {
  activeDownloadFor,
  pauseDownload,
  resumeDownload,
  useDownloads,
} from "@/lib/download/downloads-store";
import { findLocalEpisodeByIds, findLocalMovie } from "@/lib/local-library";
import { readPlayback } from "@/lib/playback-history";
import {
  cachedFileForPlayback,
  keepCachedFile,
  playbackStreamLabel,
  useCachedEngineFiles,
} from "@/lib/torrent/engine-cache";
import { useView, type PlayEpisode } from "@/lib/view";
import { rememberSeriesSeason } from "@/lib/season-memory";
import { useT } from "@/lib/i18n";
import { currentPlatformCapabilities } from "@/lib/platform-capabilities";

export function EpisodeDownloadButton({
  meta,
  episode,
  size = 40,
  variant = "row",
}: {
  meta: Meta;
  episode?: PlayEpisode;
  size?: number;
  variant?: "row" | "bar";
}) {
  const t = useT();
  const { openPicker } = useView();
  useDownloads();
  const cachedFiles = useCachedEngineFiles();
  const platformCapabilities = currentPlatformCapabilities();
  if (!platformCapabilities.nativeDownloads) return null;
  const tmdbMatch = meta.id.match(/^tmdb:(?:movie|tv):(\d+)$/);
  const tmdbId = tmdbMatch ? parseInt(tmdbMatch[1], 10) : null;
  const imdbId = meta.id.startsWith("tt") ? meta.id : null;
  const isLocal =
    episode != null
      ? findLocalEpisodeByIds(episode.season, episode.episode, tmdbId, imdbId) != null
      : findLocalMovie(tmdbId, imdbId) != null;
  const dl = activeDownloadFor(meta.id, episode?.season ?? null, episode?.episode ?? null);
  if (isLocal) return null;
  const status = dl?.status;
  // A queued episode already belongs to a run: expose the same pause control as
  // a running one, or a second click would queue it all over again.
  const downloading = status === "downloading" || status === "queued";
  const paused = status === "paused" || status === "interrupted";
  const done = status === "done";
  const failed = status === "error";
  // An earlier playback left this file complete in the engine's cache: keeping it is a copy.
  const playback = dl ? null : readPlayback(meta.id, episode?.season, episode?.episode);
  const cached = cachedFileForPlayback(cachedFiles, playback);
  const persistent = downloading || paused || done || failed || cached != null;
  const ratio = dl?.ratio ?? 0;
  const pct = Math.round(ratio * 100);
  const isBar = variant === "bar";
  const dim = isBar ? 44 : size;

  const onClick = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (episode?.season != null) rememberSeriesSeason(meta.id, episode.season);
    if (downloading && dl) {
      pauseDownload(dl.id);
      return;
    }
    if ((paused || failed) && dl) {
      resumeDownload(dl.id);
      return;
    }
    if (cached) {
      const pick = () => openPicker(meta, episode, { intent: "download" });
      void keepCachedFile(cached, meta, episode, playbackStreamLabel(playback))
        .then((kept) => kept || pick())
        .catch(pick);
      return;
    }
    openPicker(meta, episode, { intent: "download" });
  };

  const r = (dim - 7) / 2;
  const circ = 2 * Math.PI * r;
  const stroke = dim >= 38 ? 2.5 : 2.2;

  const stateTone = done
    ? "text-accent"
    : cached
      ? isBar
        ? "text-accent"
        : "text-accent hover:bg-elevated"
      : failed
        ? isBar
          ? "text-danger"
          : "text-danger hover:bg-danger/10"
        : isBar
          ? "text-white"
          : "text-ink-subtle hover:bg-elevated hover:text-ink active:scale-90";
  const wrapperClass = isBar
    ? `group/dl relative flex shrink-0 items-center justify-center rounded-full border border-white/15 bg-[#0e1a26]/78 shadow-[0_14px_34px_-12px_rgba(0,0,0,0.65)] backdrop-blur-xl transition-[color,background-color,border-color,transform] duration-150 hover:border-white/28 hover:bg-[#182b3e]/92 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60 active:scale-[0.96] ${stateTone}`
    : `group/dl relative flex shrink-0 items-center justify-center self-start rounded-full transition-[opacity,background-color,transform] duration-200 ease-out focus-visible:ring-2 focus-visible:ring-accent/60 ${
        persistent ? "opacity-100" : "opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
      } ${stateTone}`;

  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={
        downloading
          ? t("Downloading {pct} percent, click to pause", { pct })
          : paused
            ? t("Paused at {pct} percent, click to resume", { pct })
          : done
            ? t("Saved offline")
            : failed
              ? t("Download failed, click to retry")
              : cached
                ? t("In the cache, click to keep this file")
                : t("Download")
      }
      title={
        downloading
          ? t("Downloading {pct}%  ·  click to pause", { pct })
          : paused
            ? t("Paused at {pct}%  ·  click to resume", { pct })
          : done
            ? t("Saved offline")
            : failed
              ? t("Download failed  ·  click to retry")
              : cached
                ? t("In the cache  ·  click to keep this file")
                : t("Download")
      }
      className={wrapperClass}
      style={{ width: dim, height: dim }}
    >
      {downloading ? (
        <>
          <svg
            width={dim}
            height={dim}
            viewBox={`0 0 ${dim} ${dim}`}
            className="absolute inset-0 -rotate-90"
          >
            <circle
              cx={dim / 2}
              cy={dim / 2}
              r={r}
              fill="none"
              className={isBar ? "text-white" : "text-ink"}
              stroke="currentColor"
              strokeOpacity={isBar ? "0.2" : "0.15"}
              strokeWidth={stroke}
            />
            <circle
              cx={dim / 2}
              cy={dim / 2}
              r={r}
              fill="none"
              className="text-accent transition-[stroke-dashoffset] duration-500 ease-out"
              stroke="currentColor"
              strokeWidth={stroke}
              strokeLinecap="round"
              strokeDasharray={circ}
              strokeDashoffset={circ * (1 - Math.min(1, Math.max(0.03, ratio)))}
            />
          </svg>
          <span
            className={`absolute text-[9.5px] font-semibold tabular-nums transition-opacity duration-150 group-hover/dl:opacity-0 ${
              isBar ? "text-white/80" : "text-ink-muted"
            }`}
          >
            {pct}
          </span>
          <Pause
            size={dim * 0.34}
            strokeWidth={2.6}
            fill="currentColor"
            className={`absolute opacity-0 transition-opacity duration-150 group-hover/dl:opacity-100 ${
              isBar ? "text-white" : "text-ink"
            }`}
          />
        </>
      ) : paused ? (
        <Play size={dim * 0.4} strokeWidth={2.2} fill="currentColor" />
      ) : done ? (
        <Check size={dim * 0.46} strokeWidth={2.6} />
      ) : failed ? (
        <RotateCw size={dim * 0.42} strokeWidth={2.2} />
      ) : cached ? (
        <HardDrive size={dim * 0.42} strokeWidth={2} />
      ) : (
        <ArrowDownToLine size={dim * 0.46} strokeWidth={2} />
      )}
    </button>
  );
}
