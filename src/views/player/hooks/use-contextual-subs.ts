import { useCallback, useEffect, useRef, type RefObject } from "react";
import type { PlayerBridge, PlayerSnapshot, TrackInfo } from "@/lib/player/bridge";
import { isForcedTrack, pickBestTrack } from "@/lib/subtitles/language";
import type { Settings } from "@/lib/settings";

/** Duration temporary subtitles stay on after an instant skip-back ("What did they say?"). */
export const TEMP_SUB_SKIP_BACK_MS = 15_000;
const MAX_SKIP_BACK_SEC = 30;

type TempReason = "mute" | "skip-back";

// Module-level pointer so useTrackAutoload's subsOff guard does not immediately
// turn off temporary contextual subtitles while mute/skip-back is active.
let activeTemporaryTrackId: string | null = null;

export function isTemporarySubtitleTrack(trackId?: string | null): boolean {
  if (!activeTemporaryTrackId) return false;
  return trackId == null ? true : trackId === activeTemporaryTrackId;
}

export function clearTemporarySubtitleState(): void {
  activeTemporaryTrackId = null;
}

function pickTempSubTrack(tracks: TrackInfo[], settings: Settings): TrackInfo | null {
  if (tracks.length === 0) return null;
  const preferred =
    settings.preferredSubLangs && settings.preferredSubLangs.length > 0
      ? settings.preferredSubLangs
      : settings.preferredLanguages && settings.preferredLanguages.length > 0
        ? settings.preferredLanguages
        : ["English"];
  const preferredPick = pickBestTrack(tracks, preferred);
  if (preferredPick) return preferredPick;
  const nonForced = tracks.find((t) => !isForcedTrack(t));
  return nonForced ?? tracks[0] ?? null;
}

/**
 * Apple TV–style contextual temporary subtitles:
 *  - Muting playback while subtitles are off temporarily enables the preferred track
 *    without modifying saved preferences, and turns it back off on unmute.
 *  - Skipping back (<= 30s) while subtitles are off temporarily shows subtitles
 *    for 15 seconds ("What did they say?"), then restores them off.
 */
export function useContextualSubs(params: {
  bridgeRef: RefObject<PlayerBridge | null>;
  snap: PlayerSnapshot;
  settings: Settings;
  isLive: boolean;
  resetKey: string;
}) {
  const { bridgeRef, snap, settings, isLive, resetKey } = params;
  const snapRef = useRef(snap);
  snapRef.current = snap;
  const settingsRef = useRef(settings);
  settingsRef.current = settings;

  const tempRef = useRef<{ reason: TempReason; trackId: string } | null>(null);
  const skipTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const prevMutedRef = useRef<boolean>(snap.muted);

  const clearTimer = useCallback(() => {
    if (skipTimerRef.current != null) {
      clearTimeout(skipTimerRef.current);
      skipTimerRef.current = null;
    }
  }, []);

  const cancelTemporarySubs = useCallback(() => {
    clearTimer();
    tempRef.current = null;
    activeTemporaryTrackId = null;
  }, [clearTimer]);

  useEffect(() => {
    cancelTemporarySubs();
    prevMutedRef.current = snapRef.current.muted;
    return () => {
      cancelTemporarySubs();
    };
  }, [resetKey, cancelTemporarySubs]);

  // Mute -> turn on temporary subtitles; Unmute -> restore off if mute enabled them.
  useEffect(() => {
    const prevMuted = prevMutedRef.current;
    prevMutedRef.current = snap.muted;
    if (prevMuted === snap.muted) return;
    if (snap.muted) {
      const selected = snap.subtitleTracks.find((t) => t.selected);
      if (selected) {
        // If skip-back already activated temp subs, promote reason to mute so unmute handles teardown.
        if (tempRef.current && tempRef.current.trackId === selected.id) {
          clearTimer();
          tempRef.current = { reason: "mute", trackId: selected.id };
        }
        return;
      }
      const chosen = pickTempSubTrack(snap.subtitleTracks, settingsRef.current);
      if (!chosen) return;
      clearTimer();
      tempRef.current = { reason: "mute", trackId: chosen.id };
      activeTemporaryTrackId = chosen.id;
      bridgeRef.current?.setSubtitleTrack(chosen.id);
    } else if (tempRef.current?.reason === "mute") {
      const activeId = tempRef.current.trackId;
      const selected = snap.subtitleTracks.find((t) => t.selected);
      tempRef.current = null;
      activeTemporaryTrackId = null;
      // Only turn off if the user didn't manually switch to a different subtitle track.
      if (!selected || selected.id === activeId) {
        bridgeRef.current?.setSubtitleTrack(null);
      }
    }
  }, [snap.muted, snap.subtitleTracks, bridgeRef, clearTimer]);

  // Skip back (<= 30s) -> temporarily enable subtitles for 15 seconds.
  const onSkipBack = useCallback(
    (deltaSec: number) => {
      if (isLive) return;
      if (!Number.isFinite(deltaSec) || deltaSec >= 0 || Math.abs(deltaSec) > MAX_SKIP_BACK_SEC) {
        return;
      }
      const curSnap = snapRef.current;
      const selected = curSnap.subtitleTracks.find((t) => t.selected);
      if (selected) {
        // Extend active skip-back timer if already showing temporary skip-back subtitles.
        if (tempRef.current?.reason === "skip-back" && tempRef.current.trackId === selected.id) {
          clearTimer();
          const expectedId = selected.id;
          skipTimerRef.current = setTimeout(() => {
            skipTimerRef.current = null;
            if (tempRef.current?.reason !== "skip-back" || tempRef.current.trackId !== expectedId) return;
            tempRef.current = null;
            activeTemporaryTrackId = null;
            if (!snapRef.current.muted) {
              bridgeRef.current?.setSubtitleTrack(null);
            }
          }, TEMP_SUB_SKIP_BACK_MS);
        }
        return;
      }
      const chosen = pickTempSubTrack(curSnap.subtitleTracks, settingsRef.current);
      if (!chosen) return;
      clearTimer();
      tempRef.current = { reason: "skip-back", trackId: chosen.id };
      activeTemporaryTrackId = chosen.id;
      bridgeRef.current?.setSubtitleTrack(chosen.id);
      const expectedId = chosen.id;
      skipTimerRef.current = setTimeout(() => {
        skipTimerRef.current = null;
        if (tempRef.current?.reason !== "skip-back" || tempRef.current.trackId !== expectedId) return;
        tempRef.current = null;
        activeTemporaryTrackId = null;
        if (!snapRef.current.muted) {
          bridgeRef.current?.setSubtitleTrack(null);
        }
      }, TEMP_SUB_SKIP_BACK_MS);
    },
    [isLive, bridgeRef, clearTimer],
  );

  return { onSkipBack, cancelTemporarySubs };
}
