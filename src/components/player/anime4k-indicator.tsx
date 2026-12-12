import { Sparkles } from "lucide-react";
import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { useSettings } from "@/lib/settings";

const isTauri = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

function shadersActive(v: unknown): boolean {
  return typeof v === "string" && v.trim().length > 0;
}

export function Anime4kIndicator({ engine, chromeVisible, suppressed = false }: { engine: "html5" | "mpv" | "exo"; chromeVisible: boolean; suppressed?: boolean }) {
  const { settings } = useSettings();
  const enabled = settings.playerAnime4kIndicator && engine === "mpv" && isTauri;
  const [active, setActive] = useState(false);

  const visible = chromeVisible && !suppressed;
  useEffect(() => {
    if (!enabled) {
      setActive(false);
      return;
    }
    if (!visible) return;
    let cancelled = false;
    const tick = async () => {
      if (document.hidden) return;
      const shaders = await invoke("mpv_get_property", { name: "glsl-shaders" }).catch(() => null);
      if (!cancelled) setActive(shadersActive(shaders));
    };
    void tick();
    const id = window.setInterval(() => void tick(), 2000);
    return () => {
      cancelled = true;
      window.clearInterval(id);
    };
  }, [enabled, visible]);

  if (!active) return null;

  return (
    <div
      className={`pointer-events-none absolute left-1/2 top-[3.25rem] z-30 flex -translate-x-1/2 items-center gap-2 rounded-full border border-white/12 bg-[#0e1a26]/90 px-3 py-1.5 text-[11px] font-semibold tracking-wide text-white/90 shadow-[0_8px_24px_-12px_rgba(0,0,0,0.65)] backdrop-blur-xl transition-opacity duration-300 ${chromeVisible && !suppressed ? "opacity-100" : "opacity-0"}`}
    >
      <Sparkles size={13} className="text-white" />
      <span>Anime4K</span>
      {settings.playerAnime4kMode && <span className="text-white/55">{settings.playerAnime4kMode}</span>}
    </div>
  );
}
