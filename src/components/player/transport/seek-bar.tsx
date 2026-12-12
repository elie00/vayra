import { useEffect, useRef, useState } from "react";
import { useT } from "@/lib/i18n";
import { useSettings } from "@/lib/settings";
import {
  usePlaybackPositionGated,
  usePlaybackBufferedGated,
  usePlaybackDownloadedGated,
  setSeekHovering,
} from "@/lib/player/playback-clock";
import { useTrickplayState } from "@/lib/trickplay";
import { useSkipSegmentsView } from "@/lib/skip-intro/segment-store";
import { ThumbPreview } from "@/components/player/thumb-preview";
import { SeekBarVisual } from "./seek-bar-visual";
import { fmtTime } from "./transport-utils";

const BUFFER_PAD_SEC = 4;
const PENDING_MAX_MS = 2500;

export function SeekBar({
  durationSec,
  onSeek,
  active,
}: {
  durationSec: number;
  onSeek: (s: number) => void;
  active: boolean;
}) {
  const t = useT();
  const ref = useRef<HTMLDivElement>(null);
  const rectRef = useRef<DOMRect | null>(null);
  const [hover, setHover] = useState<number | null>(null);
  const [scrub, setScrub] = useState<number | null>(null);
  const scrubRef = useRef<number | null>(null);
  const [pending, setPending] = useState<number | null>(null);
  const pendingAtRef = useRef<number | null>(null);
  const positionRef = useRef(0);
  const { settings } = useSettings();
  const { active: trickplayActive, bufferedOnly } = useTrickplayState();
  const position = usePlaybackPositionGated(active);
  const buffered = usePlaybackBufferedGated(active);
  const downloaded = usePlaybackDownloadedGated(active);
  const dur = durationSec || 1;
  const value = scrub ?? pending ?? position;
  const pct = Math.max(0, Math.min(1, value / dur)) * 100;
  const cacheFill = Math.max(0, Math.min(1, (position + buffered) / dur));
  const fullyCached = downloaded >= 0.999;
  const bufferedPct =
    fullyCached || settings.seekBarFill === false ? 0 : Math.max(cacheFill, downloaded) * 100;
  const skipSegments = useSkipSegmentsView();
  const segmentSpans = skipSegments
    .filter((s) => s.endSec > s.startSec && durationSec > 0)
    .map((s) => ({
      startPct: Math.max(0, Math.min(100, (s.startSec / dur) * 100)),
      endPct: Math.max(0, Math.min(100, (s.endSec / dur) * 100)),
      color: s.kind === "ad" ? "rgba(239,68,68,0.9)" : undefined,
    }));

  const clearInteraction = () => {
    rectRef.current = null;
    scrubRef.current = null;
    setScrub(null);
    setHover(null);
  };

  useEffect(() => {
    setSeekHovering(hover != null || scrub != null);
  }, [hover, scrub]);
  useEffect(() => () => setSeekHovering(false), []);
  useEffect(() => {
    positionRef.current = position;
  }, [position]);
  useEffect(() => {
    const clearInterruptedInteraction = () => {
      rectRef.current = null;
      scrubRef.current = null;
      setScrub(null);
      setHover(null);
    };
    const onVisibilityChange = () => {
      if (document.visibilityState !== "visible") clearInterruptedInteraction();
    };
    window.addEventListener("blur", clearInterruptedInteraction);
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      window.removeEventListener("blur", clearInterruptedInteraction);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, []);
  useEffect(() => {
    if (pending == null) return;
    let frameId: number;
    const check = () => {
      if (
        Math.abs(positionRef.current - pending) < 0.75 ||
        Date.now() - (pendingAtRef.current ?? 0) >= PENDING_MAX_MS
      ) {
        setPending(null);
        pendingAtRef.current = null;
      } else {
        frameId = requestAnimationFrame(check);
      }
    };
    frameId = requestAnimationFrame(check);
    return () => cancelAnimationFrame(frameId);
  }, [pending]);

  const fromEvent = (clientX: number): number => {
    const r = rectRef.current ?? ref.current?.getBoundingClientRect();
    if (!r || r.width <= 0) return 0;
    const x = Math.max(0, Math.min(1, (clientX - r.left) / r.width));
    return x * dur;
  };

  const onEnter = () => {
    rectRef.current = ref.current?.getBoundingClientRect() ?? null;
  };
  const onMove = (e: React.PointerEvent) => {
    const next = fromEvent(e.clientX);
    setHover(next);
    if (scrubRef.current != null) {
      scrubRef.current = next;
      setScrub(next);
    }
  };
  const onLeave = () => {
    if (scrubRef.current == null) rectRef.current = null;
    setHover(null);
  };
  const onCancel = () => clearInteraction();
  const onDown = (e: React.PointerEvent) => {
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {}
    rectRef.current = ref.current?.getBoundingClientRect() ?? null;
    setPending(null);
    pendingAtRef.current = null;
    const next = fromEvent(e.clientX);
    scrubRef.current = next;
    setScrub(next);
  };
  const onUp = (e: React.PointerEvent) => {
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {}
    const target = scrubRef.current ?? fromEvent(e.clientX);
    if (scrubRef.current != null) {
      onSeek(target);
      setPending(target);
      pendingAtRef.current = Date.now();
    }
    rectRef.current = null;
    scrubRef.current = null;
    setScrub(null);
  };
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (durationSec <= 0) return;
    let target: number | null = null;
    if (e.key === "ArrowLeft") target = Math.max(0, value - (settings.seekBackStepSec || 10));
    else if (e.key === "ArrowRight") target = Math.min(durationSec, value + (settings.seekForwardStepSec || 10));
    else if (e.key === "Home") target = 0;
    else if (e.key === "End") target = durationSec;
    if (target == null) return;
    e.preventDefault();
    e.stopPropagation();
    onSeek(target);
    setPending(target);
    pendingAtRef.current = Date.now();
  };

  return (
    <div dir="ltr" className="pointer-events-auto group/seek relative h-12">
      <div
        ref={ref}
        role="slider"
        tabIndex={0}
        aria-label={t("Position")}
        aria-valuemin={0}
        aria-valuemax={Math.round(durationSec)}
        aria-valuenow={Math.round(value)}
        aria-valuetext={fmtTime(value)}
        onPointerEnter={onEnter}
        onPointerMove={onMove}
        onPointerLeave={onLeave}
        onPointerDown={onDown}
        onPointerUp={onUp}
        onPointerCancel={onCancel}
        onKeyDown={onKeyDown}
        className="absolute inset-0 flex cursor-pointer items-center rounded-full"
      >
        <div className="relative w-full">
        <SeekBarVisual
          settings={settings}
          pct={pct}
          bufferedPct={bufferedPct}
          scrubbing={scrub != null}
          hovered={hover != null}
          segments={segmentSpans}
        />
        {hover != null &&
          (trickplayActive ? (
            <ThumbPreview
              time={hover}
              dur={dur}
              canFetch={!bufferedOnly || hover <= position + Math.max(0, buffered - BUFFER_PAD_SEC)}
            />
          ) : (
            <div
              className="pointer-events-none absolute -top-9 -translate-x-1/2 rounded-md border border-white/12 bg-[#0e1a26]/94 px-2 py-1 font-mono text-[12px] font-semibold tabular-nums text-white shadow-lg backdrop-blur-xl"
              style={{ left: `clamp(28px, ${(hover / dur) * 100}%, calc(100% - 28px))` }}
            >
              {fmtTime(hover)}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
