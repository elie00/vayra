import { useEffect, useRef, useState } from "react";
import { HarborLoader } from "@/components/harbor-loader";
import type { PlayerSnapshot } from "@/lib/player/bridge";
import { getPlaybackPosition, usePlaybackFlag } from "@/lib/player/playback-clock";
import { isLocalUrl } from "@/lib/player/local-url";
import type { PlayerSrc } from "@/lib/view";
import { Topbar } from "@/chrome/topbar";
import { useT } from "@/lib/i18n";
import { useActiveKid } from "@/lib/profiles";
import { LoaderLogoOrText } from "./loader-logo-or-text";
import { readinessScore, type EngineStats } from "@/lib/torrent/engine-stats";
import { peerProblem, type PeerProblem } from "@/lib/torrent/peer-problem";
import { isBundledEngineUrl, isLocalEngineUrl } from "@/lib/stremio-server";
import { StreamLoadingBar } from "./stream-loading-bar";

const LOADER_BUBBLES = [8, 20, 33, 47, 60, 72, 85, 94];
const SLOW_SOURCE_HINT_MS = 20_000;

function fmtSpeed(bps: number): string {
  if (bps >= 1024 ** 2) return `${(bps / 1024 ** 2).toFixed(1)} MB/s`;
  if (bps >= 1024) return `${(bps / 1024).toFixed(0)} KB/s`;
  return "warming up";
}

function fmtBytes(bytes: number): string {
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(2)} GB`;
  if (bytes >= 1024 ** 2) return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

export function CinematicPlayerLoader({
  src,
  snap,
  forceShow,
  onCancel,
  onNextSource,
  engineStats,
  onShowingChange,
}: {
  src: PlayerSrc;
  snap: PlayerSnapshot;
  forceShow?: boolean;
  onCancel: () => void;
  /** Play the next candidate source at once, without going back to the list. */
  onNextSource?: () => void;
  engineStats?: EngineStats | null;
  onShowingChange?: (showing: boolean) => void;
}) {
  const t = useT();
  const kid = useActiveKid();
  const isLocal = isLocalUrl(src.url);
  const isInfoHash =
    (isBundledEngineUrl(src.url) || isLocalEngineUrl(src.url)) && !src.url.includes("/hlsv2/");
  const enginePeers = engineStats ? (engineStats.unchoked > 0 ? engineStats.unchoked : engineStats.peers) : 0;
  const engineSpeed = engineStats?.downloadSpeed ?? 0;
  const engineDownloaded = engineStats?.downloaded ?? 0;
  const showEngineActivity = isInfoHash && !!engineStats && (enginePeers > 0 || engineSpeed > 0);
  const streamBytes = src.streamRef?.size ?? engineStats?.streamLen ?? null;
  const ready = isInfoHash ? readinessScore(engineStats ?? null, true) : 0;
  const heavyForP2p = isInfoHash && streamBytes != null && streamBytes > 20 * 1024 ** 3;
  const everPlayedRef = useRef(false);
  const hasProgress = usePlaybackFlag(() => getPlaybackPosition() > 0.3);
  // Prefer the real first-frame signal when the engine reports it (mpv / html5):
  // this keeps the loader up until pixels actually render, instead of dropping
  // it on the early "playing" status flip. Fall back to active playback progress
  // if an engine omits `rendered` (undefined) or misses `playback-restart` while
  // audio/clock is already advancing without buffering.
  if (snap.rendered === true) {
    everPlayedRef.current = true;
  } else if (
    hasProgress &&
    ((snap.rendered === undefined && (snap.durationSec > 0 || snap.status === "playing")) ||
      (!snap.buffering && snap.status === "playing"))
  ) {
    everPlayedRef.current = true;
  }
  const sessionKey = `${src.meta.id}::${src.episode?.season ?? ""}:${src.episode?.episode ?? ""}`;
  const lastSessionRef = useRef(sessionKey);
  if (lastSessionRef.current !== sessionKey) {
    lastSessionRef.current = sessionKey;
    everPlayedRef.current = false;
  }
  const showing =
    forceShow ||
    (!everPlayedRef.current && snap.errorCode == null && snap.status !== "ended");
  const done = !showing && snap.errorCode == null;
  const [mounted, setMounted] = useState(showing);
  // A torrent still loading after 20 s: say so and point to the next source,
  // rather than wait for the player's own notice at 50 s.
  const [lagging, setLagging] = useState(false);
  useEffect(() => {
    setLagging(false);
    if (!showing || isLocal || !isInfoHash) return;
    const t = window.setTimeout(() => setLagging(true), SLOW_SOURCE_HINT_MS);
    return () => window.clearTimeout(t);
  }, [showing, isLocal, isInfoHash, src.url]);
  // How long this torrent has been loading, for the peer verdict below.
  const [waitedMs, setWaitedMs] = useState(0);
  useEffect(() => {
    setWaitedMs(0);
    if (!showing || isLocal || !isInfoHash) return;
    const started = Date.now();
    const id = window.setInterval(() => setWaitedMs(Date.now() - started), 1000);
    return () => window.clearInterval(id);
  }, [showing, isLocal, isInfoHash, src.url]);
  // The verdict so far feeds the next one, so a lost swarm's retries do not blink it.
  const [problem, setProblem] = useState<PeerProblem | null>(null);
  useEffect(() => {
    setProblem((prev) => (isInfoHash ? peerProblem(engineStats, waitedMs, prev) : null));
  }, [isInfoHash, engineStats, waitedMs]);
  useEffect(() => {
    onShowingChange?.(showing);
  }, [showing, onShowingChange]);
  useEffect(() => () => onShowingChange?.(false), [onShowingChange]);
  useEffect(() => {
    if (showing) {
      setMounted(true);
      return;
    }
    const timer = window.setTimeout(() => setMounted(false), 320);
    return () => window.clearTimeout(timer);
  }, [showing]);
  if (!mounted) return null;
  const backdrop = src.episode?.still || src.meta.background || src.meta.poster;
  return (
    <div
      data-tauri-drag-region
      className={`absolute inset-0 z-[80] overflow-hidden transition-opacity duration-300 ${
        kid ? "bg-[#0c4a6e]" : "[background:var(--vayra-canvas-bg,linear-gradient(180deg,#182b3e_0%,#152636_24%,#111f2c_54%,#0e1823_78%,#0c141b_100%))]"
      } ${showing ? "opacity-100 pointer-events-auto" : "opacity-0 pointer-events-none"}`}
    >
      <Topbar connecting />
      {backdrop && (
        <img
          src={backdrop}
          alt=""
          aria-hidden
          className={`absolute inset-0 h-full w-full object-cover saturate-150 ${
            kid ? "opacity-20 blur-[36px]" : "opacity-40 blur-[28px]"
          }`}
        />
      )}
      <div
        className={`absolute inset-0 ${
          kid
            ? "bg-gradient-to-b from-[#3aa6c4]/85 via-[#1c789f]/88 to-[#0a3d5c]/94"
            : "bg-[linear-gradient(180deg,rgba(24,43,62,0.58)_0%,rgba(21,38,54,0.60)_24%,rgba(17,31,44,0.64)_54%,rgba(14,24,35,0.78)_78%,rgba(12,20,27,0.90)_100%)]"
        }`}
      />
      {kid && (
        <div className="pointer-events-none absolute inset-0 overflow-hidden">
          {LOADER_BUBBLES.map((left, i) => (
            <span
              key={i}
              className="curfew-bubble absolute bottom-0 rounded-full bg-white/25"
              style={{
                left: `${left}%`,
                width: 12 + (i % 3) * 6,
                height: 12 + (i % 3) * 6,
                animationDelay: `-${(1 + ((i * 1.7) % 6)).toFixed(1)}s`,
                animationDuration: `${6 + (i % 4)}s`,
              }}
            />
          ))}
          <div className="curfew-bob absolute bottom-[14%] left-[10%]">
            <img
              src="/kids/doodles/liloctored.png"
              alt=""
              draggable={false}
              className="h-24 w-auto opacity-85"
            />
          </div>
          <img
            src="/kids/doodles/lilpurpocto.png"
            alt=""
            draggable={false}
            className="absolute bottom-[12%] right-[12%] h-20 w-auto opacity-75"
          />
          <img
            src="/kids/doodles/lilwhitestar2.png"
            alt=""
            draggable={false}
            className="absolute right-[18%] top-[18%] h-10 w-auto opacity-90"
          />
        </div>
      )}
      <div
        data-tauri-drag-region
        className="relative flex h-full flex-col items-center justify-center gap-4 px-8 pb-24 text-center sm:gap-7 sm:pb-28"
      >
        <LoaderLogoOrText
          logo={src.meta.logo ?? null}
          fallbackText={src.meta.name ?? src.title}
        />
        {src.episode && (
          <p className="text-[12.5px] font-semibold uppercase tracking-[0.32em] text-white/70">
            S{src.episode.imdbSeason ?? src.episode.season} · E
            {String(src.episode.imdbEpisode ?? src.episode.episode).padStart(2, "0")}
            {src.episode.name ? ` · ${src.episode.name}` : ""}
          </p>
        )}
        {isInfoHash ? (
          <div className="flex w-full max-w-sm flex-col items-center gap-3">
            <StreamLoadingBar key={src.url} ready={ready} done={done} />
            <p className="text-[12.5px] font-medium uppercase tracking-[0.18em] text-white/70">
              {snap.buffering ? t("Buffering") : t("Preparing stream")}
            </p>
          </div>
        ) : (
          <HarborLoader size="md" caption={isLocal ? t("Loading") : t("Connecting")} />
        )}
        {!kid && problem && (
          <p
            role="status"
            className="max-w-md rounded-full border border-white/12 bg-[#0e1a26]/88 px-3.5 py-1 text-[12px] font-medium tracking-wide text-white/80 backdrop-blur-xl"
          >
            {problem === "none-found"
              ? t("No peers found for this torrent yet.")
              : t("Peers were found, then all disconnected.")}
          </p>
        )}
        {!kid && showEngineActivity && (
          <p className="rounded-full border border-white/12 bg-[#0e1a26]/88 px-3.5 py-1 text-[12px] font-medium tracking-wide text-white/70 tabular-nums backdrop-blur-xl">
            {enginePeers} {enginePeers === 1 ? t("peer") : t("peers")} · {fmtSpeed(engineSpeed)}
            {engineDownloaded > 0 ? ` · ${fmtBytes(engineDownloaded)}` : ""}
          </p>
        )}
        {!kid && heavyForP2p && (
          <p className="max-w-md rounded-2xl border border-white/25 bg-[#0e1a26]/88 px-4 py-2.5 text-[12.5px] leading-relaxed text-[#bfd0df] backdrop-blur-xl">
            {t("Heads up: this is a large file for peer-to-peer streaming, so it can take a while to start. A 1080p source or a debrid service will load faster.")}
          </p>
        )}
      </div>
      {lagging && onNextSource && (
        <p className="absolute bottom-20 left-1/2 z-10 w-max max-w-[90%] -translate-x-1/2 rounded-full border border-white/12 bg-[#0e1a26]/88 px-4 py-1.5 text-center text-[12.5px] font-medium text-white/85 backdrop-blur-xl sm:bottom-24">
          {t("This source is taking a while.")} {t("You can try the next one.")}
        </p>
      )}
      {/* A stream that takes long can be swapped right here: the screen used to
          advise another source while offering only "Cancel". */}
      {/* Centred between the edges rather than from the middle, which capped the
          row at half the width and wrapped the labels on a phone. */}
      <div className="absolute inset-x-4 bottom-[calc(1rem+var(--vayra-safe-bottom,0px))] z-10 flex flex-wrap items-center justify-center gap-3 sm:bottom-[calc(2.5rem+var(--vayra-safe-bottom,0px))]">
        <button type="button" onClick={onCancel} className="flex h-11 cursor-pointer items-center gap-2 whitespace-nowrap rounded-full border border-white/12 bg-[#0e1a26]/88 px-6 text-[13.5px] font-medium text-white/85 backdrop-blur-xl transition-[border-color,background-color,color] hover:border-white/25 hover:bg-white/14 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60">
          {isLocal ? (
            <svg width="14" height="14" viewBox="0 0 14 14" fill="none" aria-hidden>
              <path
                d="M3.5 3.5l7 7M10.5 3.5l-7 7"
                stroke="currentColor"
                strokeWidth="1.7"
                strokeLinecap="round"
              />
            </svg>
          ) : null}
          {isLocal ? t("Cancel") : t("Choose another source")}
        </button>
        {!isLocal && onNextSource && (
          <button
            type="button"
            onClick={onNextSource}
            data-emphasis={lagging ? "on" : undefined}
            className={lagging ? "flex h-11 cursor-pointer items-center gap-2 whitespace-nowrap rounded-full border border-white/80 bg-white px-6 text-[13.5px] font-semibold text-[#0c141b] transition-opacity hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60" : "flex h-11 cursor-pointer items-center gap-2 whitespace-nowrap rounded-full border border-white/12 bg-[#0e1a26]/88 px-6 text-[13.5px] font-medium text-white/85 backdrop-blur-xl transition-[border-color,background-color,color] hover:border-white/25 hover:bg-white/14 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60"}
          >
            {t("Next source")}
          </button>
        )}
      </div>
    </div>
  );
}
