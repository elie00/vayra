import { useEffect, useState, useSyncExternalStore, type ReactNode } from "react";
import "@/styles/mobile.css";
import { Home, Menu, Search, X } from "lucide-react";
import { ProfileAvatar } from "@/chrome/sidebar/profile-chip";
import { useActiveDownloadCount } from "@/lib/download/downloads-store";
import { MOVIE_GENRES } from "@/lib/feed/tags";
import { useT } from "@/lib/i18n";
import { useParental, type LockableTab } from "@/lib/parental";
import { currentPlatformCapabilities } from "@/lib/platform-capabilities";
import { useProfiles } from "@/lib/profiles";
import { useSearch } from "@/lib/search-context";
import { useSettings } from "@/lib/settings";
import { useView, type View } from "@/lib/view";
import { haptic } from "@/mobile/haptics";
import { MacNowPlayingBar, MacRemoteSheet } from "@/mobile/mac-now-playing";
import { MobileTogetherSheet } from "@/mobile/together-sheet";

// The phone's navigation: four labelled tabs under the thumb — Home, My list,
// Search and Menu. The menu holds everything else: shows, movies, anime,
// sports, live TV, then downloads, addons and settings, then the genres.

// ── Menu open/close store (shared with the Back handler) ──────────────────────
let plusOpen = false;
const subs = new Set<() => void>();
export function setPlusOpen(v: boolean): void {
  if (plusOpen === v) return;
  plusOpen = v;
  subs.forEach((f) => f());
}
export function getPlusOpen(): boolean {
  return plusOpen;
}
export function usePlusOpen(): boolean {
  return useSyncExternalStore(
    (cb) => {
      subs.add(cb);
      return () => {
        subs.delete(cb);
      };
    },
    () => plusOpen,
    () => false,
  );
}

type TabId = "home" | "profile" | "search" | "menu";

// Material 3 hides the navigation bar while content scrolls down and brings it
// back on the way up, so the screen stays free. Scroll events don't bubble, so
// this listens in the capture phase; horizontal rails are ignored, and a new
// view starts with the bar shown.
function useHideOnScroll(viewKey: string): boolean {
  const [hidden, setHidden] = useState(false);
  useEffect(() => {
    setHidden(false);
    const last = new WeakMap<Element, number>();
    const onScroll = (e: Event) => {
      const el = e.target;
      if (!(el instanceof HTMLElement) || el.scrollHeight <= el.clientHeight + 1) return;
      const top = el.scrollTop;
      const prev = last.get(el) ?? top;
      last.set(el, top);
      if (top < 64) setHidden(false);
      else if (top - prev > 6) setHidden(true);
      else if (prev - top > 6) setHidden(false);
    };
    document.addEventListener("scroll", onScroll, { capture: true, passive: true });
    return () => document.removeEventListener("scroll", onScroll, { capture: true });
  }, [viewKey]);
  return hidden;
}

export function MobileShell() {
  const t = useT();
  const { topKind, setView, player } = useView();
  const { open: searchOpen, setOpen: setSearchOpen } = useSearch();
  const { activeProfile } = useProfiles();
  const kid = activeProfile?.kid ?? null;
  const { settings } = useSettings();
  const activeDownloads = useActiveDownloadCount();
  const menuOpen = usePlusOpen();
  const capabilities = currentPlatformCapabilities();
  useEffect(() => {
    if (!kid) return;
    setPlusOpen(false);
    setSearchOpen(false);
  }, [kid, setSearchOpen]);
  // The tab bar shows everywhere except the fullscreen playback contexts.
  const hidden = !!player || topKind === "picker";
  const active: TabId | null = menuOpen
    ? "menu"
    : searchOpen
      ? "search"
      : topKind === "library" || topKind === "stats"
        ? "profile"
        : topKind === "home" || topKind === "kids"
          ? "home"
          : null;
  const scrolledAway = useHideOnScroll(`${topKind}:${searchOpen}`) && !menuOpen;

  const go = (tab: TabId) => {
    haptic();
    if (kid && (tab === "menu" || tab === "search")) return;
    if (tab === "menu") {
      // The search page sits at the menu's level: one tab at a time.
      if (!menuOpen) setSearchOpen(false);
      setPlusOpen(!menuOpen);
      return;
    }
    setPlusOpen(false);
    if (tab === "search") {
      setSearchOpen(true);
      return;
    }
    setSearchOpen(false);
    setView(tab === "home" ? (kid ? "kids" : "home") : "library");
  };

  const tabs: { id: TabId; label: string; icon: ReactNode }[] = [
    { id: "home", label: t("nav.home"), icon: <Home size={23} strokeWidth={active === "home" ? 2.4 : 1.8} fill={active === "home" ? "currentColor" : "none"} /> },
    {
      id: "profile",
      label: t("Profile"),
      icon: (
        <span className="relative inline-flex items-center justify-center">
          <span
            className={`rounded-full ${
              active === "profile" ? "ring-2 ring-accent" : "ring-1 ring-[var(--cinema-rule)]"
            }`}
          >
            <ProfileAvatar
              profile={activeProfile}
              fallbackAvatar={settings.harborAvatar}
              size="xs"
            />
          </span>
          {activeDownloads > 0 && (
            <span
              aria-hidden="true"
              className="absolute -end-0.5 -top-0.5 h-2 w-2 rounded-full bg-accent ring-2 ring-canvas animate-pulse motion-reduce:animate-none"
            />
          )}
        </span>
      ),
    },
    ...(!kid
      ? [
          { id: "search" as const, label: t("Search"), icon: <Search size={23} strokeWidth={active === "search" ? 2.6 : 1.8} /> },
          { id: "menu" as const, label: t("Menu"), icon: <Menu size={23} strokeWidth={active === "menu" ? 2.6 : 1.8} /> },
        ]
      : []),
  ];

  return (
    <>
      {menuOpen && !kid && <MenuScreen />}
      {capabilities.salons && <MobileTogetherSheet />}
      {!hidden && !menuOpen && <MacNowPlayingBar />}
      <MacRemoteSheet />
      {!hidden && (
        <nav
          data-vayra-tabbar
          aria-label={t("Primary")}
          // Above the search page and the menu while one is open (both are
          // tabs); below the bottom sheets otherwise.
          data-hidden={scrolledAway ? "" : undefined}
          className={`vayra-tabbar fixed inset-x-0 bottom-0 ${searchOpen || menuOpen ? "z-[205]" : "z-[90]"} pb-[var(--vayra-safe-bottom)] ps-[var(--vayra-safe-left,0px)] pe-[var(--vayra-safe-right,0px)]`}
        >
          <div className="flex items-stretch">
            {tabs.map((tab) => {
              const isActive = active === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => go(tab.id)}
                  aria-current={isActive ? "page" : undefined}
                  aria-expanded={tab.id === "menu" ? menuOpen : undefined}
                  className={`group flex h-16 min-w-0 flex-1 flex-col items-center justify-center gap-1 transition-colors duration-150 ${
                    isActive ? "text-ink" : "text-ink-subtle"
                  }`}
                >
                  <span
                    className={`flex h-8 w-16 items-center justify-center rounded-full transition-[background-color,color,transform] duration-200 ease-out group-active:scale-90 ${
                      isActive ? "bg-ink/[0.10] text-ink ring-1 ring-inset ring-ink/15" : "bg-transparent"
                    }`}
                  >
                    {tab.icon}
                  </span>
                  <span className={`max-w-full truncate px-1 text-[11px] leading-none ${isActive ? "font-semibold" : "font-medium"}`}>{tab.label}</span>
                </button>
              );
            })}
          </div>
        </nav>
      )}
    </>
  );
}

function MenuScreen() {
  const t = useT();
  const view = useView();
  const { locked: parentalLocked, hiddenTabs } = useParental();
  const { settings } = useSettings();
  const capabilities = currentPlatformCapabilities();
  const hideContent = settings?.hideContent;
  const isBlocked = (tab?: LockableTab, hideKey?: "anime" | "liveTv" | "sports"): boolean =>
    Boolean((parentalLocked && tab && hiddenTabs?.[tab]) || (hideKey && hideContent?.[hideKey]));
  const go = (fn: () => void) => {
    fn();
    setPlusOpen(false);
  };
  const to = (v: View) => () => view.setView(v);
  const sections: { label: string; onGo: () => void }[] = [
    ...(!isBlocked("shows") ? [{ label: "nav.shows", onGo: to("shows") }] : []),
    ...(!isBlocked("movies") ? [{ label: "nav.movies", onGo: to("movies") }] : []),
    ...(!isBlocked("anime", "anime") ? [{ label: "nav.anime", onGo: to("anime") }] : []),
    ...(!isBlocked("sports", "sports") ? [{ label: "nav.sports", onGo: to("sports") }] : []),
    // Live TV needs a playlist set up first, so it sits here rather than in the tab bar.
    ...(capabilities.iptv && !isBlocked("liveTv", "liveTv") ? [{ label: "nav.live", onGo: to("live") }] : []),
    ...(!isBlocked("discover") ? [{ label: "nav.discover", onGo: to("discover") }] : []),
  ];
  const more: { label: string; onGo: () => void }[] = [
    ...(!isBlocked("library") ? [{ label: "Collections", onGo: () => view.openCollections() }] : []),
    ...(!isBlocked("discover") ? [{ label: "nav.catalogs", onGo: to("catalogs") }] : []),
    ...(!isBlocked("library") ? [{ label: "Queue", onGo: () => view.openQueue() }] : []),
    ...(capabilities.salons && !parentalLocked ? [{ label: "nav.salons", onGo: () => view.openSalons() }] : []),
    ...(capabilities.nativeDownloads && !isBlocked("library")
      ? [{ label: "nav.downloads", onGo: () => view.openDownloads() }]
      : []),
    ...(!isBlocked("calendar") ? [{ label: "nav.calendar", onGo: to("calendar") }] : []),
    ...(capabilities.iptv && !isBlocked("liveTv", "liveTv") ? [{ label: "nav.playlists", onGo: to("vod") }] : []),
    ...(!isBlocked("addons") ? [{ label: "nav.addons", onGo: to("addons") }] : []),
    ...(!parentalLocked ? [{ label: "nav.settings", onGo: () => view.openSettings() }] : []),
  ];
  const hideMovieGenres = isBlocked("movies");
  const hideAnimationGenre = isBlocked("anime", "anime");
  const genreEntries = hideMovieGenres
    ? []
    : Object.entries(MOVIE_GENRES).filter(([name]) => !(hideAnimationGenre && name === "Animation"));
  // The fixed layer must NOT scroll itself: Android WebView leaves a stale ghost
  // copy of a scrolled position:fixed+overflow element (the "two offset grids /
  // white bands" bug). So the fixed element is a stable opaque compositing layer
  // (transform-gpu + isolate) and the scroll lives on a normal in-flow child.
  // Close and the status bar's band stay above that child, so the list never
  // scrolls Close away or slides under the clock.
  return (
    <div data-vayra-plus role="region" aria-label={t("Menu")} className="fixed inset-0 z-[200] isolate flex transform-gpu flex-col bg-canvas/92 backdrop-blur-2xl">
      <div className="shrink-0 px-6 pt-[var(--harbor-status-bar,1.75rem)]">
        <div className="-ms-3 flex h-14 items-center">
          <button
            type="button"
            onClick={() => setPlusOpen(false)}
            aria-label={t("common.close")}
            className="flex h-12 w-12 items-center justify-center rounded-full text-ink active:bg-elevated"
          >
            <X size={26} strokeWidth={1.9} />
          </button>
        </div>
      </div>
      <div className="flex min-h-0 grow basis-0 flex-col overflow-y-auto overscroll-contain px-6 pb-[calc(5rem+var(--vayra-safe-bottom))]">
        <nav className="mt-2 flex flex-col">
          {sections.map((s) => (
            <MenuLink key={s.label} big onClick={() => go(s.onGo)}>
              {t(s.label)}
            </MenuLink>
          ))}
        </nav>
        <hr className="my-4 w-2/3 border-[var(--cinema-rule)]" />
        <nav className="flex flex-col">
          {more.map((s) => (
            <MenuLink key={s.label} muted onClick={() => go(s.onGo)}>
              {t(s.label)}
            </MenuLink>
          ))}
        </nav>
        {genreEntries.length > 0 && (
          <>
            <hr className="my-4 w-2/3 border-[var(--cinema-rule)]" />
            <p className="pb-1 type-caption font-semibold uppercase tracking-[0.18em] text-ink-subtle">{t("Categories")}</p>
            <nav className="flex flex-col">
              {genreEntries.map(([name, id]) => (
                <MenuLink key={name} onClick={() => go(() => view.openFilter({ kind: "genre", mediaType: "movie", name, id }))}>
                  {t(name)}
                </MenuLink>
              ))}
            </nav>
          </>
        )}
      </div>
    </div>
  );
}

function MenuLink({ big = false, muted = false, onClick, children }: { big?: boolean; muted?: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      onClick={() => {
        haptic("tick");
        onClick();
      }}
      className={`flex min-h-12 w-full items-center py-2 text-start transition-opacity active:opacity-60 ${
        big ? "type-title-1 font-semibold text-ink" : muted ? "type-callout text-ink-muted" : "type-body text-ink"
      }`}
    >
      {children}
    </button>
  );
}
