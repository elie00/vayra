import { startupSubtitleLanguage } from "./startup-subtitles";
import { activeProfileId } from "@/lib/active-profile-id";
import { isActivityRecordingEnabled } from "@/lib/luma/activity-privacy";
import { isCompletedPlayback } from "@/lib/continuity";
import { lumaStore, type LumaResumeEntry } from "@/lib/luma";
import { useEffect, useRef, useState, type RefObject } from "react";
import type { PlayerBridge } from "@/lib/player/bridge";
import { readResumeEntry, resumeChangedAt, saveResumeBatch } from "@/lib/resume";
import { readPlayback, streamMatchesEntry } from "@/lib/playback-history";
import { cloudWriteId, episodeFromVideoId, libraryGetOne } from "@/lib/stremio";
import type { PlayerSrc } from "@/lib/view";
import { videoIdFor } from "./use-stremio-sync";
import { useSettings } from "@/lib/settings";
import { downloadSnapshot } from "@/lib/download/downloads-store";
import { validatedDownloadSource } from "@/lib/download/offline-playback";
import { hasNativeDesktopUx, isMobileTauri } from "@/lib/platform";
import { isLocalEngineUrl } from "@/lib/stremio-server";
import { torrentEnginePrefetch } from "@/lib/torrent/local-engine";
import { parseRuntimeMinutes } from "@/lib/streams/episode-pipeline-input";

const RESUME_PROMPT_MIN_SEC = 30;
const REMOTE_RESUME_TIMEOUT_MS = 600;

export type ResumeBaseline = {
  resumedAtSec: number;
  savedDurationSec: number | null;
  savedEdition: string | null;
  sameSource: boolean;
  lastPlayedAt: number | null;
};

export function useBridgeLoad(params: {
  bridgeRef: RefObject<PlayerBridge | null>;
  inRoomRef: RefObject<boolean>;
  isHostRef: RefObject<boolean>;
  bridgeReady: boolean;
  bridgeKey: string;
  src: PlayerSrc;
  transcodedUrl: string | null;
  season: number | undefined;
  episode: number | undefined;
  authKey: string | null;
}): {
  pendingResumeSec: number | null;
  acknowledgeResume: (action: "resume" | "start-over" | number) => void;
  pendingSeekSec: number | null;
  clearPendingSeek: () => void;
  resumeBaseline: ResumeBaseline | null;
} {
  const {
    bridgeRef,
    inRoomRef,
    isHostRef,
    bridgeReady,
    bridgeKey,
    src,
    transcodedUrl,
    season,
    episode,
    authKey,
  } = params;

  const { settings } = useSettings();
  const resumePromptRef = useRef(settings.resumePrompt);
  resumePromptRef.current = settings.resumePrompt;
  const resumePlaybackRef = useRef(settings.resumePlayback);
  resumePlaybackRef.current = settings.resumePlayback;

  const firstLoadRef = useRef(true);
  const [pendingResumeSec, setPendingResumeSec] = useState<number | null>(null);
  const [pendingSeekSec, setPendingSeekSec] = useState<number | null>(null);
  const [resumeBaseline, setResumeBaseline] = useState<ResumeBaseline | null>(null);
  const ackRef = useRef<((action: "resume" | "start-over" | number) => void) | null>(null);

  useEffect(() => {
    if (!bridgeReady) return;
    const bridge = bridgeRef.current;
    if (!bridge) return;
    const profileId = activeProfileId();
    const playUrl = transcodedUrl ?? src.url;
    ackRef.current = null;
    setPendingResumeSec(null);
    setPendingSeekSec(null);
    setResumeBaseline(null);
    const isFirstLoad = firstLoadRef.current;
    const isAutoRetry = (src.attempt ?? 0) > 0;
    const isLive =
      !!src.meta.id?.startsWith("iptv:") ||
      (!!src.meta.type && !["movie", "series", "anime"].includes(String(src.meta.type).toLowerCase()));
    let cancelled = false;
    let unsubscribeFromDuration: (() => void) | undefined;
    const stopDurationCheck = () => {
      unsubscribeFromDuration?.();
      unsubscribeFromDuration = undefined;
    };
    (async () => {
      const guestInRoom = inRoomRef.current && !isHostRef.current;
      const engineFile = isLocalEngineUrl(playUrl) ? src.streamRef : undefined;
      const runtimeMin = src.episode?.runtime ?? null;
      const minutes = runtimeMin ?? parseRuntimeMinutes(src.meta.runtime) ?? 0;
      // Kick off tail-index prefetch immediately before any cloud resume lookup
      // so MKV cues / MP4 moov arrive in parallel with startup.
      // Explicit transfers have priority over local/cloud history and work
      // even in private mode. A cancelled picker never creates a resume point.
      const transfer = isFirstLoad && !guestInRoom && !isLive && !src.startFromZero &&
        src.handoffSec != null && Number.isFinite(src.handoffSec) && src.handoffSec >= 0
        ? src.handoffSec : null;
      const shouldResume = transfer == null && !isLive && !src.startFromZero && !guestInRoom && resumePlaybackRef.current;
      const saved = shouldResume ? readResumeEntry(src.meta.id, season, episode) : null;
      const atLocalInitial = shouldResume ? resumeChangedAt(src.meta.id, season, episode) : 0;
      const lumaInitial = shouldResume
        ? resolveLumaCandidate(src, season, episode, atLocalInitial, saved?.t ?? 0)
        : null;
      const localMs = lumaInitial
        ? lumaInitial.finished
          ? 0
          : lumaInitial.ms
        : (saved?.ms ?? 0);
      const localStartSec = transfer ?? localMs / 1000;
      const measuredSec = (lumaInitial?.duration || saved?.durationMs || 0) / 1000;
      const estimateSec = measuredSec || minutes * 60;
      const startupSubtitleLang = isLive ? undefined : startupSubtitleLanguage(src, playUrl, settings);
      if (engineFile?.infoHash && engineFile.fileIdx != null && !guestInRoom) {
        void torrentEnginePrefetch(
          engineFile.infoHash,
          engineFile.fileIdx,
          localStartSec > 5 ? localStartSec : 0,
          estimateSec,
          !!startupSubtitleLang,
        );
      }

      const openingVid = videoIdFor(
        src,
        cloudWriteId(src.meta.id, src.imdbId ?? null, src.imdbIdVerified === true),
      );
      const resolved = !shouldResume
        ? { ms: 0, fromRemote: false, fromLuma: false, finished: false }
        : isAutoRetry && localMs > 0
          ? lumaInitial
            ? {
                ms: lumaInitial.ms,
                fromRemote: false,
                fromLuma: true,
                finished: lumaInitial.finished,
                at: lumaInitial.at,
                duration: lumaInitial.duration,
              }
            : { ms: localMs, fromRemote: false, fromLuma: false, finished: false }
          : await resolveStartMs(
              src,
              season,
              episode,
              authKey,
              openingVid,
              saved?.ms ?? 0,
            );
      // A newer episode or a replacement bridge may already be playing.
      if (cancelled || bridgeRef.current !== bridge || activeProfileId() !== profileId) return;
      if ((resolved.fromRemote || resolved.fromLuma) && isActivityRecordingEnabled(profileId)) {
        saveResumeBatch([
          {
            id: src.meta.id,
            ms: resolved.ms,
            season,
            episode,
            t: resolved.at,
            durationMs: resolved.duration,
            cleared: resolved.finished,
          },
        ]);
      }
      firstLoadRef.current = false;
      const startMs = resolved.ms;
      const durationMs =
        (resolved.fromRemote || resolved.fromLuma ? resolved.duration : saved?.durationMs) ||
        (runtimeMin && runtimeMin > 0 ? runtimeMin * 60_000 : 0);
      const finishedNearEnd =
        resolved.finished || isCompletedPlayback(startMs, durationMs);
      const startSec = transfer ?? ((!resumePlaybackRef.current || finishedNearEnd ? 0 : startMs) / 1000);
      const remembered = shouldResume ? readPlayback(src.meta.id, season, episode) : null;
      const hadPreviousCopy =
        remembered?.previousDurationSec != null || remembered?.previousEdition != null;
      const sameSource = hadPreviousCopy
        ? false
        : remembered && src.streamRef
          ? streamMatchesEntry({ ...src.streamRef, url: src.url }, remembered)
          : remembered
            ? streamMatchesEntry({ url: src.url }, remembered)
            : false;
      const savedDurationSec =
        remembered?.previousDurationSec && remembered.previousDurationSec > 0
          ? remembered.previousDurationSec
          : saved?.durationMs && saved.durationMs > 0
            ? Math.round(saved.durationMs / 1000)
            : resolved.fromRemote || resolved.fromLuma
              ? resolved.duration && resolved.duration > 0
                ? Math.round(resolved.duration / 1000)
                : null
              : null;
      const lastPlayedAt =
        Math.max(
          typeof saved?.t === "number" && Number.isFinite(saved.t) ? saved.t : 0,
          typeof resolved.at === "number" && Number.isFinite(resolved.at) ? resolved.at : 0,
        ) || null;
      if (startSec > 5 && !guestInRoom && !isLive) {
        setResumeBaseline({
          resumedAtSec: startSec,
          savedDurationSec,
          savedEdition: remembered?.previousEdition ?? null,
          sameSource,
          lastPlayedAt,
        });
      }
      const eligibleForPrompt =
        isFirstLoad &&
        transfer == null &&
        !isAutoRetry &&
        !isLive &&
        resumePromptRef.current &&
        startSec > RESUME_PROMPT_MIN_SEC &&
        !guestInRoom;
      // If cloud resume moved the start point significantly past the local one,
      // also prefetch around the updated resume position.
      if (
        engineFile?.infoHash &&
        engineFile.fileIdx != null &&
        !guestInRoom &&
        startSec > 5 &&
        Math.abs(startSec - localStartSec) > 20
      ) {
        void torrentEnginePrefetch(engineFile.infoHash, engineFile.fileIdx, startSec, durationMs / 1000 || estimateSec, !!startupSubtitleLang);
      }
      try {
        await bridge.load({
          resolveLocalResume: (hasNativeDesktopUx() || isMobileTauri()) && !isLive && !inRoomRef.current ? async () => {
            const copy = downloadSnapshot().find((d) => d.status === "done" && d.metaId === src.meta.id &&
              (d.url === src.url || d.url === playUrl) && d.season === (src.episode?.season ?? null) && d.episode === (src.episode?.episode ?? null));
            return copy ? (await validatedDownloadSource(copy))?.url ?? null : null;
          } : undefined,
          url: playUrl,
          startupSubtitleLang,
          subtitles: src.subtitles,
          notWebReady: src.notWebReady,
          isLive,
          headers: src.headers,
          startAtSec: guestInRoom
            ? undefined
            : eligibleForPrompt
              ? undefined
              : transfer != null || startSec > 5
                ? startSec
                : isFirstLoad
                  ? undefined
                  : 0,
        });
      } catch (e) {
        if (cancelled) return;
        console.warn("[player] load failed", e);
        return;
      }
      if (cancelled || bridgeRef.current !== bridge) return;
      if (transfer == null && !eligibleForPrompt && !guestInRoom && startSec > 5) {
        let durationHandled = false;
        unsubscribeFromDuration = bridge.subscribe((s) => {
          if (cancelled || durationHandled || s.durationSec <= 0) return;
          // subscribe and seek can both emit synchronously. Mark the check
          // complete before seek, even if subscribe has yet to return.
          durationHandled = true;
          stopDurationCheck();
          if (isCompletedPlayback(startSec * 1000, s.durationSec * 1000)) bridge.seek(0);
        });
        if (durationHandled) stopDurationCheck();
      }
      if (eligibleForPrompt) {
        bridge.pause();
        setPendingResumeSec(startSec);
        ackRef.current = (action) => {
          ackRef.current = null;
          setPendingResumeSec(null);
          if (typeof action === "number") {
            setPendingSeekSec(Math.max(0, startSec - action));
          } else if (action === "resume") {
            setPendingSeekSec(startSec);
          } else {
            setPendingSeekSec(0);
          }
        };
        return;
      }
      if (!inRoomRef.current) {
        bridge.play().catch(() => {});
      }
    })();
    return () => {
      cancelled = true;
      stopDurationCheck();
    };
    // Only a new playback target should restart a load. Changing subtitle arrays
    // or refreshing credentials mid-load must not cancel the active request.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bridgeReady, bridgeKey, src.url, src.meta.id, season, episode, transcodedUrl]);

  const acknowledgeResume = (action: "resume" | "start-over" | number) => {
    ackRef.current?.(action);
  };

  const clearPendingSeek = () => setPendingSeekSec(null);

  return { pendingResumeSec, acknowledgeResume, pendingSeekSec, clearPendingSeek, resumeBaseline };
}

type LumaCandidate = {
  ms: number;
  finished: boolean;
  at: number;
  duration: number;
};

function resolveLumaCandidate(
  src: PlayerSrc,
  season: number | undefined,
  episode: number | undefined,
  atLocal: number,
  savedAt: number,
): LumaCandidate | null {
  const doc = lumaStore().getSnapshot?.()?.document;
  if (!doc || !doc.preferences?.rememberActivity) return null;
  const now = Date.now();
  const isSeriesTarget = typeof season === "number" && typeof episode === "number";
  const matchesRef = (ref: LumaResumeEntry["ref"]): boolean => {
    if (ref.kind === "local-library") {
      const localMatch =
        (src.localLibraryEntryId && ref.entryId === src.localLibraryEntryId) ||
        src.meta.id === `local:${ref.entryId}`;
      if (!localMatch) return false;
    } else {
      const catalogMatch =
        ref.metaId === src.meta.id ||
        (src.imdbIdVerified === true && !!src.imdbId && ref.metaId === src.imdbId);
      if (!catalogMatch) return false;
    }
    if (isSeriesTarget) {
      return ref.episode?.season === season && ref.episode?.episode === episode;
    }
    return !ref.episode;
  };

  let best: { entry: LumaResumeEntry; isCompleted: boolean } | null = null;
  for (const entry of doc.resumes ?? []) {
    if (!matchesRef(entry.ref)) continue;
    if (entry.updatedAt <= atLocal || entry.updatedAt > now + 300_000) continue;
    if (!best || entry.updatedAt > best.entry.updatedAt) {
      best = {
        entry,
        isCompleted: isCompletedPlayback(entry.positionMs, entry.durationMs),
      };
    }
  }
  for (const entry of doc.completed ?? []) {
    if (!matchesRef(entry.ref)) continue;
    if (entry.updatedAt <= atLocal || entry.updatedAt > now + 300_000) continue;
    if (!best || entry.updatedAt > best.entry.updatedAt) {
      best = { entry, isCompleted: true };
    }
  }
  if (!best) return null;
  if (best.isCompleted) {
    return {
      ms: 0,
      finished: true,
      at: best.entry.updatedAt,
      duration: best.entry.durationMs,
    };
  }
  if (best.entry.updatedAt <= savedAt) return null;
  return {
    ms: best.entry.positionMs,
    finished: false,
    at: best.entry.updatedAt,
    duration: best.entry.durationMs,
  };
}

async function resolveStartMs(
  src: PlayerSrc,
  season: number | undefined,
  episode: number | undefined,
  authKey: string | null,
  openingVid: string | null,
  local: number,
): Promise<{ ms: number; fromRemote: boolean; fromLuma: boolean; finished: boolean; at?: number; duration?: number }> {
  const metaId = src.meta.id;
  const imdbId = src.imdbId ?? null;
  const imdbVerified = src.imdbIdVerified === true;
  if (!authKey) {
    const atLocal = resumeChangedAt(metaId, season, episode);
    const saved = readResumeEntry(metaId, season, episode);
    const luma = resolveLumaCandidate(src, season, episode, atLocal, saved?.t ?? 0);
    if (luma) {
      return {
        ms: luma.ms,
        fromRemote: false,
        fromLuma: true,
        finished: luma.finished,
        at: luma.at,
        duration: luma.duration,
      };
    }
    return { ms: saved?.ms ?? local, fromRemote: false, fromLuma: false, finished: false };
  }
  const matchesEpisode = (
    item: { state?: { season?: number; episode?: number; video_id?: string } } | null,
  ) => {
    if (!item) return false;
    if (typeof season !== "number" || typeof episode !== "number") return true;
    const vid = item.state?.video_id;
    if (item.state?.season != null && item.state.episode != null)
      return item.state.season === season && item.state.episode === episode;
    if (openingVid && vid && vid === openingVid) return true;
    const fromVid = episodeFromVideoId(vid);
    const se = item.state?.season ?? fromVid?.season;
    const ep = item.state?.episode ?? fromVid?.episode;
    return se === season && ep === episode;
  };
  const lookups: string[] = [];
  if (metaId.startsWith("tt")) lookups.push(metaId);
  else if (imdbVerified && imdbId?.startsWith("tt")) lookups.push(imdbId, metaId);
  else lookups.push(metaId);
  // Prefer the canonical ID, but retain an already available fallback if the
  // primary lookup exceeds the shared startup deadline.
  type Remote = Awaited<ReturnType<typeof libraryGetOne>>;
  const remotes = await new Promise<Remote[]>((resolve) => {
    const results: Remote[] = lookups.map(() => null);
    let remaining = lookups.length;
    const timer = setTimeout(() => resolve(results.slice()), REMOTE_RESUME_TIMEOUT_MS);
    lookups.forEach((id, index) => {
      void libraryGetOne(authKey, id).catch(() => null).then((item) => {
        results[index] = item;
        remaining -= 1;
        if (remaining === 0 || (index === 0 && matchesEpisode(item) && (item?.state?.timeOffset ?? 0) > 0)) {
          clearTimeout(timer);
          resolve(results.slice());
        }
      });
    });
  });
  // Re-read after the await. A paired device may have advanced (or rewound)
  // this very episode while the library lookup was running.
  const atLocal = resumeChangedAt(metaId, season, episode);
  const savedNow = readResumeEntry(metaId, season, episode);
  const localNow = savedNow?.ms ?? 0;
  const lumaNow = resolveLumaCandidate(src, season, episode, atLocal, savedNow?.t ?? 0);
  const floorAt = Math.max(atLocal, lumaNow?.at ?? 0);
  for (const remote of remotes) {
    if (!remote || !matchesEpisode(remote)) continue;
    const at = Date.parse(remote.state?.lastWatched ?? remote._mtime ?? "");
    const dated = Number.isFinite(at);
    if ((floorAt && (!dated || at <= floorAt)) || at > Date.now() + 300_000) continue;
    const ms = remote.state?.timeOffset ?? 0;
    const duration = remote.state?.duration ?? 0;
    const finished =
      (ms === 0 && remote.state?.flaggedWatched === 1) ||
      isCompletedPlayback(ms, duration);
    if (!Number.isFinite(ms) || (ms <= 0 && !finished)) continue;
    return { ms, fromRemote: true, fromLuma: false, finished, at: dated ? at : undefined, duration };
  }
  if (lumaNow) {
    return {
      ms: lumaNow.ms,
      fromRemote: false,
      fromLuma: true,
      finished: lumaNow.finished,
      at: lumaNow.at,
      duration: lumaNow.duration,
    };
  }
  return { ms: localNow, fromRemote: false, fromLuma: false, finished: false };
}
