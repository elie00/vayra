import { RotateCcw, RotateCw } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useT } from "@/lib/i18n";
import { SEEK_STEP_OPTIONS, sanitizeSeekStep } from "@/lib/seek-step";
import { useSettings } from "@/lib/settings";
import { Tooltip } from "./tooltip";

export function SeekStepBtn({
  direction,
  seconds: defaultSeconds,
  onSeekStep,
}: {
  direction: "back" | "forward";
  seconds: number;
  onSeekStep: (delta: number) => void;
}) {
  const t = useT();
  const { settings, update } = useSettings();
  const Icon = direction === "back" ? RotateCcw : RotateCw;
  const word = direction === "back" ? t("Back") : t("Forward");
  const seconds = sanitizeSeekStep(
    direction === "back" ? settings.seekBackStepSec : settings.seekForwardStepSec,
    defaultSeconds,
  );
  const [pickerOpen, setPickerOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  const holdTimerRef = useRef<number | null>(null);
  const claimedRef = useRef(false);

  useEffect(() => {
    if (!pickerOpen) return;
    const onDoc = (e: PointerEvent) => {
      if (!wrapRef.current?.contains(e.target as Node)) setPickerOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setPickerOpen(false);
    };
    window.addEventListener("pointerdown", onDoc);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("pointerdown", onDoc);
      window.removeEventListener("keydown", onKey);
    };
  }, [pickerOpen]);

  const cancelTimer = () => {
    if (holdTimerRef.current != null) {
      window.clearTimeout(holdTimerRef.current);
      holdTimerRef.current = null;
    }
  };

  useEffect(() => cancelTimer, []);

  const onPointerDown = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    if (pickerOpen) return;
    claimedRef.current = false;
    cancelTimer();
    holdTimerRef.current = window.setTimeout(() => {
      holdTimerRef.current = null;
      claimedRef.current = true;
      setPickerOpen(true);
    }, 380);
  };

  // Native keyboard and accessibility activation deliver a click without
  // pointer events. A completed long press consumes its own trailing click.
  const onClick = (event: React.MouseEvent<HTMLButtonElement>) => {
    if (pickerOpen || (event.detail > 0 && claimedRef.current)) return;
    onSeekStep(direction === "back" ? -seconds : seconds);
  };

  const onPointerLeave = () => {
    cancelTimer();
  };

  const commitChoice = (s: number) => {
    if (direction === "back") update({ seekBackStepSec: s });
    else update({ seekForwardStepSec: s });
    setPickerOpen(false);
  };

  return (
    <div ref={wrapRef} className="relative">
      <Tooltip label={t("{word} {n}s · hold for options", { word, n: seconds })}>
        <button
          type="button"
          onPointerDown={onPointerDown}
          onPointerUp={cancelTimer}
          onClick={onClick}
          onPointerLeave={onPointerLeave}
          onPointerCancel={onPointerLeave}
          onContextMenu={(e) => {
            e.preventDefault();
            setPickerOpen(true);
          }}
          aria-label={t("{word} {n} seconds. Hold for options", { word, n: seconds })}
          className={`relative flex h-10 w-10 items-center justify-center rounded-full transition-[background-color,color,transform] duration-150 active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/80 motion-reduce:transition-none ${
            pickerOpen ? "bg-white/18 text-white ring-1 ring-white/15" : "text-white/82 hover:bg-white/12 hover:text-white"
          }`}
        >
          <Icon size={24} strokeWidth={1.85} />
          <span className="absolute font-mono text-[8.5px] font-bold tabular-nums leading-none">
            {seconds}
          </span>
        </button>
      </Tooltip>
      {pickerOpen && (
        <div className="absolute bottom-[calc(100%+12px)] left-1/2 z-30 -translate-x-1/2 overflow-hidden rounded-2xl border border-white/12 bg-[#0e1a26]/94 p-1.5 shadow-[0_24px_60px_-18px_rgba(0,0,0,0.9)] backdrop-blur-xl animate-in fade-in zoom-in-95 duration-150">
          <div className="border-b border-white/12 px-2.5 pb-2 pt-1.5 text-center text-[10.5px] font-semibold uppercase tracking-[0.18em] text-white/55">
            {word}
          </div>
          <div className="flex flex-col-reverse gap-1 pt-1.5">
            {SEEK_STEP_OPTIONS.map((s) => {
              const isSel = s === seconds;
              return (
                <button
                  key={s}
                  type="button"
                  onClick={() => commitChoice(s)}
                  className={`flex h-9 w-12 items-center justify-center rounded-xl font-mono text-[12px] font-semibold tabular-nums transition-colors ${
                    isSel
                      ? "bg-accent/18 text-white ring-1 ring-accent/45"
                      : "text-white/75 hover:bg-white/12 hover:text-white"
                  }`}
                  aria-label={t("{word} {n} seconds", { word, n: s })}
                >
                  {s}s
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
