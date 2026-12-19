import { useEffect, useState } from "react";
import { ArrowLeft, Settings } from "lucide-react";
import { BackChrome } from "@/chrome/back-chrome";
import { HarborMark } from "@/components/icons/harbor-mark";
import { useT } from "@/lib/i18n";
import { currentPlatformCapabilities } from "@/lib/platform-capabilities";
import { useActiveKid } from "@/lib/profiles";
import { useView } from "@/lib/view";
import { MobileTogetherButton } from "@/mobile/together-sheet";

// Streaming-app header for the mobile tab-level views: a small VAYRA mark on
// the left, Watch Together and Settings on the right. Search, Profile and the
// menu are tabs, under the thumb; the header turns solid once the page scrolls
// under it.
export function MobileHeader({ raised = false }: { raised?: boolean }) {
  const t = useT();
  const { topKind, setView, openSettings } = useView();
  const scrolled = useScrolledPast(8, topKind);

  return (
    <header
      data-vayra-topbar
      className={`fixed inset-x-0 top-0 ${raised ? "z-[130]" : "z-[55]"} transition-[background-color,backdrop-filter] duration-300 ${
        scrolled ? "vayra-topbar-scrolled" : "bg-gradient-to-b from-[var(--vayra-top-bg,var(--color-canvas))]/80 via-[var(--vayra-top-bg,var(--color-canvas))]/30 to-transparent"
      }`}
    >
      <div className="flex h-16 items-center gap-1 ps-5 pe-2">
        <button
          type="button"
          onClick={() => setView("home")}
          aria-label={t("chrome.harborHome")}
          className="me-auto flex items-center gap-1.5 text-ink"
        >
          <HarborMark className="h-[18px] w-[18px] shrink-0 text-accent" />
          <span className="font-display text-[17px] font-semibold leading-none tracking-[0.06em]">VAYRA</span>
        </button>
        {currentPlatformCapabilities().salons && <MobileTogetherButton />}
        <button
          type="button"
          onClick={() => openSettings()}
          aria-label={t("nav.settings")}
          className="flex h-12 w-12 items-center justify-center rounded-full text-ink transition-transform active:scale-90"
        >
          <Settings size={21} strokeWidth={1.9} />
        </button>
      </div>
    </header>
  );
}

/**
 * The top bar of a stacked page (a title, a person, a list) on a phone, as a
 * Material 3 top app bar: a 48dp round Back button over the artwork, and a bar
 * that turns solid once the page scrolls under it, instead of a floating
 * "Back" pill that ran over the content.
 */
export function MobileBackBar() {
  const t = useT();
  const { goBack, topKind, meta } = useView();
  const kid = useActiveKid();
  const scrolled = useScrolledPast(48, topKind);
  if (kid) {
    return (
      <header data-vayra-topbar className="fixed inset-x-0 top-0 z-[55]">
        <div className="flex h-16 items-center px-4">
          <BackChrome />
        </div>
      </header>
    );
  }
  const label = topKind === "downloads" && meta ? t("Back to {title}", { title: meta.name }) : t("common.back");
  return (
    <header
      data-vayra-topbar
      className={`pointer-events-none fixed inset-x-0 top-0 z-[55] transition-[background-color] duration-300 ${scrolled ? "vayra-topbar-scrolled" : ""}`}
    >
      <div className="flex h-16 items-center px-2">
        <button
          type="button"
          onClick={goBack}
          aria-label={label}
          className={`pointer-events-auto flex h-12 w-12 items-center justify-center rounded-full transition-[transform,background-color] active:scale-90 ${
            scrolled ? "text-ink" : "bg-[#0e1a26]/80 text-white ring-1 ring-white/15 backdrop-blur-md"
          }`}
        >
          <ArrowLeft size={22} strokeWidth={2.2} className="dir-icon" />
        </button>
      </div>
    </header>
  );
}

// True once the page's vertical scroller is past `threshold`. Scroll events
// don't bubble, so this listens in the capture phase; horizontal rails have no
// vertical overflow and are ignored. A new view starts back at the top.
function useScrolledPast(threshold: number, viewKey: string): boolean {
  const [scrolled, setScrolled] = useState(false);
  useEffect(() => {
    setScrolled(false);
    const onScroll = (e: Event) => {
      const el = e.target;
      if (!(el instanceof HTMLElement) || el.scrollHeight <= el.clientHeight) return;
      setScrolled(el.scrollTop > threshold);
    };
    document.addEventListener("scroll", onScroll, { capture: true, passive: true });
    return () => document.removeEventListener("scroll", onScroll, { capture: true });
  }, [threshold, viewKey]);
  return scrolled;
}
