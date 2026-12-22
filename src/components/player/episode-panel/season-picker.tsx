import { ChevronDown } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useT } from "@/lib/i18n";

export function SeasonPicker({
  seasons,
  active,
  onChange,
}: {
  seasons: number[];
  active: number;
  onChange: (n: number) => void;
}) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.isComposing) return;
      e.preventDefault();
      e.stopPropagation();
      setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [open]);

  return (
    <div ref={ref} className="relative shrink-0">
      <button
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="listbox"
        aria-expanded={open}
        className="flex h-9 items-center gap-1.5 rounded-full bg-white/[0.08] ps-3.5 pe-2.5 text-[13px] font-semibold text-white ring-1 ring-white/12 transition-colors hover:bg-white/[0.14]"
      >
        {t("Season {n}", { n: active })}
        <ChevronDown
          size={15}
          strokeWidth={2.4}
          className={`text-white/65 transition-transform duration-200 ${open ? "rotate-180" : ""}`}
        />
      </button>
      {open && (
        <div className="absolute end-0 top-full z-30 mt-2 w-44 overflow-hidden rounded-2xl border border-white/12 bg-[#0e1a26]/95 backdrop-blur-xl shadow-[0_18px_44px_-14px_rgba(0,0,0,0.8)] animate-in fade-in slide-in-from-top-1 duration-150">
          <div className="flex max-h-[52vh] flex-col gap-0.5 overflow-y-auto p-1.5 [scrollbar-width:thin]">
            {seasons.map((n) => (
              <button
                key={n}
                onClick={() => {
                  onChange(n);
                  setOpen(false);
                }}
                className={`flex w-full items-center rounded-xl px-3.5 py-2.5 text-start text-[13.5px] transition-colors ${
                  n === active
                    ? "bg-accent/18 font-semibold text-white ring-1 ring-accent/45"
                    : "text-white/75 hover:bg-white/10 hover:text-white"
                }`}
              >
                {t("Season {n}", { n })}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
