import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import type { PlayerBridge, PlayerSnapshot } from "@/lib/player/bridge";
import { getPlaybackPosition, usePlaybackFlag } from "@/lib/player/playback-clock";
import { pinPickerCache, unpinPickerCache } from "@/lib/picker-cache";
import { readResumeMs } from "@/lib/resume";
import { SHORT_PLAYBACK_SEC } from "@/lib/dead-streams";
import { savePlayback } from "@/lib/playback-history";
import { resolveStream } from "@/lib/streams/resolve";
import type { ScoredStream } from "@/lib/streams/types";
import { hasNativeStreamProxy, registerStreamProxy } from "@/lib/stream-proxy";
import { t } from "@/lib/i18n";
import type { PlayerSrc } from "@/lib/view";
import type { DebridStore } from "@/lib/debrid/types";

let checkShownThisSession = false;

export function useStreamSwitcher(params: {
  bridgeRef: RefObject<PlayerBridge | null>;
  src: PlayerSrc;
  snap: PlayerSnapshot;
  debrids: DebridStore[];
  onSwitched?: (title: string) => void;
}) {
  const { bridgeRef, src, snap, debrids, onSwitched } = params;
  const snapRef = useRef(snap);
  snapRef.current = snap;

  const checkShownRef = useRef(false);
  const [streamCheckOpen, setStreamCheckOpen] = useState(false);
  const isLive = src.meta.id?.startsWith("iptv:") ?? false;
  const startedEnough = usePlaybackFlag(() => getPlaybackPosition() >= 1.5);
  useEffect(() => {
    checkShownRef.current = false;
    setStreamCheckOpen(false);
  }, [src.url]);
  useEffect(() => {
    if (checkShownRef.current) return;
    if (checkShownThisSession) return;
    if (isLive) return;
    if (snap.status !== "playing" || !startedEnough) return;
    checkShownRef.current = true;
    checkShownThisSession = true;
    setStreamCheckOpen(true);
  }, [snap.status, startedEnough, src.url, isLive]);
  useEffect(() => {
    if (!streamCheckOpen) return;
    const t = window.setTimeout(() => setStreamCheckOpen(false), 5500);
    return () => window.clearTimeout(t);
  }, [streamCheckOpen]);

  const [switcherOpen, setSwitcherOpen] = useState(false);
  const [swapResolvingKey, setSwapResolvingKey] = useState<string | null>(null);
  const [swapError, setSwapError] = useState<string | null>(null);
  const [liveUrl, setLiveUrl] = useState(src.url);
  const [liveStreamRef, setLiveStreamRef] = useState(src.streamRef);
  useEffect(() => {
    setLiveUrl(src.url);
    setLiveStreamRef(src.streamRef);
    setSwapError(null);
  }, [src.url, src.streamRef]);

  const swapAcRef = useRef<AbortController | null>(null);

  // Pin this item's streams in the picker cache for the whole playback session
  // so they survive the 30-min stale sweep. Without this, opening the switcher
  // after watching a while found a cold cache and fell back to the full picker.
  useEffect(() => {
    pinPickerCache(src.meta, src.episode);
    return () => unpinPickerCache(src.meta, src.episode);
  }, [src.meta, src.episode]);

  // Always open the in-place switcher overlay. NEVER navigate to the full
  // picker from here: that unmounts the player and stops the movie, which is
  // the "switching stream kicked me out of the movie" bug. The pinned cache
  // above keeps this item's streams available for the overlay.
  const pickAnother = useCallback(() => {
    setSwapError(null);
    setSwitcherOpen(true);
  }, []);

  const onSwitchStream = useCallback(
    async (stream: ScoredStream) => {
      const key = stream.infoHash ?? stream.url ?? `${stream.addonId}:${stream.title ?? ""}`;
      setSwapResolvingKey(key);
      setSwapError(null);
      swapAcRef.current?.abort();
      const ac = new AbortController();
      swapAcRef.current = ac;
      const hint = src.episode
        ? {
            season: src.episode.season ?? null,
            episode: src.episode.episode ?? null,
            absolute: src.episode.absoluteEpisode ?? null,
          }
        : undefined;
      const r = await resolveStream(stream, debrids, ac.signal, true, false, hint);
      if (ac.signal.aborted) return;
      if (!r.ok) {
        console.warn(`[player] stream swap failed: ${r.code}`);
        setSwapError(t("Could not switch to this source. Try another one."));
        setSwapResolvingKey(null);
        return;
      }
      let playUrl = r.data.url;
      if (
        hasNativeStreamProxy() &&
        r.data.headers &&
        Object.keys(r.data.headers).length > 0
      ) {
        try {
          const proxied = await registerStreamProxy(r.data.url, r.data.headers);
          playUrl = proxied.url;
        } catch {
          if (ac.signal.aborted) return;
          setSwapError(t("Could not switch to this source. Try another one."));
          setSwapResolvingKey(null);
          return;
        }
      }
      if (ac.signal.aborted) return;
      const b = bridgeRef.current;
      if (!b) {
        setSwapResolvingKey(null);
        return;
      }
      try {
        const current = getPlaybackPosition();
        const savedSec =
          readResumeMs(src.meta.id, src.episode?.season, src.episode?.episode) / 1000;
        const curDur = snapRef.current.durationSec;
        const currentIsStub = curDur > 0 && curDur < SHORT_PLAYBACK_SEC;
        const resumeAt = !currentIsStub && current > 5 ? current : savedSec;
        await b.load({
          url: playUrl,
          subtitles: r.data.subtitles,
          notWebReady: r.data.notWebReady,
          headers: r.data.headers,
          startAtSec: resumeAt > 5 ? resumeAt : undefined,
        });
        if (ac.signal.aborted || b !== bridgeRef.current) return;
        await b.play().catch(() => {});
        if (ac.signal.aborted || b !== bridgeRef.current) return;
      } catch (e) {
        if (ac.signal.aborted) return;
        console.warn("[player] stream swap failed", e);
        setSwapError(t("Could not load this source. Try another one."));
        setSwapResolvingKey(null);
        return;
      }
      setLiveUrl(playUrl);
      setLiveStreamRef({
        infoHash: stream.infoHash ?? null,
        fileIdx: r.data.fileIdx ?? stream.fileIdx ?? null,
        addonId: stream.addonId ?? null,
        title: stream.title ?? null,
        parsedTitle: stream.parsedTitle ?? null,
        resolution: stream.resolution ?? null,
        source: stream.source ?? null,
        size: r.data.filesize ?? stream.size ?? null,
        bingeGroup: stream.behaviorHints?.bingeGroup ?? null,
        cachedSlugs: Object.entries(stream.cached ?? {})
          .filter(([, v]) => v === true)
          .map(([k]) => k),
      });
      if (src.meta.id && !src.meta.id.startsWith("iptv:")) {
        savePlayback(
          src.meta.id,
          {
            infoHash: stream.infoHash ?? null,
            fileIdx: r.data.fileIdx ?? stream.fileIdx ?? null,
            addonId: stream.addonId ?? null,
            url: playUrl,
            title: src.meta.name,
            parsedTitle: stream.parsedTitle ?? null,
            resolution: stream.resolution ?? null,
            source: stream.source ?? null,
            size: r.data.filesize ?? stream.size ?? null,
            bingeGroup: stream.behaviorHints?.bingeGroup ?? null,
            cachedSlugs: Object.entries(stream.cached ?? {})
              .filter(([, v]) => v === true)
              .map(([k]) => k),
          },
          src.episode?.season,
          src.episode?.episode,
        );
      }
      setSwapResolvingKey(null);
      setSwapError(null);
      setSwitcherOpen(false);
      checkShownRef.current = false;
      setStreamCheckOpen(false);
      onSwitched?.(stream.addonName ? t("Switched to {addon}", { addon: stream.addonName }) : t("Source switched"));
    },
    // src.episode/src.meta changent en place lors d'un changement d'épisode (même
    // série, pas de remount) : sans ces deps, le switch de flux reprend à la position
    // de l'ancien épisode et enregistre l'historique sous le mauvais.
    [src.episode, src.meta.id, src.meta.name, debrids, bridgeRef, onSwitched],
  );

  useEffect(() => {
    setSwapResolvingKey(null);
    return () => swapAcRef.current?.abort();
  }, [src.url, src.meta.id, src.episode?.season, src.episode?.episode]);

  return {
    streamCheckOpen,
    setStreamCheckOpen,
    switcherOpen,
    setSwitcherOpen,
    swapResolvingKey,
    swapError,
    liveUrl,
    liveStreamRef,
    pickAnother,
    onSwitchStream,
  };
}
