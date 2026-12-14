import { BarChart3, Bookmark, Clock, Download, HardDrive, Heart, Layers } from "lucide-react";
import { lazy, Suspense, useCallback, useEffect, useRef, useState } from "react";
import traktLogo from "@/assets/trakt.svg";
import anilistLogo from "@/assets/anilist.png";
import simklLogo from "@/assets/simkl.png";
import malLogo from "@/assets/mal.png";
import letterboxdLogo from "@/assets/addon-logos/letterboxd.png";
import { useAnilist } from "@/lib/anilist/provider";
import { useActiveDownloadCount, useDownloads } from "@/lib/download/downloads-store";
import { useSimkl } from "@/lib/simkl/provider";
import { useMal } from "@/lib/mal/provider";
import { useLetterboxd } from "@/lib/stremboxd/provider";
import { useTrakt } from "@/lib/trakt/provider";
import { useScrollMemory, useView } from "@/lib/view";
import { useT } from "@/lib/i18n";
import { watchlistHas } from "@/lib/watchlist";
import { useOptionalMediaFavorites } from "@/lib/media-favorites";
import { ProfileHeader } from "./library/profile-header";
import { TabBtn, type Tab } from "./library/shared";
import { pushActivityHint } from "@/lib/discord/activity-hint";
import { currentPlatformCapabilities } from "@/lib/platform-capabilities";
import { tabAvailable } from "./library/tab-availability";
import { hasNativeDesktopUx, isMobileTauri } from "@/lib/platform";

const AnilistTab = lazy(() => import("./library/anilist-tab").then((m) => ({ default: m.AnilistTab })));
const DownloadsView = lazy(() => import("./downloads").then((m) => ({ default: m.DownloadsView })));
const FavoritesTab = lazy(() => import("./library/favorites-tab").then((m) => ({ default: m.FavoritesTab })));
const HistoryTab = lazy(() => import("./library/history-tab").then((m) => ({ default: m.HistoryTab })));
const LocalTab = lazy(() => import("./library/local-tab").then((m) => ({ default: m.LocalTab })));
const SimklTab = lazy(() => import("./library/simkl-tab").then((m) => ({ default: m.SimklTab })));
const MalTab = lazy(() => import("./library/mal-tab").then((m) => ({ default: m.MalTab })));
const MyListsTab = lazy(() => import("./library/my-lists-tab").then((m) => ({ default: m.MyListsTab })));
const StatsView = lazy(() => import("./stats").then((m) => ({ default: m.StatsView })));
const LetterboxdTab = lazy(() => import("./library/letterboxd-tab").then((m) => ({ default: m.LetterboxdTab })));
const TraktTab = lazy(() => import("./library/trakt-tab").then((m) => ({ default: m.TraktTab })));
const WatchlistTab = lazy(() => import("./library/watchlist-tab").then((m) => ({ default: m.WatchlistTab })));
const MobileMyList = lazy(() => import("@/mobile/my-list").then((m) => ({ default: m.MobileMyList })));

const LIBRARY_TAB_KEY = "harbor.library.tab";

function readSavedTab(capabilities: ReturnType<typeof currentPlatformCapabilities>, unified: boolean): Tab {
  try {
    const v = localStorage.getItem(LIBRARY_TAB_KEY);
    if (
      v === "watchlist" ||
      v === "favorites" ||
      (v === "downloads" && !unified && tabAvailable("downloads", capabilities)) ||
      v === "history" ||
      (v === "local" && tabAvailable("local", capabilities)) ||
      v === "stats" ||
      v === "trakt" ||
      v === "anilist" ||
      v === "simkl" ||
      v === "mal" ||
      v === "lists" ||
      v === "letterboxd"
    )
      return v;
  } catch {}
  return "watchlist";
}

/** On a phone, the My list tab (watchlist and Continue watching); elsewhere, the full library. */
export function LibraryView({ active }: { active: boolean }) {
  return isMobileTauri() ? (
    <Suspense fallback={null}>
      <MobileMyList />
    </Suspense>
  ) : (
    <DesktopLibraryView active={active} />
  );
}

function DesktopLibraryView({ active }: { active: boolean }) {
  const capabilities = currentPlatformCapabilities();
  const { view, setView } = useView();
  // On Mac and Windows, Downloads lives inside My library: its tab is shown
  // exactly when the view is "downloads", so the sidebar's Downloads sub-link
  // always agrees with the tab, and `savedTab` is the last other tab, the one
  // My library opens on. Elsewhere Downloads has its own page and the tab is
  // just local state.
  const unified = hasNativeDesktopUx();
  const [savedTab, setTab] = useState<Tab>(() => readSavedTab(capabilities, unified));
  const tab: Tab =
    unified && view === "downloads" && tabAvailable("downloads", capabilities)
      ? "downloads"
      : unified && view === "stats"
        ? "stats"
        : savedTab;
  const { isConnected: traktConnected } = useTrakt();
  const { isConnected: anilistConnected } = useAnilist();
  const { isConnected: simklConnected } = useSimkl();
  const { isConnected: malConnected } = useMal();
  const lb = useLetterboxd();
  const scrollRef = useRef<HTMLElement>(null);
  useScrollMemory("library", scrollRef, active);

  const selectTab = useCallback(
    (next: Tab) => {
      if (unified && next === "downloads") {
        if (view !== "downloads") setView("downloads");
        return;
      }
      setTab(next);
      if (unified && (view === "downloads" || view === "stats")) setView("library");
    },
    [unified, view, setView],
  );

  useEffect(() => {
    try {
      localStorage.setItem(LIBRARY_TAB_KEY, savedTab);
    } catch {}
  }, [savedTab]);

  useEffect(() => {
    if (tab === "trakt" && !traktConnected) setTab("watchlist");
  }, [tab, traktConnected]);

  useEffect(() => {
    if (tab === "anilist" && !anilistConnected) setTab("watchlist");
  }, [tab, anilistConnected]);

  useEffect(() => {
    if (tab === "simkl" && !simklConnected) setTab("watchlist");
  }, [tab, simklConnected]);

  useEffect(() => {
    if (tab === "mal" && !malConnected) setTab("watchlist");
  }, [tab, malConnected]);

  useEffect(() => {
    if (tab === "letterboxd" && !lb.isActive) setTab("watchlist");
  }, [tab, lb.isActive]);

  useEffect(() => {
    if (!active) return;
    const label =
      tab === "watchlist"
        ? "Browsing their watchlist"
        : tab === "history"
          ? "Browsing their watch history"
          : tab === "downloads"
            ? "Managing their downloads"
            : tab === "trakt"
              ? "Browsing their Trakt library"
              : tab === "simkl"
                ? "Browsing their Simkl library"
                : tab === "mal"
                  ? "Browsing their MyAnimeList library"
                  : tab === "lists"
                    ? "Browsing their lists"
                    : tab === "stats"
                      ? "Viewing their stats"
                      : tab === "letterboxd"
                        ? "Browsing their Letterboxd library"
                        : "Browsing their Stremio library";
    return pushActivityHint({ details: label, state: "Library" });
  }, [active, tab]);

  return (
    <main
      ref={scrollRef}
      className={`flex-1 overflow-y-auto px-5 pb-14 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden sm:px-8 lg:px-12 max-sm:pt-[calc(5rem+var(--harbor-status-bar,1.75rem))] ${
        hasNativeDesktopUx() ? "pt-16 lg:pt-20" : "pt-24 lg:pt-28"
      }`}
    >
      <div data-tauri-drag-region className="flex w-full flex-col gap-6">
        <Header
          tab={tab}
          onTab={selectTab}
          traktConnected={traktConnected}
          anilistConnected={anilistConnected}
          simklConnected={simklConnected}
          malConnected={malConnected}
          letterboxdActive={lb.isActive}
        />
        <Suspense fallback={<div className="h-40 animate-pulse rounded-2xl bg-surface/60" aria-hidden="true" />}>
          {tab === "watchlist" && <WatchlistTab />}
          {tab === "favorites" && <FavoritesTab />}
          {tab === "history" && <HistoryTab />}
          {tab === "downloads" && tabAvailable("downloads", capabilities) && <DownloadsView embedded />}
          {tab === "local" && tabAvailable("local", capabilities) && <LocalTab />}
          {tab === "trakt" && traktConnected && <TraktTab />}
          {tab === "anilist" && anilistConnected && <AnilistTab />}
          {tab === "simkl" && simklConnected && <SimklTab />}
          {tab === "mal" && malConnected && <MalTab />}
          {tab === "lists" && <MyListsTab />}
          {tab === "stats" && <StatsView active={active} embedded />}
          {tab === "letterboxd" && lb.isActive && <LetterboxdTab />}
        </Suspense>
      </div>
    </main>
  );
}

function Header({
  tab,
  onTab,
  traktConnected,
  anilistConnected,
  simklConnected,
  malConnected,
  letterboxdActive,
}: {
  tab: Tab;
  onTab: (t: Tab) => void;
  traktConnected: boolean;
  anilistConnected: boolean;
  simklConnected: boolean;
  malConnected: boolean;
  letterboxdActive: boolean;
}) {
  const t = useT();
  const downloads = useDownloads();
  const activeDownloads = useActiveDownloadCount();
  const favoritesStore = useOptionalMediaFavorites();
  const favCount = favoritesStore?.count ?? 0;
  const capabilities = currentPlatformCapabilities();
  const hasDownloadsTab = tabAvailable("downloads", capabilities);
  const hasExternalTabs =
    traktConnected || anilistConnected || simklConnected || malConnected || letterboxdActive;

  return (
    <header className="flex flex-col gap-5">
      <ProfileHeader hasDownloadsTab={hasDownloadsTab} />
      <div
        role="tablist"
        aria-label={t("Profile")}
        className="flex items-center gap-5 overflow-x-auto border-b border-edge-soft/70 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        <TabBtn active={tab === "watchlist"} onClick={() => onTab("watchlist")}>
          <Bookmark size={14} strokeWidth={2.1} />
          {t("Watchlist")}
        </TabBtn>
        <TabBtn active={tab === "favorites"} onClick={() => onTab("favorites")}>
          <Heart size={14} strokeWidth={2.1} />
          <span>{t("Favorites")}</span>
          {favCount > 0 && (
            <span
              className={`inline-flex items-center rounded-full px-1.5 py-0.5 text-[10.5px] font-semibold leading-none tabular-nums ${
                tab === "favorites"
                  ? "bg-accent/20 text-accent"
                  : "bg-elevated text-ink-subtle"
              }`}
            >
              {favCount}
            </span>
          )}
        </TabBtn>
        <TabBtn active={tab === "history"} onClick={() => onTab("history")}>
          <Clock size={14} strokeWidth={2.1} />
          {t("History")}
        </TabBtn>
        {hasDownloadsTab && (
          <TabBtn active={tab === "downloads"} onClick={() => onTab("downloads")}>
            <Download size={14} strokeWidth={2.1} />
            <span>{t("Downloads")}</span>
            {downloads.length > 0 && (
              <span
                className={`inline-flex items-center gap-1 rounded-full px-1.5 py-0.5 text-[10.5px] font-semibold leading-none tabular-nums ${
                  tab === "downloads"
                    ? "bg-accent/20 text-accent"
                    : activeDownloads > 0
                      ? "bg-accent/14 text-accent"
                      : "bg-elevated text-ink-subtle"
                }`}
              >
                {activeDownloads > 0 && (
                  <span
                    aria-hidden="true"
                    className="h-1.5 w-1.5 rounded-full bg-accent animate-pulse motion-reduce:animate-none"
                  />
                )}
                {downloads.length}
              </span>
            )}
          </TabBtn>
        )}
        {tabAvailable("local", capabilities) && (
          <TabBtn active={tab === "local"} onClick={() => onTab("local")}>
            <HardDrive size={14} strokeWidth={2.1} />
            {t("Local")}
          </TabBtn>
        )}
        <TabBtn active={tab === "lists"} onClick={() => onTab("lists")}>
          <Layers size={14} strokeWidth={2.1} />
          {t("My Lists")}
        </TabBtn>
        <TabBtn active={tab === "stats"} onClick={() => onTab("stats")}>
          <BarChart3 size={14} strokeWidth={2.1} />
          {t("Stats")}
        </TabBtn>
        {hasExternalTabs && (
          <>
            <span aria-hidden="true" className="h-4 w-px shrink-0 bg-edge-soft/75" />
            {traktConnected && (
              <TabBtn active={tab === "trakt"} onClick={() => onTab("trakt")}>
                <img src={traktLogo} alt="" className="h-3.5 w-3.5 object-contain" />
                Trakt
              </TabBtn>
            )}
            {anilistConnected && (
              <TabBtn active={tab === "anilist"} onClick={() => onTab("anilist")}>
                <img src={anilistLogo} alt="" className="h-3.5 w-3.5 rounded-[3px] object-contain" />
                AniList
              </TabBtn>
            )}
            {simklConnected && (
              <TabBtn active={tab === "simkl"} onClick={() => onTab("simkl")}>
                <img src={simklLogo} alt="" className="h-3.5 w-3.5 object-contain" />
                Simkl
              </TabBtn>
            )}
            {malConnected && (
              <TabBtn active={tab === "mal"} onClick={() => onTab("mal")}>
                <img src={malLogo} alt="" className="h-3.5 w-3.5 rounded-[3px] object-contain" />
                MAL
              </TabBtn>
            )}
            {letterboxdActive && (
              <TabBtn active={tab === "letterboxd"} onClick={() => onTab("letterboxd")}>
                <img src={letterboxdLogo} alt="" className="h-3.5 w-3.5 rounded-[3px] object-contain" />
                Letterboxd
              </TabBtn>
            )}
          </>
        )}
      </div>
    </header>
  );
}

void watchlistHas;
