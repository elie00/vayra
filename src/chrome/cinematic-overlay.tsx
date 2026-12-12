import { Search } from "lucide-react";
import { HarborMark } from "@/components/icons/harbor-mark";
import { RecordingPill } from "@/chrome/recording-pill";
import { TogetherButton } from "@/chrome/topbar";
import { useT } from "@/lib/i18n";
import { useSearch } from "@/lib/search-context";
import { OverflowNav, type NavEntry } from "@/chrome/nav-overflow";
import { STANDARD_NAV_ITEMS, applyNavCustomization } from "@/chrome/nav-items";
import { ChromeWindowStrip, useChromeNav } from "@/chrome/use-chrome-nav";
import { ProfileChipCompact } from "@/chrome/cinematic-overlay/profile-chip-compact";

export function CinematicOverlay() {
  const { view, setView, chromeHidden, settings, isVisible, navigate, pinModal, logoMark: customMark } =
    useChromeNav();
  const { setOpen: setSearchOpen } = useSearch();
  const t = useT();

  const navEntries: NavEntry[] = applyNavCustomization(
    STANDARD_NAV_ITEMS,
    settings.navCustomization,
  )
    .filter((item) => item.id !== "settings" && isVisible(item))
    .map((item) => {
      const active = view === item.view;
      const label = t(item.label);
      return {
        key: item.id,
        label,
        active,
        onSelect: () => navigate(item),
        node: (
          <button
            type="button"
            onClick={() => navigate(item)}
            className={`relative h-9 whitespace-nowrap rounded-full px-3 text-[12.5px] font-medium transition-colors focus-visible:ring-2 focus-visible:ring-accent/60 ${
              active ? "text-ink" : "text-ink-muted hover:text-ink"
            }`}
          >
            {active && (
              <span
                aria-hidden
                className="absolute inset-0 -z-10 rounded-full bg-accent/18 ring-1 ring-accent/40 shadow-[inset_0_1px_0_rgba(255,255,255,0.18),0_4px_12px_-2px_rgba(0,0,0,0.3)] backdrop-blur-md"
              />
            )}
            {label}
          </button>
        ),
      };
    });

  return (
    <>
      <header
        aria-hidden={chromeHidden}
        className={`fixed inset-x-0 top-0 z-[60] flex h-24 items-start px-6 pt-3 transition-opacity duration-300 ${
          chromeHidden ? "pointer-events-none opacity-0" : "opacity-100"
        }`}
      >
        <div className="pointer-events-none absolute inset-x-0 top-0 h-32 bg-gradient-to-b from-black/85 via-black/45 to-transparent" />
        <div
          data-tauri-drag-region
          className="pointer-events-auto relative flex h-14 w-full items-center gap-2 px-1"
        >
          <button
            type="button"
            onClick={() => setView("home")}
            className="flex shrink-0 items-center gap-2 text-ink"
            aria-label={t("chrome.harborHome")}
          >
            {customMark ? (
              <img
                src={customMark}
                alt=""
                draggable={false}
                className="h-7 w-7 object-contain"
              />
            ) : (
              <HarborMark className="h-7 w-7" />
            )}
            {settings.theme.preset === "crunch" && (
              <span className="font-display text-[22px] font-bold leading-none text-ink">
                VAYRA
              </span>
            )}
          </button>

          <div className="mx-1 h-6 w-px shrink-0 bg-white/15" />

          <OverflowNav
            entries={navEntries}
            gapPx={2}
            className="flex-1"
            moreClassName="relative flex h-9 items-center gap-1 whitespace-nowrap rounded-full px-3 text-[12.5px] font-medium text-ink-muted transition-colors hover:text-ink"
          />

          <div className="ms-2 flex shrink-0 items-center gap-1">
            <RecordingPill />
            {view !== "live" && (
              <TogetherButton variant="ghost" connectStyle="tab" />
            )}
            <IconBtn
              onClick={() => setSearchOpen(true)}
              label={t("common.search")}
              active={false}
            >
              <Search size={15} strokeWidth={2.2} />
            </IconBtn>
            <ProfileChipCompact
              onOpenSettings={() => setView("settings")}
              settingsActive={view === "settings"}
            />
            <ChromeWindowStrip variant="glass" showRestore />
          </div>
        </div>
      </header>
      {pinModal}
    </>
  );
}

function IconBtn({
  onClick,
  label,
  active,
  children,
}: {
  onClick: () => void;
  label: string;
  active: boolean;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      title={label}
      className={`flex h-9 w-9 items-center justify-center rounded-full transition-colors focus-visible:ring-2 focus-visible:ring-accent/60 ${
        active
          ? "bg-accent/18 text-ink ring-1 ring-accent/40"
          : "text-ink-muted hover:bg-white/12 hover:text-ink"
      }`}
    >
      {children}
    </button>
  );
}
