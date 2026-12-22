import { ChevronDown } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { IptvPlaylistSource } from "@/lib/iptv/types";
import { useT } from "@/lib/i18n";

export function InlineSourceSwitcher({
  sources,
  selectedId,
  onSelect,
}: {
  sources: IptvPlaylistSource[];
  selectedId: string | null;
  onSelect: (id: string) => void;
}) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!wrapRef.current?.contains(e.target as Node)) setOpen(false);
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

  if (sources.length <= 1) return null;
  const active = sources.find((s) => s.id === selectedId);

  return (
    <div ref={wrapRef} className="relative shrink-0">
      <button
        onClick={() => setOpen((v) => !v)}
        className="flex h-11 items-center gap-2.5 rounded-xl border border-white/12 bg-white/[0.06] px-3.5 pe-3 text-[13.5px] font-medium text-white transition-colors hover:bg-white/[0.12]"
      >
        <span className="flex h-2 w-2 shrink-0 rounded-full bg-danger" />
        <span className="max-w-[200px] truncate">{active?.name ?? t("Pick playlist")}</span>
        <ChevronDown
          size={15}
          strokeWidth={2}
          className={`text-white/55 transition-transform ${open ? "rotate-180" : ""}`}
        />
      </button>
      {open && (
        <div className="absolute start-0 top-[calc(100%+8px)] z-[100] w-[300px] overflow-hidden rounded-2xl border border-white/12 bg-[#0e1a26]/95 backdrop-blur-xl shadow-[0_18px_50px_-15px_rgba(0,0,0,0.75)]">
          <div className="border-b border-white/12 px-3.5 py-2 text-[10.5px] font-semibold uppercase tracking-[0.16em] text-white/50">
            {t("Browse provider")}
          </div>
          <div className="max-h-[320px] overflow-y-auto py-1.5">
            {sources.map((s) => {
              const isActive = s.id === selectedId;
              return (
                <button
                  key={s.id}
                  onClick={() => {
                    onSelect(s.id);
                    setOpen(false);
                  }}
                  className={`flex w-full items-center gap-2.5 px-3.5 py-2.5 text-start text-[13.5px] transition-colors ${
                    isActive ? "bg-accent/18 text-white font-semibold" : "text-white/75 hover:bg-white/10 hover:text-white"
                  }`}
                >
                  <span
                    className={`h-2 w-2 shrink-0 rounded-full ${
                      isActive ? "bg-danger" : "bg-white/30"
                    }`}
                  />
                  <span className="truncate">{s.name}</span>
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
