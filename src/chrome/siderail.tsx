import { Search } from "lucide-react";
import { HarborMark } from "@/components/icons/harbor-mark";
import {
  COLLECTION_NAV_ITEMS,
  PRIMARY_NAV_ITEMS,
  type NavItem as Tab,
} from "@/chrome/nav-items";
import { ChromeWindowStrip, useChromeNav } from "@/chrome/use-chrome-nav";
import { ProfileBlock } from "@/chrome/siderail/profile-block";
import { CollapseToggle } from "@/chrome/sidebar/collapse-toggle";
import { RecordingPill } from "@/chrome/recording-pill";
import { TogetherButton } from "@/chrome/topbar";
import { useSearch } from "@/lib/search-context";
import { useT } from "@/lib/i18n";

const PRIMARY = PRIMARY_NAV_ITEMS;
const SECONDARY = COLLECTION_NAV_ITEMS.filter((item) => item.section === "collections");
const SETTINGS = COLLECTION_NAV_ITEMS.find((item) => item.section === "system")!;

export function SideRail() {
  const { view, setView, chromeHidden, settings, isVisible, navigate, pinModal } =
    useChromeNav();
  const { setOpen: setSearchOpen } = useSearch();
  const t = useT();
  const collapsed = settings.sidebarCollapsed;
  const visible = (tabs: readonly Tab[]) => tabs.filter(isVisible);

  return (
    <>
      <aside
        aria-hidden={chromeHidden}
        className={`relative z-[60] flex shrink-0 flex-col bg-surface/60 transition-[opacity,width] duration-300 ${
          collapsed ? "w-[68px]" : "w-[200px]"
        } ${chromeHidden ? "pointer-events-none opacity-0" : "opacity-100"}`}
      >
        <div
          data-tauri-drag-region
          className={`relative flex h-20 shrink-0 items-end pb-3.5 ${
            collapsed ? "justify-center px-3" : "px-7"
          }`}
        >
          <span
            aria-hidden
            className="pointer-events-none absolute inset-x-0 top-0 h-20"
            style={{ background: "radial-gradient(120% 78% at 24% 4%, var(--color-accent-soft), transparent 66%)" }}
          />
          <button
            type="button"
            onClick={() => setView("home")}
            className="relative flex items-center gap-2 text-accent"
            aria-label={t("chrome.harborHome")}
          >
            <HarborMark className="h-[22px] w-[22px] shrink-0 drop-shadow-[0_0_10px_var(--color-accent-soft)]" />
            {!collapsed && (
              <span
                className="text-[25px] font-medium leading-none tracking-tight"
                style={{ fontFamily: "var(--font-display)" }}
              >
                VAYRA
              </span>
            )}
          </button>
        </div>

        <div className="flex-1 overflow-y-auto py-3 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          <nav className="flex flex-col gap-0.5">
            {visible(PRIMARY).map((tab) => (
              <RailItem key={tab.view} label={t(tab.label)} active={view === tab.view} collapsed={collapsed} onClick={() => navigate(tab)} />
            ))}
          </nav>

          <GoldRule collapsed={collapsed} />

          <nav className="flex flex-col gap-0.5">
            {visible(SECONDARY).map((tab) => (
              <RailItem key={tab.view} label={t(tab.label)} active={view === tab.view} collapsed={collapsed} onClick={() => navigate(tab)} />
            ))}
          </nav>

          <GoldRule collapsed={collapsed} />

          <nav className="flex flex-col gap-0.5">
            <RailItem label={t(SETTINGS.label)} active={view === SETTINGS.view} collapsed={collapsed} onClick={() => navigate(SETTINGS)} />
          </nav>
        </div>

        <div className={`relative flex flex-col gap-2 py-4 ${collapsed ? "px-2" : "px-4"}`}>
          <span
            aria-hidden
            className="absolute inset-x-0 top-0 h-px"
            style={{ background: "linear-gradient(90deg, transparent, var(--color-accent-soft), transparent)" }}
          />
          <div className={`flex items-center gap-1 ${collapsed ? "justify-center" : "justify-between"}`}>
            <button
              type="button"
              onClick={() => setSearchOpen(true)}
              aria-label={t("common.search")}
              className="flex h-9 w-9 items-center justify-center rounded-full text-ink-muted transition-colors hover:bg-elevated/50 hover:text-ink focus-visible:ring-2 focus-visible:ring-accent/60"
            >
              <Search size={15} strokeWidth={1.8} />
            </button>
            {!collapsed && <RecordingPill />}
            {!collapsed && view !== "live" && <TogetherButton variant="ghost" popoverPlacement="above-left" />}
          </div>
          <div className={`flex ${collapsed ? "justify-center" : ""}`}>
            <CollapseToggle collapsed={collapsed} />
          </div>
          {!collapsed && <ProfileBlock onOpenSettings={() => setView("settings")} />}
          <ChromeWindowStrip variant="rail" />
        </div>
      </aside>
      {pinModal}
    </>
  );
}

function RailItem({
  label,
  active,
  collapsed,
  onClick,
}: {
  label: string;
  active: boolean;
  collapsed: boolean;
  onClick: () => void;
}) {
  const t = useT();
  const translated = t(label);
  return (
    <button
      type="button"
      onClick={onClick}
      aria-current={active ? "page" : undefined}
      aria-label={translated}
      title={collapsed ? translated : undefined}
      className={`group relative flex h-10 items-center text-[16px] tracking-tight transition-colors focus-visible:ring-2 focus-visible:ring-accent/60 ${
        collapsed ? "justify-center px-2" : "ps-7 pe-3 text-start"
      } ${active ? "text-accent" : "text-ink-muted hover:text-ink"}`}
      style={{ fontFamily: "var(--font-display)" }}
    >
      <span
        aria-hidden
        className={`absolute inset-y-1 rounded-lg transition-opacity duration-200 ${
          collapsed ? "inset-x-2" : "start-2.5 end-2"
        } ${active ? "opacity-100" : "opacity-0 group-hover:opacity-100"}`}
        style={{ background: active ? "var(--color-accent-soft)" : "var(--color-elevated)" }}
      />
      {active && (
        <span
          aria-hidden
          className="absolute start-0 top-1/2 h-5 w-[3px] -translate-y-1/2 rounded-e-full"
          style={{ background: "var(--color-accent)", boxShadow: "0 0 12px 0 var(--color-accent)" }}
        />
      )}
      <span className="relative">{collapsed ? translated.slice(0, 1) : translated}</span>
    </button>
  );
}

function GoldRule({ collapsed }: { collapsed: boolean }) {
  return (
    <div
      aria-hidden
      className={`my-4 h-px ${collapsed ? "mx-3" : "mx-7"}`}
      style={{ background: "linear-gradient(90deg, transparent, var(--color-accent-soft), transparent)" }}
    />
  );
}
