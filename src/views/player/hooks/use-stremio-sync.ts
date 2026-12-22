import {
  CONTINUITY_THRESHOLDS,
  enqueueStremioOutbox,
  isCompletedPlayback,
  isStartedPlayback,
} from "@/lib/continuity";
import { useEffect, useRef } from "react";
import { activeProfileId } from "@/lib/active-profile-id";
import { isActivityRecordingEnabled } from "@/lib/luma/activity-privacy";
import { cloudWriteId, libraryGetOne, libraryPut, type LibraryItem } from "@/lib/stremio";
import type { PlayerSnapshot } from "@/lib/player/bridge";
import {
  getLastExplicitSeek,
  getPlaybackPosition,
  subscribePlaybackClock,
} from "@/lib/player/playback-clock";
import { useProfiles } from "@/lib/profiles";
import { recordWatchedBy } from "@/lib/watched-by";
import type { PlayerSrc } from "@/lib/view";

const TICK_MS = 30000;
const BASE_REFRESH_MS = 30000;
const MIN_POSITION_SEC = CONTINUITY_THRESHOLDS.STARTED_POSITION_SEC;
const STUB_MAX_SEC = CONTINUITY_THRESHOLDS.MIN_TRACKABLE_DURATION_SEC;

let activeFlusher: (() => Promise<void>) | null = null;

export async function flushCloudSync(): Promise<void> {
  if (activeFlusher) await activeFlusher().catch(() => {});
}

export function useStremioSync(params: {
  src: PlayerSrc;
  snap: PlayerSnapshot;
  authKey: string | null;
  resolvedImdbId: string | null;
  resolvedImdbVerified: boolean;
  resolutionSettled: boolean;
  castActiveRef?: { current: boolean };
}) {
  const { src, snap, authKey, resolvedImdbId, resolvedImdbVerified, resolutionSettled, castActiveRef } = params;
  const canonicalId = cloudWriteId(src.meta.id, resolvedImdbId, resolvedImdbVerified);
  const watcherProfileId = useProfiles().activeProfile?.id ?? null;
  useEffect(() => {
    if (!resolutionSettled || !canonicalId || !isActivityRecordingEnabled()) return;
    recordWatchedBy(canonicalId, watcherProfileId);
  }, [resolutionSettled, canonicalId, watcherProfileId]);
  const sessionStartRef = useRef<number>(Date.now());
  const lastSyncedRef = useRef(0);
  const baseItemRef = useRef<LibraryItem | null>(null);
  const fetchedRef = useRef<string | null>(null);
  const lastWrittenMtimesRef = useRef<Set<string>>(new Set());
  const sessionCidRef = useRef<string | null>(null);
  const lastGoodPosRef = useRef(0);
  const wroteOnceRef = useRef(false);
  const loadResetSeenRef = useRef(true);
  const remoteSupersededAtRef = useRef(0);
  const latestRef = useRef({ src, snap, authKey, canonicalId, resolutionSettled });
  latestRef.current = { src, snap, authKey, canonicalId, resolutionSettled };

  const ourVideoId = videoIdFor(src, canonicalId);

  useEffect(() => {
    const writtenMtimes = lastWrittenMtimesRef.current;
    const vid = ourVideoId;
    if (vid && baseItemRef.current) {
      const { src: s, snap: sn, authKey: ak } = latestRef.current;
      const cid = sessionCidRef.current ?? latestRef.current.canonicalId;
      const base = baseItemRef.current?._id === cid ? baseItemRef.current : null;
      const seeded = base?.state as { video_id?: string; timeOffset?: number } | undefined;
      const alreadyResumed =
        seeded?.video_id === vid && (seeded?.timeOffset ?? 0) > CONTINUITY_THRESHOLDS.STARTED_POSITION_MS;
      if (ak && cid && base && !alreadyResumed && isActivityRecordingEnabled()) {
        void writeLibraryItem(ak, s, sn, base, cid, 0.001, false, vid).then((mt) => {
          if (mt) lastWrittenMtimesRef.current.add(mt);
        });
      }
    }
    return () => {
      if (!isActivityRecordingEnabled()) return;
      const { src: s, snap: sn, authKey: ak } = latestRef.current;
      const cid = sessionCidRef.current ?? latestRef.current.canonicalId;
      if (!ak || !cid || !vid) return;
      const pos = getPlaybackPosition() || lastGoodPosRef.current;
      if (!isStartedPlayback(pos * 1000, sn.durationSec * 1000)) return;
      const base = baseItemRef.current?._id === cid ? baseItemRef.current : null;
      const ourMs = Math.floor(pos * 1000);
      const { superseded, explicitSeekAt } = isSupersededByRemote(base, vid, cid, ourMs);
      if (superseded) return;
      void writeLibraryItem(ak, s, sn, base, cid, pos, false, vid, explicitSeekAt).then((mt) => {
        if (mt) writtenMtimes.add(mt);
      });
    };

  }, [ourVideoId, src.url]);

  useEffect(() => {
    sessionStartRef.current = Date.now();
    lastGoodPosRef.current = 0;
    loadResetSeenRef.current = false;
    remoteSupersededAtRef.current = 0;
  }, [ourVideoId, src.url]);

  useEffect(() => {
    if (loadResetSeenRef.current) return;
    if (snap.status === "loading" || (snap.positionSec === 0 && snap.durationSec === 0)) {
      loadResetSeenRef.current = true;
    }
  }, [snap.status, snap.positionSec, snap.durationSec]);

  useEffect(() => {
    sessionCidRef.current = null;
    wroteOnceRef.current = false;
  }, [src.meta.id]);

  useEffect(
    () =>
      subscribePlaybackClock(() => {
        const pos = getPlaybackPosition();
        if (pos >= MIN_POSITION_SEC) lastGoodPosRef.current = pos;
      }),
    [],
  );

  useEffect(() => {
    if (!authKey) return;
    if (!canonicalId) return;
    if (fetchedRef.current === canonicalId) return;
    fetchedRef.current = canonicalId;
    let cancelled = false;
    void libraryGetOne(authKey, canonicalId).then((item) => {
      if (cancelled) return;
      baseItemRef.current = item;
    });
    return () => {
      cancelled = true;
    };
  }, [authKey, canonicalId]);

  useEffect(() => {
    if (!authKey || !canonicalId) return;
    const id = window.setInterval(() => {
      void libraryGetOne(authKey, canonicalId).then((item) => {
        if (item && item._id === latestRef.current.canonicalId) baseItemRef.current = item;
      });
    }, BASE_REFRESH_MS);
    return () => window.clearInterval(id);
  }, [authKey, canonicalId]);

  const isSupersededByRemote = (
    base: LibraryItem | null,
    vid: string | null,
    cid: string,
    ourMs: number,
  ): { superseded: boolean; explicitSeekAt: number } => {
    const explicitSeek = getLastExplicitSeek();
    const explicitSeekAt = explicitSeek.at >= sessionStartRef.current ? explicitSeek.at : 0;
    const remoteMs = (base?.state?.timeOffset ?? 0) as number;
    const remoteMtimeStr = (base as { _mtime?: string } | null)?._mtime ?? "";
    const remoteMtime = Date.parse(remoteMtimeStr);
    const remoteVid =
      ((base?.state as Record<string, unknown> | undefined)?.video_id as string | undefined) ?? cid;

    if (
      !lastWrittenMtimesRef.current.has(remoteMtimeStr) &&
      Number.isFinite(remoteMtime) &&
      remoteMtime > sessionStartRef.current &&
      (remoteVid !== vid || Math.abs(remoteMs - ourMs) > 60_000)
    ) {
      if (explicitSeekAt > remoteMtime) {
        remoteSupersededAtRef.current = 0;
        return { superseded: false, explicitSeekAt };
      }
      remoteSupersededAtRef.current = Math.max(remoteSupersededAtRef.current, remoteMtime);
      return { superseded: true, explicitSeekAt };
    }
    if (remoteSupersededAtRef.current > 0 && explicitSeekAt <= remoteSupersededAtRef.current) {
      return { superseded: true, explicitSeekAt };
    }
    return { superseded: false, explicitSeekAt };
  };

  const writeWithFreshBase = async (isTerminal: boolean, withGet: boolean) => {
    if (!isActivityRecordingEnabled()) return;
    const { src: s, snap: sn, authKey: ak, canonicalId: liveCid, resolutionSettled: settled } = latestRef.current;
    if (!ak || !settled || !loadResetSeenRef.current) return;
    const cid = sessionCidRef.current ?? liveCid;
    if (!cid) return;
    const pos = getPlaybackPosition() || lastGoodPosRef.current;
    if (!isStartedPlayback(pos * 1000, sn.durationSec * 1000)) return;
    const vid = videoIdFor(s, cid);
    const fresh =
      withGet || !wroteOnceRef.current ? await libraryGetOne(ak, cid).catch(() => null) : null;
    if (latestRef.current.authKey !== ak || latestRef.current.src.url !== s.url) return;
    if (fresh) baseItemRef.current = fresh;
    const base = fresh ?? (baseItemRef.current?._id === cid ? baseItemRef.current : null);
    const ourMs = Math.floor(pos * 1000);
    const { superseded, explicitSeekAt } = isSupersededByRemote(base, vid, cid, ourMs);
    if (superseded) return;
    lastSyncedRef.current = ourMs;
    const wroteMtime = await writeLibraryItem(
      ak,
      s,
      sn,
      base,
      cid,
      pos,
      isTerminal,
      undefined,
      explicitSeekAt,
    );
    if (wroteMtime) {
      lastWrittenMtimesRef.current.add(wroteMtime);
      sessionCidRef.current = cid;
      wroteOnceRef.current = true;
    }
  };

  const writeFlushFast = (): Promise<void> => {
    if (!isActivityRecordingEnabled()) return Promise.resolve();
    const { src: s, snap: sn, authKey: ak, canonicalId: liveCid, resolutionSettled: settled } = latestRef.current;
    if (!ak || !settled || !loadResetSeenRef.current) return Promise.resolve();
    const cid = sessionCidRef.current ?? liveCid;
    if (!cid) return Promise.resolve();
    const pos = getPlaybackPosition() || lastGoodPosRef.current;
    if (!isStartedPlayback(pos * 1000, sn.durationSec * 1000)) return Promise.resolve();
    const vid = videoIdFor(s, cid);
    const base = baseItemRef.current?._id === cid ? baseItemRef.current : null;
    const ourMs = Math.floor(pos * 1000);
    const { superseded, explicitSeekAt } = isSupersededByRemote(base, vid, cid, ourMs);
    if (superseded) return Promise.resolve();
    return writeLibraryItem(ak, s, sn, base, cid, pos, true, undefined, explicitSeekAt).then((mt) => {
      if (mt) lastWrittenMtimesRef.current.add(mt);
    });
  };
  const writeFlushFastRef = useRef(writeFlushFast);
  writeFlushFastRef.current = writeFlushFast;
  const writeWithFreshBaseRef = useRef(writeWithFreshBase);
  writeWithFreshBaseRef.current = writeWithFreshBase;

  useEffect(() => {
    const flusher = () => writeFlushFastRef.current();
    activeFlusher = flusher;
    return () => {
      if (activeFlusher === flusher) activeFlusher = null;
    };
  }, []);

  useEffect(() => {
    if (!authKey) return;
    const id = window.setInterval(() => {
      const { snap: sn } = latestRef.current;
      const active = sn.status === "playing" || castActiveRef?.current === true;
      if (!active || !loadResetSeenRef.current) return;
      const pos = getPlaybackPosition();
      if (!isStartedPlayback(pos * 1000, sn.durationSec * 1000)) return;
      if (import.meta.env.DEV && Date.now() - sessionStartRef.current > 30000 && !wroteOnceRef.current) {
        console.warn("[stremio-sync] playing >30s with zero successful cloud writes");
      }
      const ms = pos * 1000;
      if (Math.abs(ms - lastSyncedRef.current) < 4000) return;
      void writeWithFreshBaseRef.current(false, false);
    }, TICK_MS);
    return () => window.clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authKey]);

  useEffect(() => {
    if (snap.status === "paused") void writeWithFreshBaseRef.current(false, true);
    if (snap.status === "ended" || snap.status === "error") void writeWithFreshBaseRef.current(true, true);
  }, [snap.status]);

  useEffect(() => {
    return () => {
      void writeWithFreshBaseRef.current(true, true);
    };
  }, []);

  useEffect(() => {
    const onHide = () => {
      void writeFlushFastRef.current();
    };
    window.addEventListener("pagehide", onHide);
    window.addEventListener("beforeunload", onHide);
    return () => {
      window.removeEventListener("pagehide", onHide);
      window.removeEventListener("beforeunload", onHide);
    };
  }, []);
}

export function videoIdFor(s: PlayerSrc, cid: string | null): string | null {
  if (!cid) return null;
  const isSeries = s.meta.type === "series" || !!s.episode;
  if (!isSeries || !s.episode) return cid;
  const threaded = s.episode.videoId ?? s.episode.kitsuStreamId;
  if (threaded && threaded.split(":")[0] === cid.split(":")[0]) return threaded;
  if (cid.startsWith("tt") && s.episode.imdbSeason != null && s.episode.imdbEpisode != null) {
    return `${cid}:${s.episode.imdbSeason}:${s.episode.imdbEpisode}`;
  }
  return `${cid}:${s.episode.season}:${s.episode.episode}`;
}

type StremioBehaviorHints = {
  defaultVideoId: string | null;
  featuredVideoId: string | null;
  hasScheduledVideos: boolean;
  [extra: string]: unknown;
};

type StremioLibraryItemState = {
  lastWatched: string | null;
  timeWatched: number;
  timeOffset: number;
  overallTimeWatched: number;
  timesWatched: number;
  flaggedWatched: number;
  duration: number;
  video_id: string | null;
  watched: string | null;
  lastVidReleased: string | null;
  noNotif: boolean;
};

type StremioLibraryItem = {
  _id: string;
  name: string;
  type: string;
  poster: string | null;
  posterShape: "square" | "landscape" | "poster";
  removed: boolean;
  temp: boolean;
  _ctime: string | null;
  _mtime: string;
  state: StremioLibraryItemState;
  behaviorHints: StremioBehaviorHints;
};

function pickPosterShape(value: unknown): "square" | "landscape" | "poster" {
  if (value === "square" || value === "landscape" || value === "poster") return value;
  return "poster";
}

async function writeLibraryItem(
  authKey: string,
  src: PlayerSrc,
  snap: PlayerSnapshot,
  base: LibraryItem | null,
  canonicalId: string,
  positionSec: number,
  isTerminal: boolean,
  vidOverride?: string,
  explicitSeekAt = 0,
): Promise<string | null> {
  if (!isActivityRecordingEnabled()) return null;
  if (snap.durationSec > 0 && snap.durationSec < STUB_MAX_SEC) return null;
  const baseName = typeof base?.name === "string" ? base.name.trim() : "";
  const metaName = (src.meta.name ?? "").trim();
  const isAnimeWrite = /^(kitsu|mal|anilist|anidb):/.test(canonicalId) || src.meta.type === "anime";
  const name = isAnimeWrite ? baseName || metaName : metaName || baseName;
  if (!name) return null;

  const profileId = activeProfileId();
  const now = new Date().toISOString();
  const baseRecord = base as unknown as Record<string, unknown> | null;
  const baseState = (baseRecord?.state ?? {}) as Record<string, unknown>;
  const offsetMs = Math.max(0, Math.floor(positionSec * 1000));
  const durationMs = Math.max(0, Math.floor(snap.durationSec * 1000));
  const isSeries = src.meta.type === "series" || !!src.episode;
  const videoId = vidOverride ?? videoIdFor(src, canonicalId) ?? canonicalId;
  const prevVideoId = typeof baseState.video_id === "string" ? baseState.video_id : null;
  const videoChanged = prevVideoId !== null && prevVideoId !== videoId;
  const prevTimesWatched = typeof baseState.timesWatched === "number" ? baseState.timesWatched : 0;
  const prevTimeWatched = typeof baseState.timeWatched === "number" ? baseState.timeWatched : 0;
  const prevOverall = typeof baseState.overallTimeWatched === "number" ? baseState.overallTimeWatched : 0;
  const prevWatched =
    typeof baseState.watched === "string" && baseState.watched.length > 0 ? baseState.watched : null;
  const prevLastVidReleased =
    typeof baseState.lastVidReleased === "string" ? baseState.lastVidReleased : null;
  const prevFlagged = typeof baseState.flaggedWatched === "number" ? baseState.flaggedWatched : 0;
  const effPrevFlagged = videoChanged ? 0 : prevFlagged;
  const priorDuration = typeof baseState.duration === "number" ? baseState.duration : 0;
  const durationShrunk =
    !src.episode && priorDuration > 0 && durationMs > 0 && durationMs < priorDuration * 0.7;
  const playedReal = snap.status !== "error" && !durationShrunk;
  const completed = isCompletedPlayback(offsetMs, durationMs, snap.status === "ended");
  const nowFlagged = playedReal && completed;
  const creditsReset = isTerminal && completed && !src.episode && playedReal;

  const state: StremioLibraryItemState = {
    lastWatched: now,
    timeWatched: offsetMs,
    timeOffset: creditsReset ? 0 : offsetMs,
    overallTimeWatched: prevOverall + (videoChanged ? prevTimeWatched : 0),
    timesWatched: nowFlagged && effPrevFlagged === 0 ? prevTimesWatched + 1 : prevTimesWatched,
    flaggedWatched: nowFlagged ? 1 : effPrevFlagged,
    duration: durationMs,
    video_id: videoId,
    watched: prevWatched,
    lastVidReleased: prevLastVidReleased,
    noNotif: baseState.noNotif === true,
  };

  const baseBehaviorHints =
    (baseRecord?.behaviorHints as StremioBehaviorHints | null | undefined) ?? null;
  const behaviorHints: StremioBehaviorHints = {
    defaultVideoId: baseBehaviorHints?.defaultVideoId ?? null,
    featuredVideoId: baseBehaviorHints?.featuredVideoId ?? null,
    hasScheduledVideos: baseBehaviorHints?.hasScheduledVideos ?? false,
  };

  const baseCtime = typeof baseRecord?._ctime === "string" ? (baseRecord._ctime as string) : null;
  const ctime = baseCtime ?? now;

  const metaPoster =
    typeof src.meta.poster === "string" && src.meta.poster.length > 0 ? src.meta.poster : null;
  const basePoster = typeof base?.poster === "string" && base.poster.length > 0 ? base.poster : null;
  const baseType = base?.type === "series" || base?.type === "movie" ? base.type : null;
  let removed = base ? base.removed === true : true;
  let temp = base ? base.temp === true : true;
  if (temp && state.timesWatched === 0) removed = true;
  if (removed) temp = true;
  const item: StremioLibraryItem = {
    _id: canonicalId,
    name,
    type: src.episode ? "series" : baseType ?? (isSeries ? "series" : "movie"),
    poster: metaPoster ?? basePoster,
    posterShape: pickPosterShape(baseRecord?.posterShape),
    removed,
    temp,
    _ctime: ctime,
    _mtime: now,
    state,
    behaviorHints,
  };

  const payload = item as unknown as LibraryItem;
  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    enqueueStremioOutbox(payload, { profileId, updatedAt: Date.parse(now), explicitSeekAt });
    return null;
  }
  try {
    await libraryPut(authKey, payload);
    return now;
  } catch (e) {
    console.warn("[stremio-sync] put failed — queued in offline outbox", e);
    enqueueStremioOutbox(payload, { profileId, updatedAt: Date.parse(now), explicitSeekAt });
    return null;
  }
}
