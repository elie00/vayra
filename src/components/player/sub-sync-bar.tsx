/**
 * SubSyncBar — شريط مزامنة الترجمة الحي
 * ينزل من أعلى الـ player مثل SubStyleBar
 * يتيح التحكم بتأخير/تقديم الترجمة أثناء تشغيل الفيديو مباشرة
 */
import { Check, Loader2, RotateCcw, Type, Wand2, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useT } from "@/lib/i18n";
import { triggerManualAutoSync, useAutoSyncState } from "@/lib/player/auto-sync-state";
import { closeSyncBar, useSyncBarOpen } from "@/lib/player/sub-sync";

const IDLE_MS = 12000;
const round = (v: number) => Math.round(v * 100) / 100;

type Props = {
  delaySec: number;
  onDelay: (sec: number) => void;
  onEnterSync?: () => void;
  syncAvailable?: boolean;
};

export function SubSyncBar({ delaySec, onDelay, onEnterSync, syncAvailable }: Props) {

  const t = useT();
  const open = useSyncBarOpen();
  const autoSync = useAutoSyncState();
  const [localDelay, setLocalDelay] = useState(delaySec);
  const savedRef = useRef(delaySec);

  // Capture the original value only once. Live preview changes also arrive
  // through delaySec and must not overwrite the value used by Discard.
  const wasOpen = useRef(false);
  useEffect(() => {
    if (open) {
      setLocalDelay(delaySec);
      if (!wasOpen.current) savedRef.current = delaySec;
    }
    wasOpen.current = open;
  }, [delaySec, open]);

  // Auto-close after idle
  useEffect(() => {
    if (!open || autoSync.status === "analyzing") return;
    let timer = window.setTimeout(closeSyncBar, IDLE_MS);
    const bump = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(closeSyncBar, IDLE_MS);
    };
    window.addEventListener("pointermove", bump);
    window.addEventListener("pointerdown", bump);
    window.addEventListener("keydown", bump);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("pointermove", bump);
      window.removeEventListener("pointerdown", bump);
      window.removeEventListener("keydown", bump);
    };
  }, [open, autoSync.status]);

  // Escape to close
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.isComposing) return;
      e.preventDefault();
      e.stopPropagation();
      closeSyncBar();
    };
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, [open]);

  // Apply delay to player live
  const applyDelay = (sec: number) => {
    const v = round(sec);
    setLocalDelay(v);
    onDelay(v);
  };

  // Save = just close (delay is already applied live)
  const handleSave = () => {
    savedRef.current = localDelay;
    closeSyncBar();
  };

  // Discard = restore saved value
  const handleDiscard = () => {
    applyDelay(savedRef.current);
    closeSyncBar();
  };

  const isDirty = round(localDelay) !== round(savedRef.current);
  const isNonZero = localDelay !== 0;

  if (!open) return null;

  return (
    <div className="pointer-events-none absolute inset-x-0 top-0 z-30 flex justify-center px-6 pt-[68px] animate-in fade-in slide-in-from-top-2 duration-300">
      <div
        role="toolbar"
        data-subtitle-sync
        aria-label={t("Subtitle sync")}
        className="pointer-events-auto flex items-stretch gap-2.5 rounded-[16px] border border-white/12 bg-[#0e1a26]/94 px-2.5 py-2 text-white shadow-[0_24px_64px_rgba(0,0,0,0.85)] backdrop-blur-xl"
      >
        {/* Left Side: Text Sync & Auto-Sync */}
        <div className="flex flex-1 items-center gap-1.5">
          {onEnterSync && (
            <button
              type="button"
              onClick={() => {
                closeSyncBar();
                onEnterSync();
              }}
              disabled={!syncAvailable}
              title={syncAvailable ? t("Sync subtitles via text") : t("Select a subtitle track to sync")}
              aria-label={t("Sync via text")}
              className={`flex h-10 items-center gap-2 rounded-xl px-3.5 text-[13px] font-semibold transition-[transform,opacity,background-color,border-color,color] ${
                syncAvailable
                  ? "bg-white/[0.08] text-white/80 hover:bg-white/[0.14] hover:text-white active:scale-95"
                  : "bg-white/[0.04] opacity-55 cursor-not-allowed text-white/40"
              }`}
            >
              <Type size={15} strokeWidth={2} />
              <span className="hidden lg:inline">{t("Text Sync")}</span>
            </button>
          )}
          {autoSync.canTrigger && (
            <button
              type="button"
              onClick={() => triggerManualAutoSync()}
              disabled={autoSync.status === "analyzing"}
              title={t("Auto-Sync subtitle")}
              aria-label={t("Auto-Sync")}
              className="flex h-10 items-center gap-1.5 rounded-xl bg-white/[0.08] px-3 text-[13px] font-semibold text-white/80 transition-[transform,opacity,background-color,color] hover:bg-white/[0.14] hover:text-white active:scale-95 disabled:opacity-60"
            >
              {autoSync.status === "analyzing" ? (
                <Loader2 size={14} strokeWidth={2.2} className="animate-spin text-white" />
              ) : (
                <Wand2 size={14} strokeWidth={2} className="text-white" />
              )}
              <span className="hidden lg:inline">{t("Auto-Sync")}</span>
            </button>
          )}
          {autoSync.canTrigger && autoSync.status !== "idle" && (
            <span role="status" aria-live="polite" className="sync-feedback inline-flex items-center rounded-lg bg-white/[0.08] px-2 py-1 text-[11px] font-medium text-white/75 whitespace-nowrap">
              {autoSync.status === "analyzing"
                ? t("Syncing subtitles…")
                : autoSync.status === "synced"
                  ? autoSync.offsetSec === 0 || autoSync.offsetSec == null
                    ? t("Already in sync")
                    : t("Synced ({offset})", {
                        offset: `${autoSync.offsetSec >= 0 ? "+" : ""}${autoSync.offsetSec.toFixed(1)}s`,
                      })
                  : t("Could not auto-sync")}
            </span>
          )}
        </div>

        {/* Center Side: Sync Controls */}
        <div className="flex items-center gap-[2px] rounded-xl bg-white/[0.06] p-[2px] ring-1 ring-white/10">
          <StepBtn
            label="−0.5s"
            onClick={() => applyDelay(localDelay - 0.5)}
            wide
          />
          <StepBtn
            label="−0.1s"
            onClick={() => applyDelay(localDelay - 0.1)}
          />
          
          <div className="mx-1.5 flex h-10 w-[96px] items-center justify-center rounded-lg bg-[#0c141b]/75">
            <DelayDisplay value={localDelay} nonZero={isNonZero} onReset={() => applyDelay(0)} />
          </div>

          <StepBtn
            label="+0.1s"
            onClick={() => applyDelay(localDelay + 0.1)}
          />
          <StepBtn
            label="+0.5s"
            onClick={() => applyDelay(localDelay + 0.5)}
            wide
          />
        </div>

        {/* Right Side: Save & Discard */}
        <div className="flex flex-1 items-center justify-end gap-1.5">
          {isDirty && (
            <button
              type="button"
              onClick={handleDiscard}
              title={t("Discard changes")}
              aria-label={t("Discard changes")}
              className="flex h-10 w-10 items-center justify-center rounded-xl text-white/65 transition-colors hover:bg-white/10 hover:text-rose-300 active:scale-95"
            >
              <RotateCcw size={16} strokeWidth={2.2} />
            </button>
          )}

          <button
            type="button"
            onClick={handleSave}
            aria-label={t("Save")}
            className="flex h-10 items-center gap-1.5 rounded-xl bg-white px-4 text-[13px] font-semibold text-[#0c141b] transition-[transform,opacity,background-color,border-color,color] hover:brightness-110 active:scale-95"
          >
            <Check size={16} strokeWidth={2.6} />
            {t("Done")}
          </button>

          <button
            type="button"
            onClick={closeSyncBar}
            aria-label={t("Close")}
            className="ms-1 flex h-10 w-10 items-center justify-center rounded-xl text-white/65 transition-colors hover:bg-white/10 hover:text-white active:scale-95"
          >
            <X size={18} strokeWidth={2.2} />
          </button>
        </div>
      </div>
    </div>
  );
}

// ─── Sub-components ───────────────────────────────────────────────────────────

function StepBtn({
  label,
  onClick,
  wide,
}: {
  label: string;
  onClick: () => void;
  wide?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`flex h-[36px] items-center justify-center rounded-[10px] font-mono text-[13px] font-bold tabular-nums text-white/75 transition-colors hover:bg-white/12 hover:text-white active:scale-95 ${
        wide ? "w-14" : "w-12"
      }`}
    >
      {label}
    </button>
  );
}

function DelayDisplay({
  value,
  nonZero,
  onReset,
}: {
  value: number;
  nonZero: boolean;
  onReset: () => void;
}) {
  const t = useT();
  return (
    <div className="relative flex h-full w-full items-center justify-center">
      <span
        className={`text-center font-mono text-[15px] font-bold tabular-nums transition-colors ${
          nonZero ? "text-white" : "text-white/55"
        }`}
      >
        {value >= 0 ? "+" : ""}
        {value.toFixed(2)}s
      </span>
      {nonZero && (
        <button
          type="button"
          onClick={onReset}
          aria-label={t("Reset sync")}
          title={t("Reset to 0")}
          className="absolute -end-2 -top-2 flex h-5 w-5 items-center justify-center rounded-full bg-white/15 text-white/75 shadow-sm transition-colors hover:bg-white/25 hover:text-rose-300"
        >
          <RotateCcw size={10} strokeWidth={2.5} />
        </button>
      )}
    </div>
  );
}
