import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import { safeFetch } from "@/lib/safe-fetch";
import type { PlayerBridge, PlayerSnapshot } from "@/lib/player/bridge";
import * as playbackClock from "@/lib/player/playback-clock";
const { getPlaybackBuffered, getPlaybackPosition, usePlaybackFlag } = playbackClock;
import { isLocalUrl } from "@/lib/player/local-url";
import { hasHarborExo } from "@/lib/player/exo/bridge";
import { isAndroidTauri, isMobileTauri } from "@/lib/platform";
import { clearOnePickerCache } from "@/lib/picker-cache";
import { markStreamDead, STUB_TTL_MS } from "@/lib/dead-streams";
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
  opts?: { autoPlay?: boolean; attempt?: number; resume?: boolean },
) => void;

export type SourceError = { status: number; host: string };

function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return "";
  }
}

async function probeSourceStatus(url: string, headers?: Record<string, string>): Promise<SourceError> {
  const host = hostOf(url);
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
  hasStarted?: boolean;
  debrids: DebridStore[];
  selfFrameReadyRef: RefObject<boolean>;
  openPicker: OpenPicker;
  onPickAnother?: () => void;
  engineFailure: boolean;
  isP2pEngine: boolean;
  engineStats: EngineStats | null;
}) {
  const {
    bridgeRef,
    src,
    snap,
    stremioServerTranscode,
    instantPlay,
    inRoom,
    hasStarted = false,
    debrids,
    selfFrameReadyRef,
    openPicker,
    onPickAnother,
    engineFailure,
    isP2pEngine,
    engineStats,
  } = params;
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
  const debridsRef = useRef(debrids);
  debridsRef.current = debrids;
  const engineStatsRef = useRef(engineStats);
  engineStatsRef.current = engineStats;
  const dlRef = useRef({ bytes: 0, at: 0 });
  const lastGoodPosRef = useRef(0);
  const mediaIdentityRef = useRef<string>("");
  const mediaIdentityKey = `${src.meta.id}|${src.episode?.season ?? ""}|${src.episode?.episode ?? ""}`;
  if (mediaIdentityRef.current !== mediaIdentityKey) {
    mediaIdentityRef.current = mediaIdentityKey;
    lastGoodPosRef.current = 0;
  }
  useEffect(() => {
    const capture = () => {
      const clockPos = getPlaybackPosition();
      if (Number.isFinite(clockPos) && clockPos > 5) {
        lastGoodPosRef.current = clockPos;
      }
    };
    capture();
    if (!("subscribePlaybackClock" in playbackClock)) return;
    return playbackClock.subscribePlaybackClock(capture);
  }, [mediaIdentityKey]);
  useEffect(() => {
    const clockPos = getPlaybackPosition();
    const snapPos = Number.isFinite(snap.positionSec) ? snap.positionSec : 0;
    const best = Math.max(clockPos, snap.status !== "error" ? snapPos : 0);
    if (best > 5) {
      lastGoodPosRef.current = best;
    }
  }, [snap.positionSec, snap.status]);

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

  const pastFiveSec = usePlaybackFlag(() => getPlaybackPosition() > 5);
  useEffect(() => {
    if (snap.status !== "playing") return;
    const snapPos = Number.isFinite(snap.positionSec) ? snap.positionSec : 0;
    if (!pastFiveSec && snapPos <= 5) return;
    const t = window.setTimeout(() => {
      const curPos = Math.max(
        getPlaybackPosition(),
        Number.isFinite(snapRef.current.positionSec) ? snapRef.current.positionSec : 0,
      );
      if (snapRef.current.status === "playing" && curPos > 5) {
        sameUrlRetriedRef.current = false;
        proxyRetriedRef.current = false;
        transcodeRescueRef.current = false;
        debridFailoverTriedRef.current = false;
        setSourceError(null);
      }
    }, 2000);
    return () => window.clearTimeout(t);
  }, [snap.status, pastFiveSec, snap.positionSec]);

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

  const showSourceError = useCallback(
    (url: string, headers?: Record<string, string>, isCancelled?: () => boolean) => {
      const apply = (err: SourceError) => {
        setSourceError((prev) =>
          prev && prev.status === err.status && prev.host === err.host ? prev : err,
        );
      };
      if (/^https?:\/\//i.test(url)) {
        void probeSourceStatus(url, headers).then((err) => {
          if (!isCancelled?.() && urlSeenRef.current === url) {
            apply(err);
          }
        });
      } else {
        apply({ status: 0, host: hostOf(url) });
      }
    },
    [],
  );

  const triggerAutoRetry = useCallback(
    (reason: string) => {
      if (hasStarted || lastGoodPosRef.current > 5) {
        showSourceError(src.url, src.headers);
        return;
      }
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
        showSourceError(src.url, src.headers);
        return;
      }
      if (!instantPlay && !src.autoFired && !inRoom) {
        showSourceError(src.url, src.headers);
        return;
      }
      autoRetriedRef.current = true;
      const isLoopback = /^https?:\/\/(127\.0\.0\.1|localhost)(:|\/|$)/i.test(src.url);
      const deadRef = src.streamRef
        ? {
            ...src.streamRef,
            url: isLoopback ? undefined : src.url,
          }
        : isLoopback
          ? null
          : { url: src.url, title: src.title };
      if (deadRef) {
        markStreamDead(deadRef, reason, STUB_TTL_MS);
      }
      const nextAttempt = currentAttempt + 1;
      console.warn(`[player] ${reason} — retrying with candidate #${nextAttempt}`);
      if (bridgeRef.current) {
        bridgeRef.current.destroy();
        bridgeRef.current = null;
      }
      if (nextAttempt >= 2) {
        clearOnePickerCache(src.meta, src.episode);
      }
      openPicker(
        src.meta,
        src.episode,
        { autoPlay: true, attempt: nextAttempt, resume: src.resume },
      );
    },
    [hasStarted, isLocal, isLive, src.attempt, src.url, src.meta, src.episode, src.headers, src.autoFired, src.resume, src.streamRef, src.title, bridgeRef, instantPlay, inRoom, openPicker, showSourceError],
  );

  /**
   * Play the same torrent through a debrid instead, once per source. Returns the
   * abort for the lookup in flight, or null when no debrid can be tried.
   */
  const failoverToDebrid = useCallback(
    (
      reason: string,
      startAtSec?: number,
      onFail?: () => void,
      isCancelled?: () => boolean,
    ): (() => void) | null => {
      const failoverHash = src.streamRef?.infoHash;
      const activeDebrids = debridsRef.current;
      if (!failoverHash || activeDebrids.length === 0 || debridFailoverTriedRef.current) return null;
      debridFailoverTriedRef.current = true;
      const cached = Object.fromEntries((src.streamRef?.cachedSlugs ?? []).map((s) => [s, true]));
      const ac = new AbortController();
      const hint = src.episode
        ? { season: src.episode.season ?? null, episode: src.episode.episode ?? null }
        : undefined;
      void resolveViaDebrids(failoverHash, src.streamRef?.fileIdx ?? undefined, cached, activeDebrids, ac.signal, false, {}, hint).then(
        async (r) => {
          if (ac.signal.aborted || isCancelled?.()) return;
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
            if (ac.signal.aborted || isCancelled?.()) return;
            const bb = bridgeRef.current;
            if (!bb) {
              if (onFail) onFail();
              else triggerAutoRetry(reason);
              return;
            }
            console.warn(`[player] debrid failover via ${r.via}`);
            await bb.load({
              url,
              subtitles: src.subtitles,
              notWebReady: r.data.notWebReady ?? src.notWebReady,
              headers: r.data.headers,
              startAtSec,
            });
            if (!ac.signal.aborted && !isCancelled?.()) {
              void bb.play().catch(() => {});
            }
          } else {
            if (onFail) onFail();
            else triggerAutoRetry(reason);
          }
        },
      ).catch(() => {
        if (!ac.signal.aborted && !isCancelled?.()) {
          if (onFail) onFail();
        }
      });
      // Annule la résolution debrid en vol si l'effet se relance / le player se démonte
      // (évite un b.load() tardif sur un bridge périmé).
      return () => ac.abort();
    },
    [src.streamRef?.infoHash, src.streamRef?.cachedSlugs, src.streamRef?.fileIdx, src.episode, src.subtitles, src.notWebReady, bridgeRef, triggerAutoRetry],
  );

  useEffect(() => {
    const effectiveErrorCode = snap.errorCode ?? (snap.status === "error" ? "unknown" : null);
    if (effectiveErrorCode == null) return;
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
          console.warn(`[player] live error "${effectiveErrorCode}" — retrying via local stream proxy`);
          void registerStreamProxy(src.url, src.headers)
            .then((p) => {
              const bb = bridgeRef.current;
              if (bb) void bb.load({ url: p.url, subtitles: src.subtitles, notWebReady: src.notWebReady, isLive: true });
            })
            .catch(() => {});
          return;
        }
      }
      console.warn(`[player] live channel: ignoring "${effectiveErrorCode}", mpv handles reconnection`);
      return;
    }

    const snapPos = Number.isFinite(snapRef.current.positionSec) ? snapRef.current.positionSec : 0;
    const livePos = Math.max(getPlaybackPosition(), snapPos);
    if (livePos > 5) {
      lastGoodPosRef.current = Math.max(lastGoodPosRef.current, livePos);
    }
    const resumePos = lastGoodPosRef.current;
    const midPlayback = hasStarted || resumePos > 5;
    const startAtSec = resumePos > 5 ? resumePos : undefined;

    if (!midPlayback && isP2pEngine && !engineFailure && Date.now() - urlAtRef.current < ENGINE_FIRST_FRAME_GRACE_MS) {
      return;
    }

    let cancelled = false;
    const isCancelled = () => cancelled;
    let abortDebrid: (() => void) | null = null;

    const onExhausted = () => {
      if (isCancelled()) return;
      if (midPlayback) {
        showSourceError(src.url, src.headers, isCancelled);
        return;
      }
      if ((src.autoFired || instantPlay) && !isLocal && !isLive && (src.attempt ?? 0) < MAX_AUTORETRY_ATTEMPTS) {
        if (src.streamRef) markStreamDead(src.streamRef, "load-failed", STUB_TTL_MS);
        triggerAutoRetry(`playback error "${effectiveErrorCode}"`);
        return;
      }
      showSourceError(src.url, src.headers, isCancelled);
    };

    const advanceRescues = () => {
      if (isCancelled()) return;
      if (!sameUrlRetriedRef.current) {
        const b = bridgeRef.current;
        if (b) {
          sameUrlRetriedRef.current = true;
          console.warn(
            `[player] error "${effectiveErrorCode}" ${midPlayback ? "mid-playback" : "before playback"} — reloading same URL`,
          );
          void b
            .load({
              url: src.url,
              subtitles: src.subtitles,
              notWebReady: src.notWebReady,
              isLive,
              headers: src.headers,
              startAtSec,
            })
            .then(
              () => {
                if (!isCancelled()) void b.play().catch(() => {});
              },
              () => {
                if (!isCancelled()) advanceRescues();
              },
            );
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
        const b = bridgeRef.current;
        if (b) {
          proxyRetriedRef.current = true;
          console.warn(`[player] error "${effectiveErrorCode}" — retrying via local stream proxy`);
          void registerStreamProxy(src.url, src.headers)
            .then((p) => {
              if (isCancelled()) return;
              const bb = bridgeRef.current;
              if (!bb) {
                advanceRescues();
                return;
              }
              return bb
                .load({
                  url: p.url,
                  subtitles: src.subtitles,
                  notWebReady: src.notWebReady,
                  headers: src.headers,
                  startAtSec,
                })
                .then(() => {
                  if (!isCancelled()) void bb.play().catch(() => {});
                });
            })
            .catch(() => {
              if (!isCancelled()) advanceRescues();
            });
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
        const b = bridgeRef.current;
        if (b) {
          transcodeRescueRef.current = true;
          console.warn(`[player] error "${effectiveErrorCode}" — remuxing via ffmpeg`);
          void registerStreamProxy(src.url, src.headers, { transcode: true })
            .then((p) => {
              if (isCancelled()) return;
              const bb = bridgeRef.current;
              if (!bb) {
                advanceRescues();
                return;
              }
              return bb
                .load({
                  url: p.url,
                  subtitles: src.subtitles,
                  notWebReady: true,
                  startAtSec,
                })
                .then(() => {
                  if (!isCancelled()) void bb.play().catch(() => {});
                });
            })
            .catch(() => {
              if (!isCancelled()) advanceRescues();
            });
          return;
        }
      }
      if (
        !midPlayback &&
        stremioServerTranscode &&
        (!isP2pEngine || engineFailure) &&
        !transcodedTriedRef.current &&
        (effectiveErrorCode === "decode" || effectiveErrorCode === "codec") &&
        transcodedUrl == null
      ) {
        transcodedTriedRef.current = true;
        void probeStremioServer()
          .then((ok) => {
            if (isCancelled()) return;
            if (ok) {
              console.warn("[player] decode error — retrying via p2p transcoding");
              if (bridgeRef.current) {
                bridgeRef.current.destroy();
                bridgeRef.current = null;
              }
              setTranscodedUrl(buildTranscodedUrl(src.url));
            } else {
              onExhausted();
            }
          })
          .catch(() => {
            if (!isCancelled()) onExhausted();
          });
        return;
      }
      onExhausted();
    };

    abortDebrid = failoverToDebrid(
      `playback error "${effectiveErrorCode}"`,
      startAtSec,
      advanceRescues,
      isCancelled,
    );
    if (!abortDebrid) {
      advanceRescues();
    }
    return () => {
      cancelled = true;
      abortDebrid?.();
    };
  }, [
    snap.errorCode,
    snap.status,
    hasStarted,
    triggerAutoRetry,
    showSourceError,
    stremioServerTranscode,
    transcodedUrl,
    src.url,
    src.subtitles,
    src.notWebReady,
    src.headers,
    src.autoFired,
    src.attempt,
    src.streamRef,
    bridgeRef,
    isP2pEngine,
    engineFailure,
    isLive,
    isLocal,
    instantPlay,
    failoverToDebrid,
  ]);

  const lastPosRef = useRef({ pos: 0, at: 0, started: false, urlAt: 0 });
  useEffect(() => {
    lastPosRef.current = { pos: 0, at: 0, started: false, urlAt: Date.now() };
  }, [src.url]);
  useEffect(() => {
    // A file on this computer is never retried: watching it only logged, every
    // second, that it "did not start" once it had stopped.
    if (isLocal) return;
    if (hasStarted || lastGoodPosRef.current > 5) return;
    if (snap.status !== "playing") {
      lastPosRef.current.at = Date.now();
      lastPosRef.current.pos = getPlaybackPosition();
      lastPosRef.current.started = false;
      return;
    }
    const id = window.setInterval(() => {
      if (hasStarted || lastGoodPosRef.current > 5) return;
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
  }, [snap.status, triggerAutoRetry, src.url, isP2pEngine, engineFailure, isLocal, hasStarted]);

  const noVideoSinceRef = useRef<number | null>(null);
  const videoSeenRef = useRef(false);
  useEffect(() => {
    videoSeenRef.current = false;
    noVideoSinceRef.current = null;
  }, [src.url]);
  useEffect(() => {
    if (hasStarted || lastGoodPosRef.current > 5) return;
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
  }, [snap.status, snap.videoWidth, snap.videoHeight, triggerAutoRetry, src.url, isP2pEngine, engineFailure, hasStarted]);

  useEffect(() => {
    if (snap.status === "ended") return;
    if (isP2pEngine && !engineFailure) return;
    if (snap.durationSec > 0 || getPlaybackPosition() > 1) return;
    const t = window.setTimeout(() => {
      if (snapRef.current.durationSec === 0 && getPlaybackPosition() === 0) {
        if (hasStarted || lastGoodPosRef.current > 5) {
          showSourceError(src.url, src.headers);
        } else {
          triggerAutoRetry("stuck on load");
        }
      }
    }, STUCK_AUTORETRY_MS);
    return () => window.clearTimeout(t);
  }, [src.url, src.headers, snap.durationSec, snap.status, triggerAutoRetry, showSourceError, isP2pEngine, engineFailure, hasStarted]);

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
      const midPlayback = hasStarted || lastGoodPosRef.current > 5;
      slowFailoverAbortRef.current = failoverToDebrid(
        reason,
        lastGoodPosRef.current > 5 ? lastGoodPosRef.current : undefined,
        () => {
          if (!midPlayback) triggerAutoRetry(reason);
        },
      );
      if (!slowFailoverAbortRef.current && !midPlayback) triggerAutoRetry(reason);
    }, 1000);
    return () => window.clearInterval(id);
  }, [isP2pEngine, snap.status, src.episode?.runtime, src.meta.runtime, src.meta.type, failoverToDebrid, triggerAutoRetry, hasStarted]);

  useEffect(() => {
    if (!isP2pEngine || snap.status === "ended") return;
    const id = window.setInterval(() => {
      if (hasStarted || lastGoodPosRef.current > 5) return;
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
  }, [isP2pEngine, snap.status, engineFailure, triggerAutoRetry, src.attempt, hasStarted]);

  /** Asked from the loading screen: play the next candidate at once. */
  const nextSource = useCallback(() => {
    if (isLocal || isLive) return;
    if (hasStarted && onPickAnother) {
      onPickAnother();
      return;
    }
    autoRetriedRef.current = true;
    const isLoopback = /^https?:\/\/(127\.0\.0\.1|localhost)(:|\/|$)/i.test(src.url);
    const deadRef = src.streamRef
      ? {
          ...src.streamRef,
          url: isLoopback ? undefined : src.url,
        }
      : isLoopback
        ? null
        : { url: src.url, title: src.title };
    if (deadRef) {
      markStreamDead(deadRef, "user-skipped-loading", STUB_TTL_MS);
    }
    if (bridgeRef.current) {
      bridgeRef.current.destroy();
      bridgeRef.current = null;
    }
    const nextAttempt = (src.attempt ?? 0) + 1;
    if (nextAttempt >= 2) clearOnePickerCache(src.meta, src.episode);
    openPicker(src.meta, src.episode, { autoPlay: true, attempt: nextAttempt, resume: src.resume });
  }, [isLocal, isLive, hasStarted, onPickAnother, bridgeRef, src.attempt, src.meta, src.episode, src.resume, src.streamRef, src.title, src.url, openPicker]);

  return {
    slowLoad,
    transcodedUrl,
    sourceError,
    clearSourceError: () => setSourceError(null),
    nextSource,
    lastGoodPosRef,
  };
}
