import { ChevronDown, Lock, Pin } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { HarborMark } from "@/components/icons/harbor-mark";
import { SidebarSearchIcon } from "@/components/icons/sidebar-search-icon";
import {
  COLLECTION_NAV_ITEMS,
  PRIMARY_NAV_ITEMS,
  NAV_ITEMS,
  type NavItem as CanonicalNavItem,
} from "@/chrome/nav-items";
import { resolveThemeLogos, useChromeNav } from "@/chrome/use-chrome-nav";
import { ProfileChip } from "@/chrome/sidebar/profile-chip";
import { useSalonsIndicator } from "@/chrome/sidebar/use-salons-indicator";
import { useActiveDownloadCount } from "@/lib/download/downloads-store";
import { effectiveBinding, formatBindingForDisplay, isTypingTarget } from "@/lib/hotkeys";
import { useT } from "@/lib/i18n";
import { useSearch } from "@/lib/search-context";
import { useSettings } from "@/lib/settings";
import { ParentalPinModal } from "@/components/parental-pin-modal";
import { useParental } from "@/lib/parental";
import { useView, type View } from "@/lib/view";
import { CollapseToggle } from "@/chrome/sidebar/collapse-toggle";
import { desktopUx, hasNativeDesktopUx, isMacDesktop, isMobileTauri } from "@/lib/platform";
import { useWindowFullscreen } from "@/lib/use-window-fullscreen";
import {
  isExploreView,
  isLibraryView,
  MAC_EXPLORE_CORE_VIEWS,
  MAC_EXPLORE_EXTRA_VIEWS,
  MAC_PRIMARY_VIEWS,
  MAC_SECONDARY_VIEWS,
  sanitizeMacPins,
} from "./mac-navigation";
import { setNavDrawer, useNavDrawer } from "@/lib/nav-drawer";

export function Sidebar() {
  const { view, setView, chromeHidden } = useView();
  const { locked, unlock, hiddenTabs } = useParental();
  const { settings, update } = useSettings();
  const t = useT();
  const [pendingPinView, setPendingPinView] = useState<View | null>(null);

  // On mobile Tauri the rail becomes a slide-over drawer so it never reserves
  // horizontal space; on desktop collapsing dismisses the rail completely so
  // content gets full-viewport focus.
  const mobile = isMobileTauri();
  const fullscreen = useWindowFullscreen();
  const drawerOpen = useNavDrawer();
  const navigate = (v: View) => {
    setView(v);
    if (mobile) setNavDrawer(false);
  };

  useEffect(() => {
    if (mobile || chromeHidden) return;
    const os = desktopUx();
    const onKeyDown = (e: KeyboardEvent) => {
      if (isTypingTarget(e)) return;
      if (e.altKey || e.shiftKey || e.key.toLowerCase() !== "b") return;
      const matched = os === "mac" ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey;
      if (!matched) return;
      e.preventDefault();
      update?.({ sidebarCollapsed: !settings.sidebarCollapsed });
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [mobile, chromeHidden, settings.sidebarCollapsed, update]);

  const { mark: customMark, wordmark: customWordmark } = resolveThemeLogos(settings.theme.preset);
  const desktopHidden = !mobile && settings.sidebarCollapsed;
  const collapsed = mobile;

  return (
    <>
      {mobile && drawerOpen && !chromeHidden && (
        <button
          type="button"
          tabIndex={-1}
          aria-label={t("common.close")}
          className="fixed inset-0 z-[70] bg-black/50 backdrop-blur-[2px]"
          onClick={() => setNavDrawer(false)}
        />
      )}
      <aside
        data-desktop-sidebar={hasNativeDesktopUx() ? "" : undefined}
        data-sidebar-hidden={desktopHidden ? "" : undefined}
        data-harbor-nav-drawer={mobile ? "" : undefined}
        aria-hidden={chromeHidden || desktopHidden || (mobile && !drawerOpen)}
        inert={chromeHidden || desktopHidden || (mobile && !drawerOpen) || undefined}
        className={
          mobile
            ? `fixed inset-y-0 start-0 z-[80] flex w-[72px] flex-col border-e border-edge-soft [background:var(--vayra-canvas-bg,var(--color-canvas))] transition-transform duration-300 ease-[cubic-bezier(0.16,1,0.3,1)] ${
                drawerOpen && !chromeHidden
                  ? "translate-x-0"
                  : "pointer-events-none -translate-x-full rtl:translate-x-full"
              }`
            : `relative z-[60] flex shrink-0 flex-col overflow-hidden border-e border-edge-soft transition-[opacity,width] duration-300 ease-[cubic-bezier(0.16,1,0.3,1)] will-change-[width] ${
                desktopHidden
                  ? "pointer-events-none w-0 opacity-0"
                  : chromeHidden
                    ? "pointer-events-none w-[72px] min-[960px]:w-[244px] -translate-x-2 rtl:translate-x-2 opacity-0"
                    : "w-[72px] min-[960px]:w-[244px] translate-x-0 opacity-100"
              }`
        }
      >
        <div
          className={`flex h-full min-h-0 flex-col transition-transform duration-300 ease-[cubic-bezier(0.16,1,0.3,1)] ${
            mobile
              ? "w-[72px]"
              : `w-[72px] min-[960px]:w-[244px] ${
                  desktopHidden ? "-translate-x-full rtl:translate-x-full" : "translate-x-0"
                }`
          }`}
        >
        {!mobile && isMacDesktop() && !fullscreen && <div data-tauri-drag-region className="h-9 shrink-0" />}
        <div
          data-tauri-drag-region
          className={`flex h-16 shrink-0 items-center justify-center px-3 pt-1 text-ink ${
            collapsed ? "" : "min-[960px]:justify-start min-[960px]:ps-5 min-[960px]:pe-3.5"
          }`}
        >
          <button
            type="button"
            data-tauri-drag-region="false"
            onClick={() => navigate("home")}
            aria-label={t("chrome.harborHome")}
            className="group flex min-w-0 items-center gap-2.5 rounded-xl px-1 py-1 text-ink transition-opacity duration-150 hover:opacity-90"
          >
            {customMark ? (
              <img
                src={customMark}
                alt=""
                draggable={false}
                className="h-8 w-8 shrink-0 object-contain min-[960px]:h-8 min-[960px]:w-8"
              />
            ) : (
              <HarborMark className={hasNativeDesktopUx() ? "h-8 w-8 shrink-0 text-accent" : "h-8 w-8 shrink-0"} />
            )}
            {!collapsed &&
              (customWordmark ? (
                <img
                  src={customWordmark}
                  alt=""
                  draggable={false}
                  className="hidden h-7 w-auto object-contain min-[960px]:inline-block"
                />
              ) : (
                <span
                  className="hidden whitespace-nowrap text-[17px] font-semibold leading-none tracking-[0.18em] text-ink min-[960px]:inline"
                  style={{
                    fontFamily: "var(--font-display)",
                  }}
                >
                  VAYRA
                </span>
              ))}
          </button>
        </div>
        {!mobile && hasNativeDesktopUx() && <SidebarSearchTrigger collapsed={collapsed} />}
        <ScrollableNav
          view={view}
          setView={navigate}
          locked={locked}
          collapsed={collapsed}
          onPinNav={(v) => setPendingPinView(v)}
        />
        <div className={`relative flex flex-col gap-2 p-2.5 ${collapsed ? "" : "min-[960px]:px-3.5 min-[960px]:pb-3.5 min-[960px]:pt-2.5"}`}>
          <div
            aria-hidden
            className={`pointer-events-none absolute inset-x-3 top-0 h-px bg-gradient-to-r from-transparent via-edge-soft/60 to-transparent ${
              collapsed ? "" : "min-[960px]:inset-x-4"
            }`}
          />
          {locked ? (
            hiddenTabs.library ? (
              <div
                className={`flex w-full items-center justify-center gap-3 rounded-xl py-2 ${
                  collapsed ? "" : "min-[960px]:justify-start min-[960px]:border min-[960px]:border-edge-soft/60 min-[960px]:bg-white/[0.06] min-[960px]:px-2.5"
                }`}
              >
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-edge-soft bg-white/[0.08] text-ink-muted">
                  <Lock size={15} strokeWidth={1.9} />
                </div>
                {!collapsed && (
                  <div className="hidden min-w-0 flex-1 min-[960px]:block">
                    <div className="truncate text-[13px] font-semibold text-ink">{t("chrome.locked")}</div>
                    <div className="truncate text-[11.5px] font-normal text-ink-muted">{t("chrome.parentalOn")}</div>
                  </div>
                )}
              </div>
            ) : (
              <button
                type="button"
                data-vayra-nav="library"
                data-active={isLibraryView(view) ? "" : undefined}
                aria-current={isLibraryView(view) ? "page" : undefined}
                onClick={() => navigate("library")}
                aria-label={t("My library")}
                className={`flex w-full items-center justify-center gap-3 rounded-xl py-2 text-start transition-[background-color,border-color] duration-150 ${
                  collapsed
                    ? isLibraryView(view)
                      ? "bg-white/[0.11]"
                      : "hover:bg-white/[0.08]"
                    : `min-[960px]:justify-start min-[960px]:border min-[960px]:px-2.5 ${
                        isLibraryView(view)
                          ? "min-[960px]:border-edge min-[960px]:bg-white/[0.11]"
                          : "min-[960px]:border-edge-soft/60 min-[960px]:bg-white/[0.06] min-[960px]:hover:border-edge min-[960px]:hover:bg-white/[0.11]"
                      }`
                }`}
              >
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-edge-soft bg-white/[0.08] text-ink-muted">
                  <Lock size={15} strokeWidth={1.9} />
                </div>
                {!collapsed && (
                  <div className="hidden min-w-0 flex-1 min-[960px]:block">
                    <div className="truncate text-[13px] font-semibold text-ink">{t("chrome.locked")}</div>
                    <div className="truncate text-[11.5px] font-normal text-ink-muted">{t("chrome.parentalOn")}</div>
                  </div>
                )}
              </button>
            )
          ) : (
            <ProfileChip collapsed={collapsed} onNavigate={mobile ? () => setNavDrawer(false) : undefined} />
          )}
          {!mobile && (
            <div className="flex justify-center min-[960px]:justify-start">
              <CollapseToggle collapsed={desktopHidden} />
            </div>
          )}
        </div>
        </div>
      </aside>
      {pendingPinView && (
        <ParentalPinModal
          mode={{
            kind: "unlock",
            onUnlock: () => {
              const v = pendingPinView;
              setPendingPinView(null);
              if (v) navigate(v);
            },
            onCancel: () => setPendingPinView(null),
          }}
          verify={unlock}
        />
      )}
    </>
  );
}

function SidebarSearchTrigger({ collapsed }: { collapsed: boolean }) {
  const { setOpen } = useSearch();
  const { settings } = useSettings();
  const t = useT();
  const os = desktopUx();
  const binding = effectiveBinding("globalSearchFocus", settings.hotkeys ?? {});
  const kbd = os === "mac" ? "⌘F" : os === "windows" ? "Ctrl F" : formatBindingForDisplay(binding);

  return (
    <div className={`shrink-0 pb-1.5 pt-1 ${collapsed ? "px-3" : "px-3 min-[960px]:px-3.5"}`}>
      <button
        type="button"
        data-sidebar-search=""
        data-tauri-drag-region="false"
        onClick={() => setOpen(true)}
        aria-label={t("common.search")}
        aria-keyshortcuts={os === "mac" ? "Meta+F" : os === "windows" ? "Control+F" : undefined}
        title={`${t("common.search")} (${kbd})`}
        className={`group flex h-11 w-full items-center justify-center rounded-xl text-ink-muted transition-colors duration-150 hover:bg-white/[0.06] hover:text-ink [&_svg]:h-[20px] [&_svg]:w-[20px] ${
          collapsed ? "" : "min-[960px]:justify-start min-[960px]:gap-3.5 min-[960px]:px-3.5"
        }`}
      >
        <span className="inline-flex shrink-0 text-ink-muted transition-transform duration-150 group-hover:scale-105 group-hover:text-ink">
          <SidebarSearchIcon />
        </span>
        {!collapsed && (
          <>
            <span className="hidden min-w-0 flex-1 truncate text-start text-[14.5px] font-normal tracking-[-0.01em] text-ink-muted group-hover:text-ink min-[960px]:inline">
              {t("common.search")}
            </span>
            <kbd className="hidden shrink-0 rounded-md border border-edge-soft/75 bg-white/[0.06] px-1.5 py-0.5 font-mono text-[10px] font-medium text-ink-muted min-[960px]:inline">
              {kbd}
            </kbd>
          </>
        )}
      </button>
    </div>
  );
}

function ScrollableNav({
  view,
  setView,
  locked,
  collapsed,
  onPinNav,
}: {
  view: View;
  setView: (v: View) => void;
  locked: boolean;
  collapsed: boolean;
  onPinNav: (v: View) => void;
}) {
  const { settings, update } = useSettings();
  const { isVisible: isItemVisible } = useChromeNav();
  const activeDownloads = useActiveDownloadCount();
  const salonsIndicator = useSalonsIndicator();
  const t = useT();
  const mac = hasNativeDesktopUx();
  const pins = sanitizeMacPins(settings.macPinnedViews);
  const visiblePrimary = (mac ? MAC_PRIMARY_VIEWS.map((id) => NAV_ITEMS.find((it) => it.id === id)!) : PRIMARY_NAV_ITEMS).filter(isItemVisible);
  const coreCategories = MAC_EXPLORE_CORE_VIEWS.map((id) => NAV_ITEMS.find((it) => it.id === id)!).filter(isItemVisible);
  const extraCategories = MAC_EXPLORE_EXTRA_VIEWS.map((id) => NAV_ITEMS.find((it) => it.id === id)!).filter(isItemVisible);
  const inExplore = isExploreView(view);
  const isExtraExploreActive = extraCategories.some((item) => item.view === view);
  const [extraOpen, setExtraOpen] = useState(false);

  useEffect(() => {
    if (isExtraExploreActive) setExtraOpen(true);
  }, [isExtraExploreActive]);

  const visibleCoreCategories = inExplore
    ? coreCategories
    : coreCategories.filter((item) => pins.includes(item.view));
  const visibleExtraCategories = inExplore
    ? extraOpen
      ? extraCategories
      : []
    : extraCategories.filter((item) => pins.includes(item.view));
  const visibleCategories = [...visibleCoreCategories, ...visibleExtraCategories];
  const visibleSecondary = mac
    ? MAC_SECONDARY_VIEWS.map((id) => NAV_ITEMS.find((it) => it.id === id)!).filter(isItemVisible)
    : COLLECTION_NAV_ITEMS.filter(isItemVisible);

  const labelFor = (item: CanonicalNavItem) => mac && item.id === "discover" ? "Explore" : mac && item.id === "library" ? "My library" : item.label;
  const ref = useRef<HTMLElement>(null);
  const [overflow, setOverflow] = useState<{ top: boolean; bottom: boolean }>({
    top: false,
    bottom: false,
  });

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const syncOverflow = () => {
      const top = el.scrollTop > 4;
      const bottom = el.scrollHeight - el.scrollTop - el.clientHeight > 4;
      setOverflow((prev) => (prev.top === top && prev.bottom === bottom ? prev : { top, bottom }));
    };
    syncOverflow();
    el.addEventListener("scroll", syncOverflow, { passive: true });
    const ro = new ResizeObserver(syncOverflow);
    ro.observe(el);
    window.addEventListener("resize", syncOverflow);
    return () => {
      el.removeEventListener("scroll", syncOverflow);
      ro.disconnect();
      window.removeEventListener("resize", syncOverflow);
    };
  }, []);

  const scrollDown = () => {
    const el = ref.current;
    if (!el) return;
    el.scrollBy({ top: 112, behavior: "smooth" });
  };

  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      <nav
        ref={ref}
        aria-label={t("Navigation")}
        className={`flex flex-1 flex-col overflow-y-auto pt-2 pb-3 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden ${
          collapsed ? "px-3" : "px-3 min-[960px]:px-3.5"
        }`}
      >
        <div className="flex flex-col gap-1">
          {visiblePrimary.map((item) => {
            const isSalonsRow = item.id === "salons";
            const showsDownloadsBadge = activeDownloads > 0 && !mac && item.view === "downloads";
            const showsSalonsBadge =
              isSalonsRow && !collapsed && salonsIndicator.pendingCount > 0;
            const showsSalonsDot =
              isSalonsRow && salonsIndicator.hasDot && !showsSalonsBadge;
            return (
              <NavItem
                key={item.id}
                {...item}
                label={labelFor(item)}
                collapsed={collapsed}
                badge={
                  !collapsed && showsDownloadsBadge
                    ? activeDownloads
                    : showsSalonsBadge
                      ? salonsIndicator.pendingCount
                      : undefined
                }
                dot={showsSalonsDot}
                active={view === item.view}
                expanded={mac && item.id === "discover" ? inExplore : undefined}
                onClick={() => setView(item.view)}
              />
            );
          })}
        </div>
        {mac && (visibleCategories.length > 0 || (inExplore && extraCategories.length > 0)) && (
          <div className="mt-1.5 flex flex-col gap-1">
            {!collapsed && pins.length > 0 && !inExplore && (
              <div className="hidden items-center justify-between px-3 pb-1 pt-1 min-[960px]:flex">
                <p className="text-[10.5px] font-semibold uppercase tracking-[0.18em] text-ink-subtle/85">
                  {t("Pinned categories")}
                </p>
              </div>
            )}
            <div
              className={`flex flex-col gap-0.5 ${
                collapsed ? "" : "min-[960px]:ms-[19px] min-[960px]:border-s min-[960px]:border-edge-soft/50 min-[960px]:ps-2.5"
              }`}
            >
              {visibleCategories.map((item) => {
                const isPinned = pins.includes(item.view);
                return (
                  <div key={item.id} className="group/cat flex min-w-0 items-center gap-0.5">
                    <NavItem
                      {...item}
                      compact
                      collapsed={collapsed}
                      active={view === item.view}
                      onClick={() => setView(item.view)}
                    />
                    {!collapsed && (
                      <button
                        type="button"
                        aria-pressed={isPinned}
                        aria-label={t(isPinned ? "Unpin {name}" : "Pin {name}", { name: t(item.label) })}
                        onClick={() =>
                          update({
                            macPinnedViews: isPinned
                              ? pins.filter((id) => id !== item.view)
                              : [...pins, item.view],
                          })
                        }
                        className={`hidden h-8 w-8 shrink-0 items-center justify-center rounded-lg transition-[opacity,color,background-color] duration-150 hover:bg-white/[0.11] focus-visible:opacity-100 min-[960px]:flex ${
                          isPinned
                            ? "text-ink opacity-90"
                            : "text-ink-muted opacity-0 hover:text-ink group-hover/cat:opacity-100 group-focus-within/cat:opacity-100"
                        }`}
                      >
                        <Pin size={13} strokeWidth={1.9} fill={isPinned ? "currentColor" : "none"} />
                      </button>
                    )}
                  </div>
                );
              })}
              {inExplore && extraCategories.length > 0 && (
                <button
                  type="button"
                  data-explore-more-toggle=""
                  aria-expanded={extraOpen}
                  aria-label={t(extraOpen ? "Show less" : "Show more")}
                  title={t(extraOpen ? "Show less" : "common.more")}
                  onClick={() => setExtraOpen((prev) => !prev)}
                  className={`flex min-h-[34px] items-center justify-center rounded-lg text-[12.5px] font-medium text-ink-subtle transition-colors duration-150 hover:bg-white/[0.06] hover:text-ink ${
                    collapsed ? "" : "gap-2 min-[960px]:justify-start min-[960px]:px-2.5"
                  }`}
                >
                  <ChevronDown
                    size={14}
                    strokeWidth={2}
                    className={`shrink-0 transition-transform duration-200 ${extraOpen ? "rotate-180" : ""}`}
                    aria-hidden="true"
                  />
                  {!collapsed && (
                    <span className="hidden truncate min-[960px]:inline">
                      {t(extraOpen ? "Show less" : "common.more")}
                    </span>
                  )}
                </button>
              )}
            </div>
          </div>
        )}
        <div data-tauri-drag-region className="py-2">
          <div className="mx-2 h-px bg-gradient-to-r from-transparent via-edge-soft/60 to-transparent" />
        </div>
        <div className="flex flex-col gap-1">
          {visibleSecondary.map((item) => {
            const gated = !!item.pinGated && locked;
            const isSalonsRow = item.id === "salons";
            const showsDownloadsBadge = activeDownloads > 0 && !mac && item.view === "downloads";
            const showsSalonsBadge = isSalonsRow && !collapsed && salonsIndicator.pendingCount > 0;
            const showsSalonsDot = isSalonsRow && salonsIndicator.hasDot && !showsSalonsBadge;
            return (
              <NavItem
                key={item.id}
                {...item}
                gated={gated}
                collapsed={collapsed}
                badge={
                  !collapsed && showsDownloadsBadge
                    ? activeDownloads
                    : showsSalonsBadge
                      ? salonsIndicator.pendingCount
                      : undefined
                }
                dot={showsSalonsDot}
                active={view === item.view}
                onClick={() => (gated ? onPinNav(item.view) : setView(item.view))}
              />
            );
          })}
        </div>
        <div data-tauri-drag-region className="min-h-2 flex-1" />
      </nav>
      {overflow.top && (
        <div className="pointer-events-none absolute inset-x-0 top-0 h-6 [background:linear-gradient(to_bottom,var(--vayra-top-bg,var(--color-canvas)),transparent)]" />
      )}
      {overflow.bottom && (
        <>
          <div className="pointer-events-none absolute inset-x-0 bottom-0 h-12 bg-gradient-to-t from-canvas via-canvas/85 to-transparent" />
          <button
            type="button"
            onClick={scrollDown}
            aria-label={t("chrome.scrollForMore")}
            className="absolute bottom-1 left-1/2 flex h-4 w-7 -translate-x-1/2 items-center justify-center text-ink-subtle/55 transition-colors hover:text-ink-muted"
          >
            <ChevronDown size={11} strokeWidth={2} />
          </button>
        </>
      )}
    </div>
  );
}

export function NavItem({
  render,
  label,
  active,
  expanded,
  onClick,
  gated,
  collapsed,
  compact = false,
  badge,
  dot = false,
  view,
}: {
  render: (active: boolean) => ReactNode;
  label: string;
  active?: boolean;
  expanded?: boolean;
  onClick?: () => void;
  gated?: boolean;
  collapsed?: boolean;
  compact?: boolean;
  badge?: number;
  dot?: boolean;
  view: View;
}) {
  const t = useT();
  const translatedLabel = t(label);
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  return (
    <button
      type="button"
      onClick={onClick}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onFocus={(event) => setFocused(event.currentTarget.matches(":focus-visible"))}
      onBlur={() => setFocused(false)}
      data-vayra-nav={view}
      data-active={active ? "" : undefined}
      aria-current={active ? "page" : undefined}
      aria-expanded={expanded}
      aria-label={gated ? t("chrome.lockedRequiresPin", { label: translatedLabel }) : translatedLabel}
      title={gated ? t("chrome.lockedShort", { label: translatedLabel }) : translatedLabel}
      className={`group/nav relative flex items-center justify-center transition-colors duration-150 ${
        compact
          ? "min-h-[38px] min-w-0 flex-1 gap-2.5 rounded-lg text-[13.5px] tracking-[-0.005em] [&_svg]:h-[17px] [&_svg]:w-[17px]"
          : "h-11 gap-3.5 rounded-xl text-[14.5px] tracking-[-0.01em] [&_svg]:h-[20px] [&_svg]:w-[20px]"
      } ${
        collapsed ? "" : compact ? "min-[960px]:justify-start min-[960px]:px-2.5" : "min-[960px]:justify-start min-[960px]:px-3.5"
      } ${
        active
          ? "bg-white/[0.11] text-ink font-semibold"
          : expanded
            ? "text-ink font-medium hover:bg-white/[0.06]"
            : "text-ink-muted hover:bg-white/[0.06] hover:text-ink"
      }`}
    >
      <span
        data-nav-icon=""
        className={`relative inline-flex shrink-0 ${gated ? "opacity-70" : active || expanded ? "text-ink" : "text-ink-muted group-hover/nav:text-ink"}`}
      >
        {render(hovered || focused)}
        {dot && (
          <span
            aria-hidden="true"
            className="absolute -end-1 -top-1 h-2 w-2 rounded-full bg-accent ring-2 ring-canvas"
          />
        )}
        {gated && (
          <span className="absolute -bottom-1 -end-1 flex h-4 w-4 items-center justify-center rounded-full bg-canvas text-ink-subtle ring-1 ring-edge">
            <Lock size={9} strokeWidth={2.4} />
          </span>
        )}
      </span>
      {!collapsed && (
        <span className={`hidden min-w-0 flex-1 truncate text-start min-[960px]:inline ${active ? "font-semibold" : "font-normal"}`}>
          {translatedLabel}
        </span>
      )}
      {!collapsed && badge != null && badge > 0 && (
        <span
          className={`hidden shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold leading-none tabular-nums min-[960px]:inline-flex ${
            active ? "bg-accent/18 text-accent" : "bg-ink/10 text-ink-muted"
          }`}
        >
          {badge > 99 ? "99+" : badge}
        </span>
      )}
    </button>
  );
}
