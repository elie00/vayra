import { useEffect, useMemo, useRef, useState } from "react";
import {
  alignSceneByDialogue,
  captureDialogueAnchor,
  indexWatchedCues,
  readDialogueAnchor,
  rememberDialogueAnchor,
  sceneAnchorKey,
  type SubtitleCueLike,
} from "@/lib/continuity";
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
  const [cues, setCues] = useState<SubtitleCueLike[]>([]);
  const cuesUrlRef = useRef<string | null>(null);
  const lastIndexedSecRef = useRef<number>(-1);
  const season = src.episode?.season;
  const episode = src.episode?.episode;
  const key = sceneAnchorKey(src.meta.id, season, episode);

  const subUrl = !isLiveLike ? src.subtitles?.[0]?.url ?? null : null;

  useEffect(() => {
    if (!subUrl || cuesUrlRef.current === subUrl) {
      if (!subUrl) {
        cuesUrlRef.current = null;
        setCues([]);
      }
      return;
    }
    let cancelled = false;
    void import("@/lib/subtitles/parser")
      .then((m) => m.fetchAndParse(subUrl))
      .then((parsed) => {
        if (cancelled) return;
        cuesUrlRef.current = subUrl;
        setCues(parsed);
      })
      .catch(() => {
        if (!cancelled) setCues([]);
      });
    return () => {
      cancelled = true;
    };
  }, [subUrl]);

  useEffect(() => {
    lastIndexedSecRef.current = -1;
  }, [key, liveUrl]);

  // Continuously record a dialogue anchor for source-switch resilience and index
  // strictly watched cues (cue.start <= snap.positionSec) into Scene Memory.
  useEffect(() => {
    if (isLiveLike || snap.positionSec < 5 || cues.length === 0) return;
    const chapter = snap.chapters?.reduce<string | undefined>(
      (acc, ch) => (ch.startSec <= snap.positionSec ? ch.title || acc : acc),
      undefined,
    );
    const anchor = captureDialogueAnchor(cues, snap.positionSec, {
      durationSec: snap.durationSec > 0 ? snap.durationSec : undefined,
      chapterTitle: chapter,
      sourceUrl: liveUrl,
    });
    if (anchor) {
      rememberDialogueAnchor(key, anchor);
    }

    const bucket = Math.floor(snap.positionSec / 25);
    if (bucket !== lastIndexedSecRef.current) {
      lastIndexedSecRef.current = bucket;
      indexWatchedCues({
        metaId: src.meta.id,
        type: src.meta.type === "movie" ? "movie" : "series",
        title: src.meta.name,
        poster: src.meta.poster,
        season,
        episode,
        maxWatchedSec: snap.positionSec,
        cues,
        chapters: snap.chapters,
      });
    }
  }, [cues, episode, isLiveLike, key, liveUrl, season, snap.chapters, snap.durationSec, snap.positionSec, src.meta.id, src.meta.name, src.meta.poster, src.meta.type]);

  return useMemo<AlignedSceneTarget | null>(() => {
    if (!soloMismatch || isLiveLike) return null;
    const priorAnchor = readDialogueAnchor(key);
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
  }, [cues, isLiveLike, key, liveUrl, snap.chapters, soloMismatch]);
}
