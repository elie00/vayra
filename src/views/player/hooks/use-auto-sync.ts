import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import { getCuesAnySource } from "@/lib/subtitles/extract";
import type { PlayerBridge, PlayerSnapshot } from "@/lib/player/bridge";
import {
  registerAutoSyncTrigger,
  resetAutoSyncState,
  setAutoSyncState,
  type AutoSyncStatus,
} from "@/lib/player/auto-sync-state";
import type { PlayerSrc } from "@/lib/view";
import type { Settings } from "@/lib/settings";
import type { SubCue } from "@/lib/subtitles/parser";
import { applySync } from "@/lib/subtitles/text-sync";
import { toSrt, toVtt } from "@/lib/subtitles/serialize";
import { estimateSubtitleOffset, type AutoSyncResult } from "@/lib/subtitles/auto-sync";
import { writeSubtitleTempFile } from "@/lib/subtitles/temp-file";

export type { AutoSyncStatus };

export function useAutoSync(params: {
  bridgeRef: RefObject<PlayerBridge | null>;
  src: PlayerSrc;
  snap: PlayerSnapshot;
  engine: "html5" | "mpv" | "exo";
  settings: Settings;
}) {
  const { bridgeRef, src, snap, engine, settings } = params;
  const [status, setStatus] = useState<AutoSyncStatus>("idle");
  const doneKeyRef = useRef<string | null>(null);
  const inFlightRef = useRef(false);
  const runIdRef = useRef(0);
  const lastTrackKeyRef = useRef<string | null>(null);
  const syncedOutputAddedRef = useRef(false);

  const selectedTrack = snap.subtitleTracks.find((t) => t.selected) ?? null;
  const selectedId = selectedTrack?.id ?? null;
  const selectedExternal = Boolean(selectedTrack?.external);
  const selectedTitle = selectedTrack?.title ?? "";
  const canTrigger = engine === "mpv" && snap.durationSec >= 60 && Boolean(selectedTrack);

  const runSync = useCallback(
    async (manual: boolean) => {
      if (inFlightRef.current) return;
      if (engine !== "mpv" || snap.durationSec < 60) return;
      if (!selectedTrack) return;

      if (!manual) {
        if (!settings.subtitleAutoSync) return;
        if (isLoopback(src.url)) return;
        if (!selectedExternal) return;
        if (/^Synced \((SRT|VTT)\)$/i.test(selectedTitle)) return;
        const key = `${engine}|${src.url}|${selectedId}`;
        if (doneKeyRef.current === key) return;
      }

      const b = bridgeRef.current;
      if (!b) return;
      if (!manual) doneKeyRef.current = `${engine}|${src.url}|${selectedId}`;

      const myRunId = ++runIdRef.current;
      const current = () => runIdRef.current === myRunId && bridgeRef.current === b;
      inFlightRef.current = true;

      try {
        let cues: SubCue[] | null;
        if (manual) {
          setStatus("analyzing");
          setAutoSyncState({ status: "analyzing", offsetSec: null, reason: null });
          cues = await loadCues(b, selectedExternal ? null : src.url, src.headers);
          if (!current()) return;
          if (!cues || cues.length < 4) {
            setStatus("declined");
            setAutoSyncState({ status: "declined", offsetSec: null, reason: "Not enough cues" });
            return;
          }
        } else {
          cues = await loadCues(b, selectedExternal ? null : src.url, src.headers);
          if (!current() || !cues || cues.length < 4) return;
          setStatus("analyzing");
          setAutoSyncState({ status: "analyzing", offsetSec: null, reason: null });
        }

        const result = await estimateSubtitleOffset({
          mediaUrl: src.url,
          headers: src.headers,
          cues: cues.map((c) => [c.start, c.end] as [number, number]),
          durationSec: snap.durationSec,
          infoHash: null,
        });
        if (!current()) return;
        if (!result) {
          setStatus("declined");
          setAutoSyncState({ status: "declined", offsetSec: null, reason: null });
          return;
        }
        const alreadyInSync =
          Math.abs(result.offsetSec) < 0.25 && Math.abs(result.ratio - 1) < 0.003;
        if (!alreadyInSync) {
          const fmt = formatOf(b);
          const filePath = await prepareResult(cues, result, fmt);
          if (!current()) return;
          syncedOutputAddedRef.current = true;
          const accepted = await b.addSubtitle(filePath, undefined, "Synced (" + fmt.toUpperCase() + ")", true);
          if (!current()) return;
          if (!accepted) throw new Error("Subtitle track was not accepted");
          b.setSubDelay(0);
        }
        if (!current()) return;
        const reportedOffset = alreadyInSync ? 0 : result.offsetSec;
        setStatus("synced");
        setAutoSyncState({ status: "synced", offsetSec: reportedOffset, reason: null });
      } catch (e) {
        if (current()) {
          syncedOutputAddedRef.current = false;
          const reason = e instanceof Error ? e.message : String(e);
          setStatus("error");
          setAutoSyncState({ status: "error", offsetSec: null, reason });
        }
      } finally {
        if (runIdRef.current === myRunId) {
          inFlightRef.current = false;
        }
      }
    },
    [
      bridgeRef,
      engine,
      selectedExternal,
      selectedId,
      selectedTitle,
      selectedTrack,
      settings.subtitleAutoSync,
      snap.durationSec,
      src.headers,
      src.url,
    ],
  );

  // Reset status when switching to a different source or non-synced track
  useEffect(() => {
    const sourceKey = JSON.stringify([engine, src.url]) + "|";
    const trackKey = sourceKey + (selectedId ?? "");
    if (lastTrackKeyRef.current === null) {
      lastTrackKeyRef.current = trackKey;
      return;
    }
    if (lastTrackKeyRef.current !== trackKey) {
      const sameSource = lastTrackKeyRef.current.startsWith(sourceKey);
      lastTrackKeyRef.current = trackKey;
      if (sameSource && syncedOutputAddedRef.current && /^Synced \((SRT|VTT)\)$/i.test(selectedTitle)) {
        syncedOutputAddedRef.current = false;
        return;
      }
      syncedOutputAddedRef.current = false;
      runIdRef.current += 1;
      doneKeyRef.current = null;
      inFlightRef.current = false;
      setStatus("idle");
      setAutoSyncState({ status: "idle", offsetSec: null, reason: null });
    }
  }, [engine, src.url, selectedId, selectedTitle]);

  // Keep canTrigger and manual trigger callback updated in shared store
  useEffect(() => {
    setAutoSyncState({ canTrigger });
    if (!canTrigger) {
      registerAutoSyncTrigger(null);
      return;
    }
    registerAutoSyncTrigger(() => {
      void runSync(true);
    });
    return () => {
      registerAutoSyncTrigger(null);
    };
  }, [canTrigger, runSync]);

  // Reset shared store on unmount
  useEffect(() => {
    return () => {
      runIdRef.current += 1;
      doneKeyRef.current = null;
      inFlightRef.current = false;
      registerAutoSyncTrigger(null);
      resetAutoSyncState();
    };
  }, []);

  // Automatic sync when eligible external subtitle is selected
  useEffect(() => {
    void runSync(false);
  }, [runSync]);

  return status;
}

function isLoopback(url: string): boolean {
  return /^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])[:/]/i.test(url);
}

async function loadCues(b: PlayerBridge, mediaUrl: string | null, headers?: Record<string, string> | null) {
  const result = await getCuesAnySource(b, mediaUrl, headers ?? undefined);
  return result.ok ? result.source.cues : null;
}

function formatOf(b: PlayerBridge): "srt" | "vtt" {
  const url = b.getSelectedTrackUrl() ?? "";
  return /\.vtt(\?|#|$)/i.test(url) ? "vtt" : "srt";
}

async function prepareResult(
  cues: SubCue[],
  r: AutoSyncResult,
  fmt: "srt" | "vtt",
) {
  const shift = (t: number) => r.offsetSec + (r.ratio - 1) * t;
  const finalCues = applySync(cues, shift, 0);
  const text = fmt === "vtt" ? toVtt(finalCues) : toSrt(finalCues);
  return writeSubtitleTempFile(text, fmt);
}
