import { useEffect, useState, type ReactNode } from "react";
import { usePlaybackDownloadedGated, usePlaybackPositionGated } from "@/lib/player/playback-clock";
import { useT } from "@/lib/i18n";
import { endsAtMs, fmtClock, fmtTime } from "./transport-utils";
import type { TimeFormat } from "@/lib/player-chrome";

function CachedDot({ active }: { active: boolean }): ReactNode {
  const t = useT();
  const downloaded = usePlaybackDownloadedGated(active);
  if (downloaded < 0.999) return null;
  return (
    <span
      className="ms-2 inline-block h-2 w-2 shrink-0 rounded-full bg-[#22c55e] align-middle shadow-[0_0_4px_rgba(34,197,94,0.7)]"
      title={t("Cached")}
    />
  );
}

function cycleTitle(fmt: TimeFormat, t: ReturnType<typeof useT>): string {
  return fmt === "remaining" ? t("Show total length") : t("Show time left");
}

function EndsAt({ positionSec, durationSec, rate, className }: {
  positionSec: number;
  durationSec: number;
  rate: number;
  className: string;
}): ReactNode {
  const t = useT();
  const ends = endsAtMs(positionSec, durationSec, rate, Date.now());
  if (ends == null) return null;
  return <span className={className}>{t("Ends at {time}", { time: fmtClock(ends) })}</span>;
}

export function TimeStart({
  durationSec,
  rate = 1,
  timeFormat,
  isLiveChannel,
  tight,
  active,
  stremio,
  onCycle,
}: {
  durationSec: number;
  rate?: number;
  timeFormat?: TimeFormat;
  isLiveChannel: boolean;
  tight?: boolean;
  active: boolean;
  stremio?: boolean;
  onCycle?: () => void;
}): ReactNode {
  const t = useT();
  const positionSec = usePlaybackPositionGated(active);
  if (isLiveChannel) return null;
  if (stremio) {
    const fmt: TimeFormat = timeFormat ?? "start-end";
    const positionText = fmtTime(positionSec);
    const cls = "pointer-events-auto ms-2 shrink-0 font-medium tabular-nums text-[14px] text-white/90";
    const inner =
      fmt === "elapsed-only" ? (
        <>
          {positionText}
          <CachedDot active={active} />
        </>
      ) : (
        <>
          {positionText}
          <span className="mx-1 text-white/55">/</span>
          {fmt === "remaining"
            ? `-${fmtTime(Math.max(0, (durationSec ?? 0) - positionSec))}`
            : fmtTime(durationSec ?? 0)}
          <CachedDot active={active} />
          <EndsAt positionSec={positionSec} durationSec={durationSec} rate={rate} className="ms-2 text-white/55" />
        </>
      );
    if (onCycle) {
      return (
        <button
          type="button"
          onClick={onCycle}
          title={cycleTitle(fmt, t)}
          className={`${cls} cursor-pointer transition-colors hover:text-white`}
        >
          {inner}
        </button>
      );
    }
    return <span className={cls}>{inner}</span>;
  }
  if (tight) return null;
  return (
    <span className="shrink-0 font-sans font-medium text-[13px] tabular-nums text-white/85 drop-shadow-[0_1px_3px_rgba(0,0,0,0.7)]">
      {fmtTime(positionSec)}
    </span>
  );
}

export function TimeEnd({
  durationSec,
  rate = 1,
  timeFormat,
  isLiveChannel,
  tight,
  active,
  onCycle,
}: {
  durationSec: number;
  rate?: number;
  timeFormat?: TimeFormat;
  isLiveChannel: boolean;
  tight?: boolean;
  active: boolean;
  onCycle?: () => void;
}): ReactNode {
  const t = useT();
  const positionSec = usePlaybackPositionGated(active);
  if (isLiveChannel || tight) return null;
  const fmt: TimeFormat = timeFormat ?? "start-end";
  if (fmt === "elapsed-only") return null;
  const duration = durationSec ?? 0;
  const text =
    fmt === "remaining" ? `-${fmtTime(Math.max(0, duration - positionSec))}` : fmtTime(duration);
  const cls =
    "inline-flex shrink-0 items-center font-sans font-medium text-[13px] tabular-nums text-white/65 drop-shadow-[0_1px_3px_rgba(0,0,0,0.7)]";
  if (onCycle) {
    return (
      <button
        type="button"
        onClick={onCycle}
        title={cycleTitle(fmt, t)}
        className={`${cls} pointer-events-auto cursor-pointer transition-colors hover:text-white/95`}
      >
        {text}
        <CachedDot active={active} />
        <EndsAt positionSec={positionSec} durationSec={duration} rate={rate} className="ms-2 text-white/45" />
      </button>
    );
  }
  return (
    <span className={cls}>
      {text}
      <CachedDot active={active} />
      <EndsAt positionSec={positionSec} durationSec={duration} rate={rate} className="ms-2 text-white/45" />
    </span>
  );
}

export function PlayerClock({ active, className }: { active: boolean; className?: string }): ReactNode {
  const t = useT();
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    setNow(Date.now());
    const id = window.setInterval(() => setNow(Date.now()), 10_000);
    return () => window.clearInterval(id);
  }, [active]);
  return (
    <span
      className={
        className ??
        "font-sans text-[14px] font-medium tabular-nums text-white/80 drop-shadow-[0_1px_4px_rgba(0,0,0,0.7)]"
      }
      aria-label={t("Current time")}
    >
      {fmtClock(now)}
    </span>
  );
}
