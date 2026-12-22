import { Cast, Loader2, Subtitles, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { discoverCastDevices, type CastDeviceInfo } from "@/lib/cast";
import { useT } from "@/lib/i18n";
import { CastIcon } from "./cast-icon";

export function CastMenu({
  open,
  anchor,
  onClose,
  onPick,
  hasActiveSub,
  burnSubsOnTv,
  setBurnSubsOnTv,
}: {
  open: boolean;
  anchor: { right: number; bottom: number } | null;
  onClose: () => void;
  onPick: (device: CastDeviceInfo) => void;
  hasActiveSub: boolean;
  burnSubsOnTv: boolean;
  setBurnSubsOnTv: (next: boolean) => void;
}) {
  const t = useT();
  const [devices, setDevices] = useState<CastDeviceInfo[]>([]);
  const [loading, setLoading] = useState(false);
  const [scanCount, setScanCount] = useState(0);
  const wrapRef = useRef<HTMLDivElement>(null);
  // Monotonic id of the scan whose results we still care about. Any scan whose
  // id no longer matches has been superseded (menu reopened, rescan pressed, or
  // menu closed) and its late results/state updates are dropped. The native
  // discovery can't be truly aborted mid-flight, so this keeps things
  // idempotent and prevents updates after unmount/close.
  const scanIdRef = useRef(0);

  useEffect(() => {
    if (!open) return;
    // Supersede any scan already in flight so its late resolve is ignored, then
    // claim this generation as the current one.
    const myScan = ++scanIdRef.current;
    setLoading(true);
    setDevices([]);
    void discoverCastDevices()
      .then((rows) => {
        if (scanIdRef.current !== myScan) return;
        setDevices(rows);
      })
      .finally(() => {
        if (scanIdRef.current === myScan) setLoading(false);
      });
    const ref = scanIdRef;
    return () => {
      // Invalidate this scan on close/unmount/rescan so no state update lands
      // afterwards and no concurrent scan stays "current".
      if (ref.current === myScan) ref.current++;
    };
  }, [open, scanCount]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!wrapRef.current?.contains(e.target as Node)) onClose();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.isComposing) return;
      e.preventDefault();
      e.stopPropagation();
      onClose();
    };
    window.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey, true);
    };
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      ref={wrapRef}
      onMouseDown={(e) => e.stopPropagation()}
      className="animate-popover-in fixed z-[140] w-[320px] rounded-2xl border border-white/12 bg-[#0e1a26]/94 p-4 text-white shadow-[0_24px_60px_-18px_rgba(0,0,0,0.8)] backdrop-blur-xl"
      style={{
        right: anchor ? window.innerWidth - anchor.right : 24,
        bottom: anchor ? window.innerHeight - anchor.bottom + 12 : 80,
      }}
    >
      <div className="mb-2 flex items-center justify-between">
        <span className="flex items-center gap-2 text-[12.5px] font-semibold text-white">
          <Cast size={13} strokeWidth={2.4} />
          {t("Cast to TV or speaker")}
        </span>
        <button
          onClick={onClose}
          aria-label={t("Close")}
          className="flex h-6 w-6 items-center justify-center rounded-full text-white/55 transition-colors hover:bg-white/10 hover:text-white"
        >
          <X size={13} />
        </button>
      </div>
      {hasActiveSub && (
        <>
          <button
            type="button"
            role="switch"
            aria-checked={burnSubsOnTv}
            onClick={() => setBurnSubsOnTv(!burnSubsOnTv)}
            className="group mb-2 flex w-full items-start gap-3 rounded-xl border border-white/12 bg-white/[0.05] px-3 py-2.5 text-start transition-colors hover:border-white/24 hover:bg-white/[0.09]"
          >
            <span
              className={`mt-0.5 flex h-[18px] w-8 shrink-0 items-center rounded-full px-[3px] transition-colors duration-200 ${
                burnSubsOnTv ? "bg-white" : "bg-white/18"
              }`}
            >
              <span
                className={`h-3 w-3 rounded-full shadow-sm transition-transform duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] ${
                  burnSubsOnTv ? "translate-x-[14px] bg-[#0c141b] rtl:-translate-x-[14px]" : "translate-x-0 bg-white"
                }`}
              />
            </span>
            <span className="flex min-w-0 flex-1 flex-col gap-0.5">
              <span className="flex items-center gap-1.5 text-[12.5px] font-semibold text-white">
                <Subtitles
                  size={12.5}
                  strokeWidth={2.4}
                  className={burnSubsOnTv ? "text-white" : "text-white/55"}
                />
                {t("Burn in subtitles")}
              </span>
              <span className="text-[11px] leading-snug text-white/55">
                {burnSubsOnTv
                  ? t("Subtitles are baked into the picture so they always show. Re-encodes the video.")
                  : t("Subtitles may not appear on the TV.")}
              </span>
            </span>
          </button>
          <div className="mb-2 h-px bg-white/12" />
        </>
      )}
      {loading ? (
        <div className="flex items-center gap-2 px-1 py-3 text-[12.5px] text-white/70">
          <Loader2 size={13} strokeWidth={2.2} className="animate-spin text-white" />
          {t("Scanning your network…")}
        </div>
      ) : devices.length === 0 ? (
        <div className="flex flex-col gap-2 px-1 py-3">
          <p className="text-[12.5px] text-white/70">
            {t("No Chromecast, DLNA, or Roku devices found. Make sure your TV is on, woken up, and on the same Wi-Fi.")}
          </p>
          <button
            onClick={() => setScanCount((c) => c + 1)}
            className="self-start rounded-md border border-white/12 px-2 py-1 text-[11.5px] font-semibold text-white/75 transition-colors hover:border-white/25 hover:text-white"
          >
            {t("Scan again")}
          </button>
        </div>
      ) : (
        <div className="flex flex-col gap-1">
          {devices.map((d) => (
            <button
              key={d.id}
              onClick={() => onPick(d)}
              disabled={d.unavailable_reason != null}
              className={`flex items-center gap-3 rounded-lg px-2.5 py-2 text-start transition-colors ${
                d.unavailable_reason != null
                  ? "cursor-not-allowed opacity-45"
                  : "hover:bg-white/[0.08]"
              }`}
            >
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-white/[0.08] p-1">
                <CastIcon device={d} size={28} />
              </span>
              <div className="flex min-w-0 flex-1 flex-col">
                <span className="flex items-center gap-1.5 truncate text-[13px] font-medium text-white">
                  <span className="truncate">{d.name}</span>
                  {d.audio_only && (
                    <span className="shrink-0 rounded-md bg-accent/18 px-1.5 py-0.5 text-[9.5px] font-bold uppercase tracking-[0.12em] text-white ring-1 ring-accent/45">
                      {t("Audio")}
                    </span>
                  )}
                </span>
                <span className="truncate text-[11px] text-white/55">
                  {d.unavailable_reason === "airplay2_pairing"
                    ? t("Requires AirPlay 2 pairing — not supported. Use the DLNA entry for this TV.")
                    : d.unavailable_reason != null
                      ? t("Unavailable")
                      : d.kind === "dlna"
                        ? d.model ?? t("DLNA TV")
                        : d.model || `${d.host}:${d.port}`}
                </span>
              </div>
            </button>
          ))}
          <button
            onClick={() => setScanCount((c) => c + 1)}
            className="mt-1 self-start rounded-md px-2 py-1 text-[11px] font-medium text-white/60 transition-colors hover:bg-white/10 hover:text-white"
          >
            {t("Rescan")}
          </button>
        </div>
      )}
    </div>
  );
}
