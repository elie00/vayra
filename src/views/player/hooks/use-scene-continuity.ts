import { useEffect, useMemo, useState } from "react";
import {
  alignSceneByDialogue,
  captureDialogueAnchor,
  indexWatchedCues,
  readDialogueAnchor,
  rememberDialogueAnchor,
  sceneAnchorKey,
  type SubtitleCueLike,
} from "@/lib/continuity";
import { activeProfileId } from "@/lib/active-profile-id";
import { isActivityRecordingEnabled } from "@/lib/luma/activity-privacy";
import { getPlaybackPosition, subscribePlaybackClock } from "@/lib/player/playback-clock";
import type { PlayerSnapshot } from "@/lib/player/bridge";
import type { PlayerSrc } from "@/lib/view";
import type { SoloMismatchInfo } from "../solo-mismatch";

export type AlignedSceneTarget = {
  targetSec: number;
  deltaSec: number;
  confidence: number;
  matchedLine: string;
};

/**
 * Maintains a spoiler-free watched scene index + source-independent dialogue
 * alignment when switching to an alternate cut/edition during solo playback.
 */
export function useSceneContinuity(params: {
  src: PlayerSrc;
  liveUrl: string;
  snap: PlayerSnapshot;
  isLiveLike: boolean;
  soloMismatch: SoloMismatchInfo | null;
}): AlignedSceneTarget | null {
  const { src, liveUrl, snap, isLiveLike, soloMismatch } = params;
  const [parsed, setParsed] = useState<{ url: string; cues: SubtitleCueLike[] } | null>(null);
  const season = src.episode?.season;
  const episode = src.episode?.episode;
  const profile = activeProfileId();
  const key = sceneAnchorKey(src.meta.id, season, episode);
  const recording = isActivityRecordingEnabled(profile);
  const selected = snap.subtitleTracks.find((track) => track.selected);
  const subUrl = !isLiveLike && recording
    ? selected?.url ?? src.subtitlePreselect?.url ?? src.subtitles?.[0]?.url ?? null
    : null;
  const cues = parsed?.url === subUrl ? parsed?.cues : undefined;

  useEffect(() => {
    if (!subUrl) {
      setParsed(null);
      return;
    }
    let cancelled = false;
    void import("@/lib/subtitles/parser")
      .then((m) => m.fetchAndParse(subUrl))
      .then((rows) => {
        if (!cancelled) setParsed({ url: subUrl, cues: rows });
      })
      .catch(() => {
        if (!cancelled) setParsed(null);
      });
    return () => { cancelled = true; };
  }, [subUrl]);

  // Freeze the old source before new clock ticks or a slow subtitle response
  // can overwrite it. Never match new media against the previous cue array.
  const priorAnchor = useMemo(() => {
    const saved = recording ? readDialogueAnchor(key) : null;
    return saved?.sourceUrl === liveUrl ? null : saved;
  }, [key, liveUrl, recording]);

  useEffect(() => {
    if (!cues?.length || !recording || isLiveLike || snap.status !== "playing") return;
    let previous = getPlaybackPosition();
    let from = previous;
    let lastAnchor = -1;
    let at = performance.now();
    const allowed = () => profile === activeProfileId() && isActivityRecordingEnabled(profile);
    const flush = () => {
      if (previous <= from || !allowed()) return;
      indexWatchedCues({
        metaId: src.meta.id,
        type: src.meta.type === "movie" ? "movie" : "series",
        title: src.meta.name,
        poster: src.meta.poster,
        season,
        episode,
        watchedFromSec: from,
        maxWatchedSec: previous,
        cues,
        chapters: snap.chapters,
      });
      from = previous;
    };
    const observe = () => {
      const current = getPlaybackPosition();
      const now = performance.now();
      const delta = current - previous;
      const elapsed = (now - at) / 1000;
      if (delta < 0 || elapsed > 5 || delta > Math.max(1, elapsed * (snap.rate || 1) + 0.5)) {
        flush();
        from = current;
      }
      at = now;
      previous = current;
      if (current < 5 || Math.floor(current) === lastAnchor) return;
      lastAnchor = Math.floor(current);
      if (!allowed()) {
        from = current;
        return;
      }
      const chapter = snap.chapters?.reduce<string | undefined>(
        (acc, ch) => (ch.startSec <= current ? ch.title || acc : acc), undefined,
      );
      const anchor = captureDialogueAnchor(cues, current, {
        durationSec: snap.durationSec > 0 ? snap.durationSec : undefined,
        chapterTitle: chapter,
        sourceUrl: liveUrl,
      });
      if (anchor) rememberDialogueAnchor(key, anchor);
      if (current - from >= 25) flush();
    };
    observe();
    const unsubscribe = subscribePlaybackClock(observe);
    return () => { unsubscribe(); flush(); };
  }, [cues, episode, isLiveLike, key, liveUrl, profile, recording, season, snap.chapters, snap.durationSec,
    snap.rate, snap.status, src.meta.id, src.meta.name, src.meta.poster, src.meta.type]);

  return useMemo<AlignedSceneTarget | null>(() => {
    if (!soloMismatch || isLiveLike || !cues) return null;
    if (!priorAnchor || (priorAnchor.sourceUrl && priorAnchor.sourceUrl === liveUrl)) return null;
    const res = alignSceneByDialogue(priorAnchor, cues, {
      targetChapters: snap.chapters,
    });
    if (!res.matched || Math.abs(res.deltaSec) < 5) return null;
    return {
      targetSec: res.targetSec,
      deltaSec: res.deltaSec,
      confidence: res.confidence,
      matchedLine: res.matchedLine,
    };
  }, [cues, isLiveLike, priorAnchor, liveUrl, snap.chapters, soloMismatch]);
}
