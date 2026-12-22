import { FINISHED_RATIO } from "@/lib/viewing-progress";
import { useCallback, useEffect, useRef, type RefObject } from "react";
import { useAuth } from "@/lib/auth";
import { downloadText } from "@/lib/download-text";
import { getCuesAnySource } from "@/lib/subtitles/extract";
import { toSrt } from "@/lib/subtitles/serialize";
import { isWindowsDesktop } from "@/lib/platform";
import { currentPlatformCapabilities } from "@/lib/platform-capabilities";
import { isAssTrack, isImageSubTrack } from "@/lib/player/sub-format";
import { setExoMetadata } from "@/lib/player/exo/bridge";
import { clearImportedSubs } from "@/lib/player/imported-subs";
import { readStartupPlayerVolume } from "@/lib/player-volume";
import { setPlayerActions } from "@/lib/player-actions";
import type { PlayerBridge, PlayerSnapshot } from "@/lib/player/bridge";
import { useSettings } from "@/lib/settings";
import { isLocalEngineUrl } from "@/lib/stremio-server";
import { useSimklScrobble } from "@/lib/simkl/scrobble-hook";
import { useTraktScrobble } from "@/lib/trakt/scrobble-hook";
import { cancelTorrentRemoval, scheduleTorrentRemoval, torrentEngineRemove } from "@/lib/torrent/local-engine";
import { markCachedFileWatched } from "@/lib/torrent/engine-cache";
import type { PlayerSrc } from "@/lib/view";
import { useAddonPlayerEvents } from "./use-addon-player-events";
import { useExitSnapshot } from "./use-exit-snapshot";
import { usePowerInhibit } from "./use-power-inhibit";
import { useResumeAutosave } from "./use-resume-autosave";
import { useStremioSync } from "./use-stremio-sync";
import { useSubDrop } from "./use-sub-drop";
import { useSubStyleApply } from "./use-sub-style-apply";
import { useTrackAutoload } from "./use-track-autoload";
import { useAutoSync } from "./use-auto-sync";
import { useVideoDownload } from "./use-video-download";
import { useWebviewMemory } from "./use-webview-memory";

const HDR_NATIVE_GAMMAS = new Set(["pq", "hlg"]);
const PLATFORM_CAPABILITIES = currentPlatformCapabilities();

export function usePlayerMedia(params: {
  src: PlayerSrc;
  selectedSrc?: PlayerSrc;
  snap: PlayerSnapshot;
  engine: "html5" | "mpv" | "exo";
  settings: ReturnType<typeof useSettings>["settings"];
  authKey: ReturnType<typeof useAuth>["authKey"];
  bridgeRef: RefObject<PlayerBridge | null>;
  bridgeReady: boolean;
  bridgeKey: string | number;
  videoMountRef: RefObject<HTMLDivElement | null>;
  toggleFullscreen: () => void;
  castActiveRef: RefObject<boolean>;
  controlsVisible?: boolean;
  season: number | undefined;
  episode: number | undefined;
}) {
  const {
    src: rawSrc,
    selectedSrc,
    snap,
    engine,
    settings,
    authKey,
    bridgeRef,
    bridgeReady,
    bridgeKey,
    videoMountRef,
    toggleFullscreen,
    castActiveRef,
    controlsVisible = false,
    season,
    episode,
  } = params;
  const activeSrc = selectedSrc ?? rawSrc;

  useWebviewMemory(engine === "mpv");
  const progressRef = useRef(0);
  useEffect(() => {
    progressRef.current = snap.durationSec > 0 ? snap.positionSec / snap.durationSec : 0;
  }, [snap.positionSec, snap.durationSec]);

  const prevEngineHashRef = useRef<string | null>(null);
  useEffect(() => {
    const hash = isLocalEngineUrl(activeSrc.url) ? activeSrc.streamRef?.infoHash ?? null : null;
    const fileIdx = activeSrc.streamRef?.fileIdx ?? null;
    const prev = prevEngineHashRef.current;
    const purge = () =>
      settings.streamCacheRetentionHours === 0 ||
      (settings.deleteWatchedDownloads && progressRef.current >= FINISHED_RATIO);
    if (prev && prev !== hash) {
      cancelTorrentRemoval(prev);
      void torrentEngineRemove(prev, purge());
    }
    if (hash) cancelTorrentRemoval(hash);
    prevEngineHashRef.current = hash;
    return () => {
      if (!hash) return;
      // A file played to its end needs no warning before the cache lets it go.
      if (fileIdx != null && progressRef.current >= FINISHED_RATIO) markCachedFileWatched(hash, fileIdx);
      scheduleTorrentRemoval(hash, purge());
    };
  }, [activeSrc.url, activeSrc.streamRef?.infoHash, activeSrc.streamRef?.fileIdx, settings.streamCacheRetentionHours, settings.deleteWatchedDownloads]);

  const volumeRestoredRef = useRef(false);
  useEffect(() => {
    if (!bridgeReady) {
      volumeRestoredRef.current = false;
      return;
    }
    if (volumeRestoredRef.current) return;
    if (snap.status !== "playing" && snap.status !== "paused") return;
    const b = bridgeRef.current;
    if (!b) return;
    const saved = readStartupPlayerVolume();
    b.setVolume(saved.volume);
    b.setMuted(saved.muted);
    volumeRestoredRef.current = true;
  }, [bridgeReady, bridgeKey, snap.status, bridgeRef]);

  const { resolvedImdbId, resolvedImdbVerified, resolutionSettled } = useTrackAutoload({
    bridgeRef,
    src: activeSrc,
    snap,
    engine,
    settings,
    authKey,
  });

  useAutoSync({ bridgeRef, src: activeSrc, snap, engine, settings });

  const subEmbed = engine === "mpv" && settings.playerMpvEmbed;
  const hdrNativeSurface =
    engine === "mpv" &&
    isWindowsDesktop() &&
    !settings.playerHdrToSdr &&
    HDR_NATIVE_GAMMAS.has(snap.hdrGamma) &&
    (settings.playerHdrOpaqueWindow || (settings.playerMpvEmbed && settings.playerHdrStage !== "off"));
  const selectedSubTrack = snap.subtitleTracks.find((t) => t.selected) ?? null;
  const subAssOverridden = settings.subAssOverride !== "no" && settings.subAssOverride !== "scale";
  const selectedAssSub = isAssTrack(selectedSubTrack);
  const selectedImageSub = isImageSubTrack(selectedSubTrack);
  const subAssNative =
    subEmbed && selectedAssSub && (!subAssOverridden || !selectedSubTrack?.external);
  const subNativeRender =
    hdrNativeSurface || subAssNative || (subEmbed && selectedImageSub);
  const assNativeActive = selectedAssSub && (subNativeRender || !subEmbed);
  const imageNativeActive = selectedImageSub && (subNativeRender || !subEmbed);
  const mpvMediaReadyForStyle =
    snap.status !== "idle" &&
    snap.status !== "loading" &&
    (snap.durationSec > 0 ||
      snap.videoWidth > 0 ||
      snap.audioTracks.length > 0 ||
      snap.subtitleTracks.length > 0);
  const suppressHtmlSubs = subAssNative || hdrNativeSurface;
  useSubStyleApply({
    engine,
    bridgeRef,
    settings,
    assNativeActive,
    imageNativeActive,
    controlsVisible,
    bridgeReady,
    mediaReady: mpvMediaReadyForStyle,
    bridgeKey,
  });
  useEffect(() => {
    if (!subEmbed && !hdrNativeSurface) return;
    if (!bridgeReady) return;
    bridgeRef.current?.setSubVisible(subNativeRender);
  }, [subEmbed, hdrNativeSurface, subNativeRender, selectedSubTrack?.id, bridgeReady, bridgeKey, bridgeRef]);
  useEffect(() => {
    clearImportedSubs();
  }, [activeSrc.meta.id]);

  const { captureExitSnapshot } = useExitSnapshot({
    src: activeSrc,
    engine,
    status: snap.status,
    rendered: snap.rendered,
    durationSec: snap.durationSec,
    videoMountRef,
    resolvedImdbId,
    resolvedImdbVerified,
    seekPreviewEnabled: settings.seekPreviewEnabled,
  });

  useTraktScrobble({ src: activeSrc, snap });
  useSimklScrobble({ src: activeSrc, snap });
  const download = useVideoDownload({ url: activeSrc.url, headers: activeSrc.headers, meta: activeSrc.meta, episode: activeSrc.episode });

  const doDownloadSubtitle = useCallback(async () => {
    const b = bridgeRef.current;
    if (!b) return;
    const base = activeSrc.episode
      ? `${activeSrc.meta.name ?? "Subtitle"} S${activeSrc.episode.season}E${activeSrc.episode.episode}`
      : activeSrc.meta.name ?? "Subtitle";
    const fileName = `${base.replace(/[\\/:*?"<>|]+/g, " ").trim() || "Subtitle"}.srt`;
    const res = await getCuesAnySource(b, activeSrc.url, activeSrc.headers);
    if (res.ok && res.source.cues.length > 0) {
      await downloadText(fileName, toSrt(res.source.cues), ["srt"], "Subtitle");
    }
  }, [bridgeRef, activeSrc.meta.name, activeSrc.episode, activeSrc.url, activeSrc.headers]);
  const canDownloadSub = snap.subtitleTracks.some((trk) => trk.selected);

  useEffect(() => {
    setPlayerActions({
      download: download.start,
      toggleFullscreen,
      canDownload: PLATFORM_CAPABILITIES.nativeDownloads && !!activeSrc.url,
      downloadSubtitle: doDownloadSubtitle,
      canDownloadSubtitle: canDownloadSub,
    });
    return () => setPlayerActions(null);
  }, [download.start, toggleFullscreen, activeSrc.url, doDownloadSubtitle, canDownloadSub]);

  useResumeAutosave({ src: activeSrc, snap, season, episode, engine, authKey, castActiveRef });
  useStremioSync({ src: activeSrc, snap, authKey, resolvedImdbId, resolvedImdbVerified, resolutionSettled, castActiveRef });
  useAddonPlayerEvents({ src: activeSrc, snap, resolvedImdbId, resolvedImdbVerified, castActiveRef });
  usePowerInhibit(snap);
  const subDropToast = useSubDrop(bridgeRef, activeSrc.meta.id);

  useEffect(() => {
    const name = activeSrc.meta.name ?? "";
    const mediaTitle = activeSrc.episode
      ? `${name} · S${activeSrc.episode.imdbSeason ?? activeSrc.episode.season}E${activeSrc.episode.imdbEpisode ?? activeSrc.episode.episode}${activeSrc.episode.name ? ` · ${activeSrc.episode.name}` : ""}`
      : name;
    if (!mediaTitle) return;
    bridgeRef.current?.setMediaInfo?.({
      title: mediaTitle,
      artwork: activeSrc.meta.poster ?? undefined,
    });
    if (engine === "exo") {
      const subtitle = activeSrc.episode
        ? `S${activeSrc.episode.imdbSeason ?? activeSrc.episode.season}E${activeSrc.episode.imdbEpisode ?? activeSrc.episode.episode}${activeSrc.episode.name ? ` · ${activeSrc.episode.name}` : ""}`
        : activeSrc.meta.releaseInfo ?? undefined;
      setExoMetadata({
        title: name || mediaTitle,
        subtitle,
        artworkUrl: activeSrc.meta.poster ?? activeSrc.meta.background ?? undefined,
      });
    }
  }, [engine, activeSrc.url, activeSrc.meta.name, activeSrc.meta.poster, activeSrc.meta.background, activeSrc.meta.releaseInfo, activeSrc.episode, snap.durationSec, bridgeRef]);

  return {
    resolvedImdbId,
    subAssNative: suppressHtmlSubs,
    captureExitSnapshot,
    download: PLATFORM_CAPABILITIES.nativeDownloads ? download : undefined,
    subDropToast,
  };
}
