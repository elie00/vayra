import { useEffect, useRef, useSyncExternalStore } from "react";
import { WifiOff } from "lucide-react";
import { useDownloads } from "@/lib/download/downloads-store";
import { useT } from "@/lib/i18n";
import { useView } from "@/lib/view";
import { currentPlatformCapabilities } from "@/lib/platform-capabilities";

const CAPABILITIES = currentPlatformCapabilities();

function subscribe(cb: () => void) {
  window.addEventListener("online", cb);
  window.addEventListener("offline", cb);
  return () => {
    window.removeEventListener("online", cb);
    window.removeEventListener("offline", cb);
  };
}

export function useOnline(): boolean {
  return useSyncExternalStore(subscribe, () => navigator.onLine, () => true);
}

export function OfflineBanner() {
  const online = useOnline();
  const { view, setView } = useView();
  const items = useDownloads();
  const t = useT();
  const routed = useRef(false);
  const hasSaved = items.some((d) => d.status === "done");

  useEffect(() => {
    if (routed.current) return;
    routed.current = true;
    if (!navigator.onLine && hasSaved && CAPABILITIES.nativeDownloads) setView("downloads");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (online) return null;
  return (
    <div role="status" aria-live="assertive" className="pointer-events-none fixed inset-x-0 top-16 z-50 flex justify-center">
      <div className="pointer-events-auto flex items-center gap-2.5 rounded-full border border-edge/70 bg-elevated/95 py-2 ps-4 pe-2 shadow-[0_12px_32px_-10px_rgba(0,0,0,0.65)] backdrop-blur-2xl">
        <WifiOff size={14} strokeWidth={2.2} className="text-accent" />
        <span className="text-[12.5px] font-medium text-ink">
          {hasSaved && CAPABILITIES.nativeDownloads
            ? t("You're offline. Your downloads still play.")
            : t("You're offline")}
        </span>
        {hasSaved && CAPABILITIES.nativeDownloads && view !== "downloads" ? (
          <button
            onClick={() => setView("downloads")}
            className="rounded-full bg-accent px-3 py-1 text-[12px] font-semibold text-canvas transition-opacity hover:opacity-90 focus-visible:ring-2 focus-visible:ring-accent/60"
          >
            {t("nav.downloads")}
          </button>
        ) : (
          <span className="w-1.5" />
        )}
      </div>
    </div>
  );
}
