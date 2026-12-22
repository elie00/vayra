import {
  CONTINUITY_THRESHOLDS,
  clearSeriesLifecycle,
  isCompletedPlayback,
  isStartedPlayback,
} from "@/lib/continuity";
import { undismissCw } from "@/lib/cw-dismiss";
import { playedSeconds } from "@/lib/viewing-progress";
import { useCallback, useEffect, useRef } from "react";
import { markAnimeWatching, syncAnimeProgress } from "@/lib/anilist/sync";
import { markMalWatching, syncMalProgress } from "@/lib/mal/sync";
import { profileFromMeta } from "@/lib/discover/profile";
import { trackEvent } from "@/lib/discover/store";
import { isExternalPlaylistId } from "@/lib/iptv/vod";
import { isDetectedAnime } from "@/lib/anime-detect";
import { clearLocalCw, localCwEntry, saveLocalCw } from "@/lib/local-cw";
import { isLocalUrl } from "@/lib/player/local-url";
import { lumaStore } from "@/lib/luma";
import { isActivityRecordingEnabled } from "@/lib/luma/activity-privacy";
import {
  clearManualUnwatched,
  recordManualWatchedMeta,
  setManualWatched,
} from "@/lib/manual-watched";
import { isMovieWatchedLocal, setMovieWatchedLocal } from "@/lib/movie-watched";
import { savePlayback } from "@/lib/playback-history";
import { clearResume, saveResumeMs } from "@/lib/resume";
import { isAnimeId } from "@/lib/series-episodes";
import type { PlayerSnapshot } from "@/lib/player/bridge";
import { getLastExplicitSeek, getPlaybackPosition, subscribePlaybackClock } from "@/lib/player/playback-clock";
import { useSettings } from "@/lib/settings";
import type { PlayerSrc } from "@/lib/view";
import { CLOUD_OK } from "@/lib/stremio";

const TICK_MS = 4000;
const MIN_POSITION_SEC = CONTINUITY_THRESHOLDS.STARTED_POSITION_SEC;
const TASTE_MIN_SEC = 90;
const STUB_MAX_SEC = CONTINUITY_THRESHOLDS.MIN_TRACKABLE_DURATION_SEC;

const animeTrackId = (s: PlayerSrc): string | null => {
  if (isAnimeId(s.meta.id)) return s.meta.id;
  const ks = s.episode?.kitsuStreamId;
  if (ks?.startsWith("kitsu:")) return ks.split(":").slice(0, 2).join(":");
  return null;
};

export function useResumeAutosave(params: {
  src: PlayerSrc;
  snap: PlayerSnapshot;
  season: number | undefined;
  episode: number | undefined;
  engine?: "html5" | "mpv" | "exo";
  authKey?: string | null;
  castActiveRef?: { current: boolean };
}) {
  const { src, snap, season, episode, engine, authKey = null, castActiveRef } = params;
  const { settings } = useSettings();
  const lastSavedRef = useRef(0);
  const engagement = useRef(0);
  const sessionId = useRef<string | undefined>(undefined);
  const taughtRef = useRef<Set<string>>(new Set());
  const anilistAutoSyncRef = useRef(settings.anilistAutoSync);
  anilistAutoSyncRef.current = settings.anilistAutoSync;
  const malAutoSyncRef = useRef(settings.malAutoSync);
  malAutoSyncRef.current = settings.malAutoSync;
  const latestRef = useRef({ src, snap, season, episode, authKey });
  // Passive cleanup for the old episode runs before the next snapshot is
  // committed. Updating this ref during render mixes two playback sessions.
  useEffect(() => {
    latestRef.current = { src, snap, season, episode, authKey };
  }, [src, snap, season, episode, authKey]);
  const lastGoodPosRef = useRef(0);

  useEffect(() => {
    engagement.current = 0;
    sessionId.current = globalThis.crypto?.randomUUID?.();
  }, [src.meta.id, season, episode]);

  useEffect(() => {
    lastGoodPosRef.current = 0;
    lastSavedRef.current = 0;
  }, [src.url, src.meta.id, season, episode]);

  useEffect(() => {
    // mpv.load emits position zero synchronously. Until then the shared clock
    // may still belong to the previous episode while cloud resume is pending.
    let previous = getPlaybackPosition();
    let lastAt = performance.now();
    let awaitingLoad = engine === "mpv" && previous > 0 && !castActiveRef?.current;
    return subscribePlaybackClock(() => {
      const pos = getPlaybackPosition();
      if (pos === previous) return;
      const now = performance.now();
      const { snap: current } = latestRef.current;
      if (!awaitingLoad && current.status === "playing") {
        engagement.current += playedSeconds(pos - previous, (now - lastAt) / 1000, current.rate);
      }
      lastAt = now;
      previous = pos;
      if (pos === 0 || castActiveRef?.current) awaitingLoad = false;
      if (!awaitingLoad && pos >= MIN_POSITION_SEC) lastGoodPosRef.current = pos;
    });
  }, [src.url, src.meta.id, season, episode, engine, castActiveRef]);

  const record = (
    s: PlayerSrc,
    sn: PlayerSnapshot,
    pos: number,
    se?: number,
    ep?: number,
    ak: string | null = null,
  ): void => {
    const id = s.meta.id;
    if (!id || id.startsWith("iptv:")) return;
    if (!isActivityRecordingEnabled()) return;
    if (sn.durationSec > 0 && sn.durationSec < STUB_MAX_SEC) return;
    const positionMs = Math.floor(pos * 1000);
    const durationMs = Math.max(0, Math.floor(sn.durationSec * 1000));
    if (!isStartedPlayback(positionMs, durationMs)) return;
    const finished = isCompletedPlayback(positionMs, durationMs, sn.status === "ended");
    lastSavedRef.current = positionMs;
    if (finished) clearResume(id, se, ep);
    else saveResumeMs(id, positionMs, se, ep, durationMs);
    undismissCw(id);
    clearSeriesLifecycle(id);
    if (s.localLibraryEntryId) undismissCw(`local:${s.localLibraryEntryId}`);

    const lumaMeta = s.localLibraryEntryId
      ? { ...s.meta, id: `local:${s.localLibraryEntryId}` }
      : s.meta;
    const seekInfo = getLastExplicitSeek();
    const recentlySought = seekInfo.at > 0 && Date.now() - seekInfo.at <= 15_000;
    lumaStore().recordProgress({
      meta: lumaMeta,
      episode: s.episode,
      positionMs,
      durationMs,
      finished,
      sessionId: sessionId.current,
      intent: finished ? "finish" : recentlySought ? "explicit_seek" : "tick",
    });
    if (!s.episode && s.meta.type === "movie") {
      if (finished) {
        setMovieWatchedLocal(id, true);
        clearLocalCw(id);
      } else if (isMovieWatchedLocal(id)) {
        setMovieWatchedLocal(id, false);
      }
    }
    if (isExternalPlaylistId(id)) return;
    const probedDurationSec = sn.durationSec > 0 ? Math.round(sn.durationSec) : null;
    if (s.streamRef) {
      savePlayback(
        id,
        {
          ...s.streamRef,
          url: s.url,
          title: s.meta.name,
          durationSec: probedDurationSec ?? s.streamRef.durationSec ?? null,
        },
        se,
        ep,
      );
    } else {
      savePlayback(
        id,
        {
          title: s.meta.name,
          parsedTitle: s.meta.name,
          durationSec: probedDurationSec,
        },
        se,
        ep,
      );
    }
    const isSeriesLike = s.meta.type === "series" || s.meta.type === "anime" || isAnimeId(id);
    const isAnimeItem =
      s.meta.type === "anime" || isAnimeId(id) || !!s.episode?.kitsuStreamId || isDetectedAnime(id);
    if (isSeriesLike && typeof se === "number" && typeof ep === "number") {
      if (finished) {
        const manualKey = `${id}|${se}|${ep}|manual`;
        if (!taughtRef.current.has(manualKey)) {
          taughtRef.current.add(manualKey);
          recordManualWatchedMeta(id, {
            type: "series",
            name: s.meta.name,
            poster: s.meta.poster,
            background: s.meta.background,
            isAnime: isAnimeItem || undefined,
          });
          setManualWatched(id, se, ep, true);
          if (s.episode) {
            void import("@/lib/download/smart-next-episode")
              .then(({ maybeSmartDownloadNextEpisode }) =>
                maybeSmartDownloadNextEpisode({
                  meta: s.meta,
                  episode: s.episode!,
                  imdbId: s.imdbId ?? null,
                  playing: s.streamRef,
                }),
              )
              .catch(() => {
                /* smart download is best-effort */
              });
          }
        }
      } else {
        clearManualUnwatched(id, se, ep);
      }
    }
    const offline = typeof navigator !== "undefined" && navigator.onLine === false;
    if (
      (s.meta.type === "series" || s.meta.type === "anime" || s.meta.type === "movie") &&
      (!ak || !CLOUD_OK.test(id) || isLocalUrl(s.url) || offline || localCwEntry(id) !== null)
    ) {
      saveLocalCw({
        id,
        type: s.meta.type === "movie" ? "movie" : "series",
        name: s.meta.name,
        poster: s.meta.poster,
        background: s.meta.background,
        season: se,
        episode: ep,
        videoId: s.episode?.kitsuStreamId ?? s.episode?.videoId,
        isAnime: isAnimeItem || undefined,
        positionMs,
        durationMs,
        finished,
        t: Date.now(),
      });
    }
    if (pos < TASTE_MIN_SEC) return;
    const trackId = animeTrackId(s);
    if (anilistAutoSyncRef.current && trackId) {
      void markAnimeWatching(trackId, s.meta.name);
    }
    if (malAutoSyncRef.current && trackId) {
      void markMalWatching(trackId, s.meta.name);
    }
    if (finished && anilistAutoSyncRef.current && trackId) {
      void syncAnimeProgress(trackId, ep, s.meta.name);
    }
    if (finished && malAutoSyncRef.current && trackId) {
      void syncMalProgress(trackId, ep, s.meta.name);
    }
    if (
      sn.status === "error" ||
      sn.errorCode != null ||
      engagement.current < TASTE_MIN_SEC ||
      !lumaStore().getSnapshot?.()?.document.preferences.rememberActivity
    ) {
      return;
    }
    const kind = finished ? "watched" : "play";
    const key = `${id}|${se}|${ep}|${kind}`;
    if (taughtRef.current.has(key)) return;
    taughtRef.current.add(key);
    trackEvent(id, kind, profileFromMeta(s.meta));
  };

  const persistNow = useCallback((force: boolean): void => {
    if (!isActivityRecordingEnabled()) return;
    const { src: s, snap: sn, season: se, episode: ep, authKey: ak } = latestRef.current;
    if (s.meta.id?.startsWith("iptv:")) return;
    const pos = lastGoodPosRef.current;
    if (pos < MIN_POSITION_SEC) return;
    const ms = pos * 1000;
    if (!force && Math.abs(ms - lastSavedRef.current) < 1500) return;
    record(s, sn, pos, se, ep, ak);
    if (force) lumaStore().flushProgress();
  }, []);

  useEffect(() => {
    if (snap.status !== "playing" && !castActiveRef) return;
    const id = window.setInterval(() => {
      if (latestRef.current.snap.status !== "playing" && !castActiveRef?.current) return;
      persistNow(false);
    }, TICK_MS);
    return () => window.clearInterval(id);
  }, [persistNow, snap.status, castActiveRef]);

  useEffect(() => {
    if (
      snap.status === "playing" ||
      snap.status === "loading" ||
      snap.status === "idle" ||
      snap.status === "ready"
    )
      return;
    persistNow(true);
  }, [persistNow, snap.status]);

  useEffect(() => {
    return () => {
      if (!isActivityRecordingEnabled()) return;
      const previous = latestRef.current;
      record(
        previous.src,
        previous.snap,
        lastGoodPosRef.current,
        previous.season,
        previous.episode,
        previous.authKey,
      );
      lumaStore().flushProgress();
    };
  }, [src.url, src.meta.id, season, episode]);

  useEffect(() => {
    const onUnload = () => persistNow(true);
    window.addEventListener("pagehide", onUnload);
    window.addEventListener("beforeunload", onUnload);
    window.addEventListener("vayra:flush-persist", onUnload);
    return () => {
      window.removeEventListener("pagehide", onUnload);
      window.removeEventListener("beforeunload", onUnload);
      window.removeEventListener("vayra:flush-persist", onUnload);
    };
  }, [persistNow]);
}
