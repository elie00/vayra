import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useT } from "@/lib/i18n";
import { usePlaybackPosition } from "@/lib/player/playback-clock";
import { SkipPill } from "@/components/player/skip-pill";
import { activeSegment, type SkipSegment } from "@/lib/skip-intro";
import { useSettings } from "@/lib/settings";
import type { SpoilerMask } from "@/lib/spoilers";
import type { PlayEpisode } from "@/lib/view";

export function nextEpisodeLead(setting: number, durationSec: number): number {
  if (setting === 0) return 0;
  if (setting > 0) return setting;
  return Math.min(45, Math.max(15, Math.round(durationSec * 0.04)));
}

export function SkipPillContainer({
  skipSegments,
  durationSec,
  hasNextEpisode,
  hasNextEpDisplay,
  nextEp,
  nextEpMask,
  visible,
  allowAutoSkip = true,
  onSkip,
  onNextEpisode,
  onCancelAutoNext,
}: {
  skipSegments: SkipSegment[];
  durationSec: number;
  hasNextEpisode: boolean;
  hasNextEpDisplay: boolean;
  nextEp: PlayEpisode | null;
  nextEpMask?: SpoilerMask;
  visible: boolean;
  allowAutoSkip?: boolean;
  onSkip: (sec: number) => void;
  onNextEpisode: () => void;
  onCancelAutoNext: () => void;
}) {
  const { settings } = useSettings();
  const t = useT();
  const positionSec = usePlaybackPosition();
  const positionSecRef = useRef(positionSec);
  positionSecRef.current = positionSec;
  const [undoSkip, setUndoSkip] = useState<{ preSkipSec: number; kind: SkipSegment["kind"] } | null>(null);
  const undoTimerRef = useRef<number | null>(null);

  const triggerSkip = useCallback(
    (seg: SkipSegment) => {
      const preSkipSec = Math.max(0, positionSecRef.current);
      onSkip(seg.endSec);
      setUndoSkip({ preSkipSec, kind: seg.kind });
      if (undoTimerRef.current != null) window.clearTimeout(undoTimerRef.current);
      undoTimerRef.current = window.setTimeout(() => {
        setUndoSkip(null);
        undoTimerRef.current = null;
      }, 4000);
    },
    [onSkip],
  );

  useEffect(
    () => () => {
      if (undoTimerRef.current != null) window.clearTimeout(undoTimerRef.current);
    },
    [],
  );
  const realActiveSkip = activeSegment(skipSegments, positionSec);
  const leadSec = nextEpisodeLead(settings.nextEpisodeLeadSec, durationSec);
  const syntheticOutro = useMemo(() => {
    if (realActiveSkip) return null;
    if (!hasNextEpisode) return null;
    if (durationSec <= 0) return null;
    if (leadSec <= 0) return null;
    const remaining = durationSec - positionSec;
    if (remaining > leadSec || remaining < 0.5) return null;
    const hasRealOutro = skipSegments.some((s) => s.kind === "outro");
    if (hasRealOutro) return null;
    return {
      kind: "outro" as const,
      startSec: Math.max(0, durationSec - leadSec),
      endSec: durationSec,
      source: "chapters" as const,
    };
  }, [realActiveSkip, hasNextEpisode, durationSec, positionSec, skipSegments, leadSec]);
  const remainingSec = Math.max(0, durationSec - positionSec);

  const autoSkippedRef = useRef<SkipSegment | null>(null);
  useEffect(() => {
    autoSkippedRef.current = null;
  }, [skipSegments]);
  useEffect(() => {
    if (!allowAutoSkip || !realActiveSkip) return;
    const wantSkip =
      (realActiveSkip.kind === "intro" && settings.autoSkipIntro) ||
      (realActiveSkip.kind === "recap" && settings.autoSkipRecap) ||
      (realActiveSkip.kind === "outro" && settings.autoSkipOutro) ||
      (realActiveSkip.kind === "ad" && settings.autoSkipAd);
    if (!wantSkip) return;
    if (autoSkippedRef.current === realActiveSkip) return;
    autoSkippedRef.current = realActiveSkip;
    triggerSkip(realActiveSkip);
  }, [
    settings.autoSkipIntro,
    settings.autoSkipRecap,
    settings.autoSkipOutro,
    settings.autoSkipAd,
    allowAutoSkip,
    realActiveSkip,
    triggerSkip,
  ]);

  const [autoHiddenKey, setAutoHiddenKey] = useState<string | null>(null);
  const [dismissedKeys, setDismissedKeys] = useState<Set<string>>(() => new Set());
  useEffect(() => {
    setAutoHiddenKey(null);
    setDismissedKeys(new Set());
  }, [skipSegments]);
  const buttonKey =
    realActiveSkip && settings.showSkipButton
      ? `${realActiveSkip.kind}:${Math.round(realActiveSkip.startSec)}:${Math.round(realActiveSkip.endSec)}`
      : null;
  useEffect(() => {
    if (!buttonKey || settings.skipButtonHideSec <= 0) return;
    const id = window.setTimeout(() => setAutoHiddenKey(buttonKey), settings.skipButtonHideSec * 1000);
    return () => window.clearTimeout(id);
  }, [buttonKey, settings.skipButtonHideSec]);
  const skipHidden =
    buttonKey != null && (buttonKey === autoHiddenKey || dismissedKeys.has(buttonKey));
  const displaySkip = settings.showSkipButton && !skipHidden ? realActiveSkip : null;
  const activeSkip = displaySkip ?? syntheticOutro;

  const skipLabel =
    undoSkip?.kind === "intro"
      ? t("Skipped intro")
      : undoSkip?.kind === "recap"
        ? t("Skipped recap")
        : t("Skipped");

  return (
    <>
      {undoSkip && (
        <div
          role="status"
          className="pointer-events-auto absolute bottom-24 end-7 z-30 flex items-center gap-2.5 rounded-full border border-white/16 bg-[#0d0f13]/88 py-1.5 pe-2 ps-4 text-[12.5px] font-medium text-white shadow-[0_18px_48px_-16px_rgba(0,0,0,0.88)] backdrop-blur-2xl"
        >
          <span>{skipLabel}</span>
          <button
            type="button"
            onClick={() => {
              const target = undoSkip.preSkipSec;
              if (undoTimerRef.current != null) {
                window.clearTimeout(undoTimerRef.current);
                undoTimerRef.current = null;
              }
              setUndoSkip(null);
              onSkip(target);
            }}
            className="rounded-full bg-white/16 px-3 py-1 text-[12px] font-semibold text-white transition-colors hover:bg-white/25"
          >
            {t("Undo")}
          </button>
        </div>
      )}
      <SkipPill
        segment={activeSkip}
        hasNextEp={hasNextEpDisplay && leadSec > 0}
        nextEp={nextEp}
        nextEpMask={nextEpMask}
        remainingSec={remainingSec}
        leadSec={leadSec}
        visible={visible}
        onSkip={() => {
          if (activeSkip) triggerSkip(activeSkip);
        }}
        onNextEpisode={onNextEpisode}
        onCancelAutoNext={onCancelAutoNext}
      onDismiss={
        displaySkip && buttonKey
          ? () => setDismissedKeys((prev) => new Set(prev).add(buttonKey))
          : undefined
      }
      />
    </>
  );
}
