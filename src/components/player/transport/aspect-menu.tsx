import { RotateCcw, SlidersHorizontal } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { CROP_PRESETS } from "@/views/player/hooks/use-video-fill";
import { PICTURE_KEYS, PICTURE_TEMPLATES, TweakSlider, useTweaks } from "@/views/settings/mpv-panel/dials";
import { useT } from "@/lib/i18n";
import { useMenuSide } from "../menu-side";
import { Tooltip } from "./tooltip";

export function AspectMenu({
  mode,
  onMode,
  onOpenChange,
}: {
  mode: string;
  onMode: (id: string) => void;
  onOpenChange?: (open: boolean) => void;
}) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  const { side, measure } = useMenuSide(wrap, 360);
  const { tweaks, setTweak, applyPatch } = useTweaks();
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
  const aspectActive = mode !== "fit";
  const pictureActive = PICTURE_KEYS.some((k) => tweaks[k] != null && tweaks[k] !== "");
  const accent = open || aspectActive || pictureActive;
  const current = CROP_PRESETS.find((m) => m.id === mode);
  return (
    <div ref={wrap} className="relative">
      <Tooltip label={t("Picture")}>
        <button
          onClick={() => {
            if (!open) measure();
            setOpen((o) => !o);
          }}
          aria-label={t("Picture")}
          className={`flex h-10 min-w-10 items-center justify-center gap-1 rounded-full px-2 transition-[background-color,color,transform] duration-150 active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/80 motion-reduce:transition-none ${
            accent ? "bg-accent/18 text-white ring-1 ring-accent/45 hover:bg-accent/26" : "text-white/80 hover:bg-white/12 hover:text-white"
          }`}
        >
          <SlidersHorizontal size={19} strokeWidth={1.9} />
          {aspectActive && current ? (
            <span className="text-[11px] font-bold tabular-nums tracking-wider">{current.label}</span>
          ) : null}
        </button>
      </Tooltip>
      {open && (
        <div className={`absolute bottom-[calc(100%+12px)] ${side === "start" ? "start-0" : "end-0"} w-[360px] max-w-[calc(100vw-32px)] overflow-hidden rounded-2xl border border-white/12 bg-[#0e1a26]/94 text-white shadow-[0_28px_72px_-20px_rgba(0,0,0,0.92)] backdrop-blur-xl`}>
          <div className="flex max-h-[70vh] flex-col overflow-y-auto [scrollbar-width:thin]">
            <div className="p-3">
            <div className="flex items-center justify-between px-1 pb-2">
              <span className="text-[10.5px] font-semibold uppercase tracking-[0.18em] text-white/50">
                {t("Picture")}
              </span>
              {pictureActive && (
                <button
                  type="button"
                  onClick={() => applyPatch(Object.fromEntries(PICTURE_KEYS.map((k) => [k, null])))}
                  className="flex items-center gap-1 text-[11.5px] font-semibold text-white/60 transition-colors hover:text-white"
                >
                  <RotateCcw size={11} strokeWidth={2.4} />
                  {t("Reset")}
                </button>
              )}
            </div>
            <div className="flex flex-wrap gap-1.5 px-1">
              {PICTURE_TEMPLATES.map((tpl) => (
                <button
                  key={tpl.label}
                  type="button"
                  title={t(tpl.sub)}
                  onClick={() => applyPatch(tpl.patch)}
                  className="rounded-full border border-white/12 bg-white/[0.06] px-3 py-1.5 text-[12px] font-semibold text-white/80 transition-colors hover:border-white/25 hover:bg-white/[0.11] hover:text-white"
                >
                  {t(tpl.label)}
                </button>
              ))}
            </div>
            <div className="mt-2 flex flex-col">
              <TweakSlider compact tweaks={tweaks} setTweak={setTweak} mpvKey="brightness" label={t("Brightness")} min={-50} max={50} step={1} def={0} />
              <TweakSlider compact tweaks={tweaks} setTweak={setTweak} mpvKey="contrast" label={t("Contrast")} min={-50} max={50} step={1} def={0} />
              <TweakSlider compact tweaks={tweaks} setTweak={setTweak} mpvKey="saturation" label={t("Saturation")} min={-50} max={50} step={1} def={0} />
              <TweakSlider compact tweaks={tweaks} setTweak={setTweak} mpvKey="gamma" label={t("Gamma")} min={-50} max={50} step={1} def={0} />
              <TweakSlider compact tweaks={tweaks} setTweak={setTweak} mpvKey="sharpen" label={t("Sharpen")} min={0} max={2} step={0.05} def={0} fmt={(v) => v.toFixed(2)} />
            </div>
          </div>
          <div className="border-t border-white/12 p-2">
            <div className="px-3 pb-1.5 pt-1 text-[10.5px] font-semibold uppercase tracking-[0.18em] text-white/50">
              {t("Aspect ratio")}
            </div>
            <div className="flex flex-col gap-0.5">
              {CROP_PRESETS.map((m) => {
                const sel = m.id === mode;
                return (
                  <button
                    key={m.id}
                    onClick={() => {
                      onMode(m.id);
                      setOpen(false);
                    }}
                    className={`flex h-10 w-full items-center justify-between rounded-lg px-3 text-start text-[14px] transition-colors ${
                      sel ? "bg-accent/18 text-white ring-1 ring-accent/45" : "text-white/75 hover:bg-white/[0.08] hover:text-white"
                    }`}
                  >
                    <span className={sel ? "font-medium" : ""}>{t(m.label)}</span>
                    {m.id === "fit" && (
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
        </div>
      )}
    </div>
  );
}
