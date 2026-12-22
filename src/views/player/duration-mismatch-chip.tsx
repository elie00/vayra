import { X } from "lucide-react";
import { useState } from "react";
import type { SourceDescriptor } from "@/lib/together/protocol";
import { formatRuntime } from "@/lib/together/source-descriptor";
import { useT } from "@/lib/i18n";
import { DURATION_MISMATCH_S } from "./player-utils";
import type { SoloMismatchInfo } from "./solo-mismatch";

export function DurationMismatchChip(props: {
  hostSource: SourceDescriptor | null;
  guestDurationSec: number;
  casting: boolean;
  currentUrl: string;
  switcherOpen: boolean;
  onFindCloser: () => void;
}) {
  const t = useT();
  const { hostSource, guestDurationSec, casting, currentUrl, switcherOpen, onFindCloser } = props;
  const [dismissedKey, setDismissedKey] = useState<string | null>(null);

  const hostDuration = hostSource?.durationSec ?? 0;
  const mismatch =
    !casting &&
    hostDuration > 0 &&
    guestDurationSec > 0 &&
    Math.abs(guestDurationSec - hostDuration) > DURATION_MISMATCH_S;
  if (!mismatch || switcherOpen) return null;

  const pairKey = `${hostSource?.infoHash ?? hostDuration}|${currentUrl}`;
  if (dismissedKey === pairKey) return null;

  return (
    <div className="pointer-events-auto absolute bottom-24 left-1/2 z-40 flex -translate-x-1/2 items-center gap-3 rounded-full border border-white/12 bg-[#0e1a26]/90 py-2 ps-4 pe-2 text-[12.5px] text-white shadow-[0_18px_44px_-14px_rgba(0,0,0,0.75)] backdrop-blur-xl">
      <span className="whitespace-nowrap">
        {t("Your copy runs {guest}, host's runs {host}. Sync may drift.", {
          guest: formatRuntime(guestDurationSec),
          host: formatRuntime(hostDuration),
        })}
      </span>
      <button
        type="button"
        onClick={onFindCloser}
        className="whitespace-nowrap rounded-full px-2.5 py-1 font-semibold text-white transition-colors hover:bg-white/14"
      >
        {t("Find closer match")}
      </button>
      <button
        type="button"
        onClick={() => setDismissedKey(pairKey)}
        aria-label={t("Dismiss")}
        className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-white/65 transition-colors hover:bg-white/10 hover:text-white"
      >
        <X size={13} strokeWidth={2.2} />
      </button>
    </div>
  );
}

export function SoloDurationMismatchChip(props: {
  mismatch: SoloMismatchInfo | null;
  alignedTarget?: { targetSec: number; deltaSec: number; confidence: number; matchedLine?: string } | null;
  casting: boolean;
  currentUrl: string;
  switcherOpen: boolean;
  onJumpAligned?: (targetSec: number) => void;
  onStartOver: () => void;
  onFindCloser: () => void;
}) {
  const t = useT();
  const { mismatch, alignedTarget, casting, currentUrl, switcherOpen, onJumpAligned, onStartOver, onFindCloser } = props;
  const [dismissedKey, setDismissedKey] = useState<string | null>(null);

  if (!mismatch || casting || switcherOpen) return null;

  const pairKey = `${mismatch.savedDurationSec ?? 0}|${mismatch.savedEdition ?? ""}|${currentUrl}`;
  if (dismissedKey === pairKey) return null;

  const label =
    mismatch.savedEdition && mismatch.currentEdition
      ? t("Different edition detected ({saved} vs {current}).", {
          saved: mismatch.savedEdition,
          current: mismatch.currentEdition,
        })
      : t("Different duration ({current} vs {saved}). Position may be off.", {
          current: formatRuntime(mismatch.currentDurationSec),
          saved: mismatch.savedDurationSec ? formatRuntime(mismatch.savedDurationSec) : "?",
        });

  return (
    <div
      role="status"
      aria-live="polite"
      className="pointer-events-auto absolute bottom-24 left-1/2 z-40 flex -translate-x-1/2 items-center gap-2.5 rounded-full border border-white/12 bg-[#0e1a26]/90 py-2 ps-4 pe-2 text-[12.5px] text-white shadow-[0_18px_44px_-14px_rgba(0,0,0,0.75)] backdrop-blur-xl"
    >
      <span className="whitespace-nowrap">{label}</span>
      {alignedTarget && onJumpAligned && (
        <button
          type="button"
          onClick={() => {
            setDismissedKey(pairKey);
            onJumpAligned(alignedTarget.targetSec);
          }}
          className="whitespace-nowrap rounded-full bg-accent px-2.5 py-1 font-semibold text-canvas transition-opacity hover:opacity-90"
        >
          {t("Jump to matched scene ({time})", { time: formatRuntime(alignedTarget.targetSec) })}
        </button>
      )}
      <button
        type="button"
        onClick={() => {
          setDismissedKey(pairKey);
          onStartOver();
        }}
        className="whitespace-nowrap rounded-full bg-white/12 px-2.5 py-1 font-semibold text-white transition-colors hover:bg-white/20"
      >
        {t("Start Over")}
      </button>
      <button
        type="button"
        onClick={onFindCloser}
        className="whitespace-nowrap rounded-full px-2.5 py-1 font-medium text-white/85 transition-colors hover:bg-white/14 hover:text-white"
      >
        {t("Find closer match")}
      </button>
      <button
        type="button"
        onClick={() => setDismissedKey(pairKey)}
        aria-label={t("Dismiss")}
        className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-white/65 transition-colors hover:bg-white/10 hover:text-white"
      >
        <X size={13} strokeWidth={2.2} />
      </button>
    </div>
  );
}
