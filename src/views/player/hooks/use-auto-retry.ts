import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import { safeFetch } from "@/lib/safe-fetch";
import type { PlayerBridge, PlayerSnapshot } from "@/lib/player/bridge";
import { getPlaybackBuffered, getPlaybackPosition, usePlaybackFlag } from "@/lib/player/playback-clock";
import { isLocalUrl } from "@/lib/player/local-url";
import { hasHarborExo } from "@/lib/player/exo/bridge";
import { isAndroidTauri, isMobileTauri } from "@/lib/platform";
import { clearOnePickerCache } from "@/lib/picker-cache";
import { resolveViaDebrids } from "@/lib/streams/resolve";
import { hasNativeStreamProxy, registerStreamProxy } from "@/lib/stream-proxy";
import { buildTranscodedUrl, probeStremioServer } from "@/lib/stremio-server";
import type { DebridStore } from "@/lib/debrid/types";
import type { Meta } from "@/lib/cinemeta";
import type { PlayerSrc, PlayEpisode } from "@/lib/view";
import { BLACK_SCREEN_GRACE_MS, MAX_AUTORETRY_ATTEMPTS, ROOM_STALL_MS, SLOW_LOAD_MS, STUCK_AUTORETRY_MS } from "../player-utils";
import { GENUINE_FAILURE_WINDOW_MS, type EngineStats } from "@/lib/torrent/engine-stats";
import { parseRuntimeMinutes } from "@/lib/streams/episode-pipeline-input";
import {
  hasMeaningfulLoadProgress,
  shouldSuppressTorrentFailover,
  torrentTooSlow,
} from "../slow-torrent";

type OpenPicker = (
  meta: Meta,
  episode?: PlayEpisode,
  opts?: { autoPlay?: boolean; attempt?: number },
) => void;

export type SourceError = { status: number; host: string };

async function probeSourceStatus(url: string, headers?: Record<string, string>): Promise<SourceError> {
  let host = "";
  try {
    host = new URL(url).host;
  } catch {
    host = "";
  }
  const ac = new AbortController();
  const timer = window.setTimeout(() => ac.abort(), 6000);
  try {
    const res = await safeFetch(url, {
      method: "GET",
      headers: { ...(headers ?? {}), Range: "bytes=0-1" },
      signal: ac.signal,
    });
    return { status: res.status, host };
  } catch {
    return { status: 0, host };
  } finally {
    window.clearTimeout(timer);
  }
}

export function useAutoRetry(params: {
  bridgeRef: RefObject<PlayerBridge | null>;
  src: PlayerSrc;
  snap: PlayerSnapshot;
  stremioServerTranscode: boolean;
  instantPlay: boolean;
  inRoom: boolean;
  debrids: DebridStore[];
  selfFrameReadyRef: RefObject<boolean>;
  openPicker: OpenPicker;
  engineFailure: boolean;
  isP2pEngine: boolean;
  engineStats: EngineStats | null;
}) {
  const { bridgeRef, src, snap, stremioServerTranscode, instantPlay, inRoom, debrids, selfFrameReadyRef, openPicker, engineFailure, isP2pEngine, engineStats } = params;
  const isLocal = isLocalUrl(src.url);
  const isLive = src.meta.id.startsWith("iptv:");
  const ENGINE_FIRST_FRAME_GRACE_MS = 20_000;
  const ENGINE_HARD_CEILING_MS = 75_000;
  const urlAtRef = useRef(0);
  const urlSeenRef = useRef<string | null>(null);
  if (urlSeenRef.current !== src.url) {
    urlSeenRef.current = src.url;
    urlAtRef.current = Date.now();
  }
  const snapRef = useRef(snap);
  snapRef.current = snap;
  const engineStatsRef = useRef(engineStats);
  engineStatsRef.current = engineStats;
  const dlRef = useRef({ bytes: 0, at: 0 });

  const hasProgress = usePlaybackFlag(
    () => getPlaybackPosition() > 0.5 || getPlaybackBuffered() > 0.5,
  );
  const [slowLoad, setSlowLoad] = useState(false);
  useEffect(() => {
    setSlowLoad(false);
    if (isLocal) return;
    if (
      hasMeaningfulLoadProgress({
        rendered: snap.rendered,
        status: snap.status,
        durationSec: snap.durationSec,
        hasProgress,
      })
    ) {
      return;
    }
    const t = window.setTimeout(() => {
      const cur = snapRef.current;
      const progressingNow =
        getPlaybackPosition() > 0.5 || getPlaybackBuffered() > 0.5;
      if (
        hasMeaningfulLoadProgress({
          rendered: cur.rendered,
          status: cur.status,
          durationSec: cur.durationSec,
          hasProgress: progressingNow,
        })
      ) {
        return;
      }
      setSlowLoad(true);
    }, SLOW_LOAD_MS);
    return () => window.clearTimeout(t);
  }, [src.url, snap.durationSec, snap.status, snap.rendered, hasProgress, isLocal]);

  const autoRetriedRef = useRef(false);
  const transcodedTriedRef = useRef(false);
  const sameUrlRetriedRef = useRef(false);
  const proxyRetriedRef = useRef(false);
  const transcodeRescueRef = useRef(false);
  const debridFailoverTriedRef = useRef(false);
  const slowStartRef = useRef<{ bytes: number; at: number } | null>(null);
  const slowFlowRef = useRef<{ bytes: number; at: number } | null>(null);
  const slowSwitchTriedRef = useRef(false);
  const liveRetryCountRef = useRef(0);
  const livePlayedRef = useRef(false);
  const [transcodedUrl, setTranscodedUrl] = useState<string | null>(null);
  const [sourceError, setSourceError] = useState<SourceError | null>(null);
  useEffect(() => {
    setSourceError(null);
    autoRetriedRef.current = false;
    transcodedTriedRef.current = false;
    sameUrlRetriedRef.current = false;
    proxyRetriedRef.current = false;
    transcodeRescueRef.current = false;
    debridFailoverTriedRef.current = false;
    slowStartRef.current = null;
    slowFlowRef.current = null;
    slowSwitchTriedRef.current = false;
    liveRetryCountRef.current = 0;
    livePlayedRef.current = false;
    dlRef.current = { bytes: 0, at: Date.now() };
    setTranscodedUrl(null);
  }, [src.url]);

  useEffect(() => {
    if (isLive && hasProgress) livePlayedRef.current = true;
  }, [isLive, hasProgress]);

  useEffect(() => {
    if (!isLive) return;
    if (snap.errorCode == null) return;
    const maxAttempts = livePlayedRef.current ? 2 : 1;
    if (liveRetryCountRef.current >= maxAttempts) return;
    const b = bridgeRef.current;
    if (!b) return;
    const attempt = liveRetryCountRef.current + 1;
    const timer = window.setTimeout(() => {
      liveRetryCountRef.current = attempt;
      console.warn(`[player] live auto-reconnect attempt ${attempt}/${maxAttempts}`);
      void b.load({
        url: src.url,
        subtitles: src.subtitles,
        notWebReady: src.notWebReady,
        isLive: true,
        headers: src.headers,
      });
    }, livePlayedRef.current ? 4000 : 1500);
    return () => window.clearTimeout(timer);
  }, [isLive, snap.errorCode, src.url, src.subtitles, src.notWebReady, bridgeRef, src.headers]);

  const triggerAutoRetry = useCallback(
    (reason: string) => {
      if (autoRetriedRef.current) return;
      if (isLocal) {
        console.warn(`[player] local file: skipping auto-retry (${reason})`);
        return;
      }
      if (isLive) {
        console.warn(`[player] live channel: skipping auto-retry (${reason})`);
        return;
      }
      const currentAttempt = src.attempt ?? 0;
      if (currentAttempt >= MAX_AUTORETRY_ATTEMPTS) {
        console.warn(`[player] giving up after ${currentAttempt} attempts (${reason})`);
        return;
      }
      autoRetriedRef.current = true;
      const nextAttempt = currentAttempt + 1;
      console.warn(`[player] ${reason} — retrying with candidate #${nextAttempt}`);
      if (bridgeRef.current) {
        bridgeRef.current.destroy();
        bridgeRef.current = null;
      }
      if (nextAttempt >= 2) {
        clearOnePickerCache(src.meta, src.episode);
      }
      if (!instantPlay && !inRoom && /^https?:\/\//i.test(src.url)) {
        void probeSourceStatus(src.url, src.headers).then(setSourceError);
        return;
      }
      openPicker(
        src.meta,
        src.episode,
        instantPlay || inRoom
          ? { autoPlay: true, attempt: nextAttempt }
          : { autoPlay: false },
      );
    },
    [isLocal, isLive, src.attempt, src.url, src.meta, src.episode, src.headers, bridgeRef, instantPlay, inRoom, openPicker],
  );

  /**
   * Play the same torrent through a debrid instead, once per source. Returns the
   * abort for the lookup in flight, or null when no debrid can be tried.
   */
  const failoverToDebrid = useCallback(
    (reason: string): (() => void) | null => {
      const failoverHash = src.streamRef?.infoHash;
      if (!failoverHash || debrids.length === 0 || debridFailoverTriedRef.current) return null;
      debridFailoverTriedRef.current = true;
      const cached = Object.fromEntries((src.streamRef?.cachedSlugs ?? []).map((s) => [s, true]));
      const ac = new AbortController();
      const hint = src.episode
        ? { season: src.episode.season ?? null, episode: src.episode.episode ?? null }
        : undefined;
      void resolveViaDebrids(failoverHash, src.streamRef?.fileIdx ?? undefined, cached, debrids, ac.signal, false, {}, hint).then(
        async (r) => {
          const b = bridgeRef.current;
          if (r.ok && b) {
            let url = r.data.url;
            if (
              hasNativeStreamProxy() &&
              r.data.headers &&
              Object.keys(r.data.headers).length > 0
            ) {
              try {
                url = (await registerStreamProxy(r.data.url, r.data.headers)).url;
              } catch {
                /* fall back to the raw debrid url */
              }
            }
            console.warn(`[player] debrid failover via ${r.via}`);
            void b.load({
              url,
              subtitles: src.subtitles,
              notWebReady: r.data.notWebReady ?? src.notWebReady,
              headers: r.data.headers,
            });
          } else {
            triggerAutoRetry(reason);
          }
        },
      ).catch(() => {
        /* résolution annulée (cleanup) ou échouée : on laisse l'auto-retry gérer */
      });
      // Annule la résolution debrid en vol si l'effet se relance / le player se démonte
      // (évite un b.load() tardif sur un bridge périmé).
      return () => ac.abort();
    },
    [src.streamRef?.infoHash, src.streamRef?.cachedSlugs, src.streamRef?.fileIdx, src.episode, src.subtitles, src.notWebReady, debrids, bridgeRef, triggerAutoRetry],
  );

  useEffect(() => {
    if (snap.errorCode == null) return;
    if (snap.status === "ended") return;
    if (isLive) {
      const isAndroidExo =
        isAndroidTauri() &&
        (bridgeRef.current?.capabilities?.().engine === "exo" || hasHarborExo());
      if (
        isAndroidExo &&
        !proxyRetriedRef.current &&
        hasNativeStreamProxy() &&
        !isLocal &&
        !isP2pEngine &&
        /^https?:\/\//i.test(src.url) &&
        !src.url.includes("127.0.0.1")
      ) {
        proxyRetriedRef.current = true;
        const b = bridgeRef.current;
        if (b) {
          console.warn(`[player] live error "${snap.errorCode}" — retrying via local stream proxy`);
          void registerStreamProxy(src.url, src.headers)
            .then((p) => {
              const bb = bridgeRef.current;
              if (bb) void bb.load({ url: p.url, subtitles: src.subtitles, notWebReady: src.notWebReady, isLive: true });
            })
            .catch(() => {});
          return;
        }
      }
      console.warn(`[player] live channel: ignoring "${snap.errorCode}", mpv handles reconnection`);
      return;
    }
    if (getPlaybackPosition() > 5) return;
    if (isP2pEngine && !engineFailure && Date.now() - urlAtRef.current < ENGINE_FIRST_FRAME_GRACE_MS) return;
    const abortFailover = failoverToDebrid(`playback error "${snap.errorCode}"`);
    if (abortFailover) return abortFailover;
    if (!sameUrlRetriedRef.current) {
      sameUrlRetriedRef.current = true;
      const b = bridgeRef.current;
      if (b) {
        console.warn(`[player] error "${snap.errorCode}" before playback — reloading same URL`);
        void b.load({
          url: src.url,
          subtitles: src.subtitles,
          notWebReady: src.notWebReady,
          isLive,
          headers: src.headers,
        });
        return;
      }
    }
    if (
      !proxyRetriedRef.current &&
      hasNativeStreamProxy() &&
      !isLocal &&
      !isP2pEngine &&
      /^https?:\/\//i.test(src.url) &&
      !src.url.includes("127.0.0.1")
    ) {
      proxyRetriedRef.current = true;
      const b = bridgeRef.current;
      if (b) {
        console.warn(`[player] error "${snap.errorCode}" — retrying via local stream proxy`);
        void registerStreamProxy(src.url, src.headers)
          .then((p) => {
            const bb = bridgeRef.current;
            if (bb) void bb.load({ url: p.url, subtitles: src.subtitles, notWebReady: src.notWebReady });
          })
          .catch(() => triggerAutoRetry(`playback error "${snap.errorCode}"`));
        return;
      }
    }
    if (
      !transcodeRescueRef.current &&
      hasNativeStreamProxy() &&
      !isMobileTauri() &&
      !isLocal &&
      !isP2pEngine &&
      /^https?:\/\//i.test(src.url) &&
      !src.url.includes("127.0.0.1")
    ) {
      transcodeRescueRef.current = true;
      const b = bridgeRef.current;
      if (b) {
        console.warn(`[player] error "${snap.errorCode}" — remuxing via ffmpeg`);
        void registerStreamProxy(src.url, src.headers, { transcode: true })
          .then((p) => {
            const bb = bridgeRef.current;
            if (bb) void bb.load({ url: p.url, subtitles: src.subtitles, notWebReady: true });
          })
          .catch(() => triggerAutoRetry(`playback error "${snap.errorCode}"`));
        return;
      }
    }
    if (
      stremioServerTranscode &&
      (!isP2pEngine || engineFailure) &&
      !transcodedTriedRef.current &&
      snap.errorCode === "decode" &&
      transcodedUrl == null
    ) {
      transcodedTriedRef.current = true;
      void probeStremioServer().then((ok) => {
        if (ok) {
          console.warn("[player] decode error — retrying via p2p transcoding");
          if (bridgeRef.current) {
            bridgeRef.current.destroy();
            bridgeRef.current = null;
          }
          setTranscodedUrl(buildTranscodedUrl(src.url));
        } else {
          triggerAutoRetry(`playback error "${snap.errorCode}"`);
        }
      });
      return;
    }
    triggerAutoRetry(`playback error "${snap.errorCode}"`);
  }, [snap.errorCode, snap.status, triggerAutoRetry, stremioServerTranscode, transcodedUrl, src.url, src.subtitles, src.notWebReady, bridgeRef, isP2pEngine, engineFailure, isLive, src.headers, failoverToDebrid, isLocal]);

  const lastPosRef = useRef({ pos: 0, at: 0, started: false, urlAt: 0 });
  useEffect(() => {
    lastPosRef.current = { pos: 0, at: 0, started: false, urlAt: Date.now() };
  }, [src.url]);
  useEffect(() => {
    // A file on this computer is never retried: watching it only logged, every
    // second, that it "did not start" once it had stopped.
    if (isLocal) return;
    if (snap.status !== "playing") {
      lastPosRef.current.at = Date.now();
      lastPosRef.current.pos = getPlaybackPosition();
      lastPosRef.current.started = false;
      return;
    }
    const id = window.setInterval(() => {
      const now = Date.now();
      const ref = lastPosRef.current;
      const pos = getPlaybackPosition();
      if (!ref.started) {
        ref.started = true;
        ref.at = now;
        ref.pos = pos;
        return;
      }
      if (pos > ref.pos + 0.3) {
        ref.pos = pos;
        ref.at = now;
        return;
      }
      if (ref.pos > 5) return;
      const neverStarted = ref.pos < 0.5;
      const graceMs = neverStarted ? 75_000 : 18_000;
      if (now - ref.urlAt < graceMs) return;
      if ((!isP2pEngine || engineFailure) && now - ref.at > graceMs && pos < 5) {
        triggerAutoRetry(neverStarted ? "source did not start after 75s" : "position frozen for 18s");
      }
    }, 1000);
    return () => window.clearInterval(id);
  }, [snap.status, triggerAutoRetry, src.url, isP2pEngine, engineFailure, isLocal]);

  const noVideoSinceRef = useRef<number | null>(null);
  const videoSeenRef = useRef(false);
  useEffect(() => {
    videoSeenRef.current = false;
    noVideoSinceRef.current = null;
  }, [src.url]);
  useEffect(() => {
    const hasVideo = snap.videoWidth > 0 && snap.videoHeight > 0;
    if (hasVideo) {
      videoSeenRef.current = true;
      noVideoSinceRef.current = null;
      return;
    }
    if (snap.status !== "playing") {
      noVideoSinceRef.current = null;
      return;
    }
    if (videoSeenRef.current) return;
    if (noVideoSinceRef.current == null) {
      noVideoSinceRef.current = Date.now();
      return;
    }
    const graceMs = isP2pEngine ? Math.max(BLACK_SCREEN_GRACE_MS, ENGINE_FIRST_FRAME_GRACE_MS) : BLACK_SCREEN_GRACE_MS;
    if (Date.now() - noVideoSinceRef.current > graceMs) {
      if (!isP2pEngine || engineFailure) {
        triggerAutoRetry("audio plays but no video frames (black screen)");
      }
    }
  }, [snap.status, snap.videoWidth, snap.videoHeight, triggerAutoRetry, src.url, isP2pEngine, engineFailure]);

  useEffect(() => {
    if (snap.status === "ended") return;
    if (isP2pEngine && !engineFailure) return;
    if (snap.durationSec > 0 || getPlaybackPosition() > 1) return;
    const t = window.setTimeout(() => {
      if (snap.durationSec === 0 && getPlaybackPosition() === 0) {
        triggerAutoRetry("stuck on load");
      }
    }, STUCK_AUTORETRY_MS);
    return () => window.clearTimeout(t);
  }, [src.url, snap.durationSec, snap.status, triggerAutoRetry, isP2pEngine, engineFailure]);

  useEffect(() => {
    if (!inRoom || isLocal || isLive) return;
    if (selfFrameReadyRef.current) return;
    if (snap.status === "ended") return;
    if (snap.videoWidth > 0 && snap.videoHeight > 0) return;
    const t = window.setTimeout(() => {
      if (!selfFrameReadyRef.current && (snap.videoWidth <= 0 || snap.videoHeight <= 0)) {
        if (!isP2pEngine || engineFailure) {
          triggerAutoRetry("room stream produced no video");
        }
      }
    }, ROOM_STALL_MS);
    return () => window.clearTimeout(t);
  }, [inRoom, isLocal, isLive, snap.status, snap.videoWidth, snap.videoHeight, triggerAutoRetry, src.url, selfFrameReadyRef, isP2pEngine, engineFailure]);

  // A torrent crawling far below what its file needs only counts as "progressing"
  // for the checks below, which then wait on it for minutes: hand the same title
  // to a debrid, else to the next candidate, once it shows no picture after 20 s.
  const slowFailoverAbortRef = useRef<(() => void) | null>(null);
  useEffect(() => () => slowFailoverAbortRef.current?.(), [src.url]);
  useEffect(() => {
    if (!isP2pEngine || snap.status === "ended") return;
    const id = window.setInterval(() => {
      const st = engineStatsRef.current;
      if (
        !st ||
        st.finished ||
        shouldSuppressTorrentFailover({
          rendered: snapRef.current.rendered,
          status: snapRef.current.status,
          buffering: snapRef.current.buffering,
          positionSec: getPlaybackPosition(),
        }) ||
        slowSwitchTriedRef.current
      ) {
        return;
      }
      if (snapRef.current.status === "paused") return;
      const now = Date.now();
      let start = (slowStartRef.current ??= { bytes: st.downloaded, at: now });
      // Counters from the previous source, or a re-added torrent, start over.
      if (st.downloaded < start.bytes) {
        start = slowStartRef.current = { bytes: st.downloaded, at: now };
        slowFlowRef.current = null;
      }
      if (!slowFlowRef.current && st.downloaded > start.bytes) slowFlowRef.current = { bytes: start.bytes, at: now };
      const flow = slowFlowRef.current;
      const slow = torrentTooSlow({
        fileBytes: st.streamLen,
        runtimeMin: src.episode?.runtime || parseRuntimeMinutes(src.meta.runtime),
        type: src.meta.type === "movie" ? "movie" : "series",
        ageMs: now - start.at,
        flowingMs: flow ? now - flow.at : null,
        bytesSinceFlow: flow ? st.downloaded - flow.bytes : 0,
      });
      if (!slow) return;
      slowSwitchTriedRef.current = true;
      const reason = "torrent too slow for its file";
      slowFailoverAbortRef.current = failoverToDebrid(reason);
      if (!slowFailoverAbortRef.current) triggerAutoRetry(reason);
    }, 1000);
    return () => window.clearInterval(id);
  }, [isP2pEngine, snap.status, src.episode?.runtime, src.meta.runtime, src.meta.type, failoverToDebrid, triggerAutoRetry]);

  useEffect(() => {
    if (!isP2pEngine || snap.status === "ended") return;
    const id = window.setInterval(() => {
      if (getPlaybackPosition() > 5) return;
      if ((src.attempt ?? 0) >= MAX_AUTORETRY_ATTEMPTS) return;
      const age = Date.now() - urlAtRef.current;
      if (engineFailure && !debridFailoverTriedRef.current && age >= ENGINE_FIRST_FRAME_GRACE_MS) {
        triggerAutoRetry("engine reports no peers and no download progress");
        return;
      }
      const st = engineStatsRef.current;
      if (st && st.downloaded > dlRef.current.bytes + 65536) {
        dlRef.current = { bytes: st.downloaded, at: Date.now() };
      }
      const progressing =
        !!st &&
        (st.downloadSpeed > 0 ||
          st.unchoked > 0 ||
          (dlRef.current.at > 0 && Date.now() - dlRef.current.at < GENUINE_FAILURE_WINDOW_MS));
      if (
        !progressing &&
        snapRef.current.status !== "paused" &&
        snapRef.current.videoWidth <= 0 &&
        getPlaybackPosition() < 0.5 &&
        age > ENGINE_HARD_CEILING_MS
      ) {
        triggerAutoRetry("engine produced no video within ceiling");
      }
    }, 1000);
    return () => window.clearInterval(id);
  }, [isP2pEngine, snap.status, engineFailure, triggerAutoRetry, src.attempt]);

  /** Asked from the loading screen: play the next candidate at once. */
  const nextSource = useCallback(() => {
    if (isLocal || isLive) return;
    autoRetriedRef.current = true;
    if (bridgeRef.current) {
      bridgeRef.current.destroy();
      bridgeRef.current = null;
    }
    const nextAttempt = (src.attempt ?? 0) + 1;
    if (nextAttempt >= 2) clearOnePickerCache(src.meta, src.episode);
    openPicker(src.meta, src.episode, { autoPlay: true, attempt: nextAttempt });
  }, [isLocal, isLive, bridgeRef, src.attempt, src.meta, src.episode, openPicker]);

  return { slowLoad, transcodedUrl, sourceError, clearSourceError: () => setSourceError(null), nextSource };
}
