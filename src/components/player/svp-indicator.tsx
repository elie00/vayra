import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { useSettings } from "@/lib/settings";
import { useT } from "@/lib/i18n";

const isTauri = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

function hasVapoursynth(v: unknown): boolean {
  return typeof v === "string" && v.toLowerCase().includes("vapoursynth");
}

export function SvpIndicator({
  engine,
  chromeVisible,
  suppressed = false,
}: {
  engine: "html5" | "mpv" | "exo";
  chromeVisible: boolean;
  suppressed?: boolean;
}) {
  const t = useT();
  const { settings } = useSettings();
  const enabled = settings.playerSvp && engine === "mpv" && isTauri;
  const [active, setActive] = useState(false);

  const visible = chromeVisible && !suppressed;
  useEffect(() => {
    if (!enabled) {
      setActive(false);
      return;
    }
    const onFailed = () => setActive(false);
    window.addEventListener("vayra:svp-failed", onFailed);
    if (!visible) {
      return () => {
        window.removeEventListener("vayra:svp-failed", onFailed);
      };
    }
    let cancelled = false;
    const tick = async () => {
      if (document.hidden) return;
      const vf = await invoke("mpv_get_property", { name: "vf" }).catch(() => null);
      if (!cancelled) setActive(hasVapoursynth(vf));
    };
    void tick();
    const id = window.setInterval(() => void tick(), 2000);
    return () => {
      cancelled = true;
      window.clearInterval(id);
      window.removeEventListener("vayra:svp-failed", onFailed);
    };
  }, [enabled, visible]);

  if (!enabled || !active) return null;

  return (
    <div
      className={`pointer-events-none absolute top-6 left-1/2 z-30 flex -translate-x-1/2 items-center gap-2 rounded-full border border-white/12 bg-[#0e1a26]/90 px-3 py-1.5 text-[11px] font-semibold tracking-wide text-white/90 shadow-[0_8px_24px_-12px_rgba(0,0,0,0.65)] backdrop-blur-xl transition-opacity duration-300 ${chromeVisible && !suppressed ? "opacity-100" : "opacity-0"}`}
    >
      <span className="h-1.5 w-1.5 rounded-full bg-white" />
      <span>{t("SVP active")}</span>
    </div>
  );
}
