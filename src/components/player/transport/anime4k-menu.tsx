import { Sparkles } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { ANIME4K_MODES } from "@/lib/player/anime4k-modes";
import type { Anime4kChoice } from "@/views/player/hooks/use-anime4k";
import { useT } from "@/lib/i18n";
import { useMenuSide } from "../menu-side";
import { Tooltip } from "./tooltip";

const OPTIONS: Array<{ id: Anime4kChoice; label: string }> = [
  { id: "auto", label: "Auto" },
  { id: "off", label: "Off" },
  ...ANIME4K_MODES.map((m) => ({ id: m.id as Anime4kChoice, label: m.label })),
];

export function Anime4kMenu({
  mode,
  onMode,
  onOpenChange,
}: {
  mode: Anime4kChoice;
  onMode: (m: Anime4kChoice) => void;
  onOpenChange?: (open: boolean) => void;
}) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  const { side, measure } = useMenuSide(wrap, 320);
  useEffect(() => {
    onOpenChange?.(open);
  }, [open, onOpenChange]);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      if (!wrap.current?.contains(e.target as Node)) setOpen(false);
    };
    window.addEventListener("mousedown", close);
    return () => window.removeEventListener("mousedown", close);
  }, [open]);
  const active = mode !== "auto" && mode !== "off";
  const accent = open || active;
  const current = OPTIONS.find((o) => o.id === mode);
  const sub = ANIME4K_MODES.find((m) => m.id === mode)?.sub;
  return (
    <div ref={wrap} className="relative">
      <Tooltip label={t("Anime4K upscaling")}>
        <button
          onClick={() => {
            if (!open) measure();
            setOpen((o) => !o);
          }}
          aria-label={t("Anime4K upscaling")}
          className={`flex h-10 min-w-10 items-center justify-center gap-1 rounded-full px-2 transition-[background-color,color,transform] duration-150 active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/80 motion-reduce:transition-none ${
            accent ? "bg-accent/18 text-white ring-1 ring-accent/45 hover:bg-accent/26" : "text-white/80 hover:bg-white/12 hover:text-white"
          }`}
        >
          <Sparkles size={19} strokeWidth={1.9} />
          {active && current ? (
            <span className="text-[11px] font-bold tracking-wider">{current.label.replace("Mode ", "")}</span>
          ) : null}
        </button>
      </Tooltip>
      {open && (
        <div className={`absolute bottom-[calc(100%+12px)] ${side === "start" ? "start-0" : "end-0"} w-[320px] max-w-[calc(100vw-32px)] overflow-hidden rounded-2xl border border-white/12 bg-[#0e1a26]/94 text-white shadow-[0_28px_72px_-20px_rgba(0,0,0,0.92)] backdrop-blur-xl`}>
          <div className="p-2">
            <div className="px-3 pt-1 text-[10.5px] font-semibold uppercase tracking-[0.18em] text-white/50">
              {t("Anime4K")}
            </div>
            <div className="px-3 pb-1.5 pt-0.5 text-[11px] leading-snug text-white/55">
              {sub ? t(sub) : t("Real-time anime upscaling. GPU-intensive.")}
            </div>
            <div className="flex flex-col gap-0.5">
              {OPTIONS.map((o) => {
                const sel = o.id === mode;
                return (
                  <button
                    key={o.id}
                    onClick={() => {
                      onMode(o.id);
                      setOpen(false);
                    }}
                    className={`flex h-9 w-full items-center justify-between rounded-lg px-3 text-start text-[13.5px] transition-colors ${
                      sel ? "bg-accent/18 text-white ring-1 ring-accent/45" : "text-white/75 hover:bg-white/[0.08] hover:text-white"
                    }`}
                  >
                    <span className={sel ? "font-medium" : ""}>{t(o.label)}</span>
                    {o.id === "auto" && (
                      <span className="text-[10.5px] font-semibold uppercase tracking-[0.16em] text-white/50">
                        {t("default")}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
