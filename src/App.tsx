import { Fragment, Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ViewLoading } from "@/components/view-loading";
import { FloatingBack } from "@/chrome/floating-back";
import { WindowControls } from "@/chrome/window-controls";
import { WindowResizeEdges } from "@/chrome/window-resize-edges";
import { Sidebar } from "@/chrome/sidebar";
import { Topbar } from "@/chrome/topbar";
import { useFirstRunLocaleDetect } from "@/lib/region/locale-cascade";
import { startMaintenance, subscribeMemoryPressure } from "@/lib/maintenance";
import { MiddleClickScroll } from "@/lib/use-middle-click-scroll";
import { useWindowFullscreen } from "@/lib/use-window-fullscreen";
import { startWindowFullscreenSync, toggleWindowFullscreen } from "@/lib/fullscreen-state";
import { setNativeMemoryActive } from "@/lib/native-memory";
import { syncEngineCacheOptions } from "@/lib/torrent/engine-config-sync";
import { forgetUnusedTorrents } from "@/lib/torrent/local-engine";
import { downloadSnapshot } from "@/lib/download/downloads-store";
import { torrentsKeptByDownloads } from "@/lib/download/kept-torrents";
import { useOverlayPinned } from "@/lib/overlay-pin";
import { hasNativeDesktopUx, isMacDesktop, isMobileDevice, isMobileTauri, isWeb } from "@/lib/platform";
import { currentPlatformCapabilities } from "@/lib/platform-capabilities";
import { activeLayout } from "@/lib/theme";
import { useThemePreview } from "@/lib/theme-preview";
import { DevErrorTrigger } from "@/components/dev-error-trigger";
import { HarborErrorBoundary, SectionErrorBoundary } from "@/components/error-boundary";
import { isProfileCurfewLocked } from "@/lib/curfew";
import { CustomHoverCssMount } from "@/components/custom-hover-css-mount";
import { CustomCodeMount } from "@/components/custom-code-mount";
import { OfflineBanner } from "@/chrome/offline-banner";
import { AppFeedbackHost } from "@/components/app-feedback-host";
import { AccessibilityNavigation } from "@/components/accessibility-navigation";
import { CiraInviteBridge } from "@/components/cira-invite-bridge";
import { VaraInviteBridge } from "@/components/vara-invite-bridge";
import { CiraProvider } from "@/lib/cira/provider";
import { VaraProvider } from "@/lib/vara/provider";
import { AnilistAvatarSync } from "@/components/anilist/anilist-avatar-sync";
import { MalAvatarSync } from "@/components/mal/mal-avatar-sync";
import { AuthProvider, useAuth } from "@/lib/auth";
import { VayraAccountProvider } from "@/lib/vayra-account";
import { PrivateBetaLaunchProvider } from "@/lib/private-beta-launch-provider";
import { ProfilesProvider, useProfiles } from "@/lib/profiles";
import { ProfileIdentitySync } from "@/lib/profile-identity-sync";
import { SettingsProfileBridge } from "@/lib/settings-profile-bridge";
import { TrackerProfileBridge } from "@/lib/tracker-profile-bridge";
import { WatchlistSync } from "@/lib/watchlist-sync";
import { ContextMenuProvider } from "@/lib/context-menu";
import { TopRankModalProvider } from "@/lib/top-rank-modal";
import { OnboardingProvider } from "@/lib/onboarding";
import { RankingsProvider } from "@/lib/rankings";
import { SettingsProvider } from "@/lib/settings";
import { SearchProvider, useSearch } from "@/lib/search-context";
import { SearchHotkey } from "@/components/search/search-hotkey";
import { RoomHotkeys } from "@/components/room-hotkeys";
import { TogetherProvider, useTogether } from "@/lib/together/provider";
import { DvrProvider } from "@/lib/dvr/provider";
import { FavoritesProvider } from "@/lib/iptv/favorites";
import { MediaFavoritesProvider } from "@/lib/media-favorites";
import { LocalWatchlistProvider } from "@/lib/local-watchlist";
import { useSettings } from "@/lib/settings";
import { effectiveBinding, eventToBinding } from "@/lib/hotkeys";
import { ViewProvider, useView, type Frame, type MetaFilter, type View } from "@/lib/view";
import type { MetaType } from "@/lib/cinemeta";
import { useDiscordPresence } from "@/lib/discord/use-discord-presence";
import { Home } from "@/views/home";
import { ParentalProvider, useParental, type LockableTab } from "@/lib/parental";
import { TraktProvider, useTrakt } from "@/lib/trakt/provider";
import { AnilistProvider } from "@/lib/anilist/provider";
import { MalProvider } from "@/lib/mal/provider";
import { SimklProvider, useSimkl } from "@/lib/simkl/provider";
import { LetterboxdProvider } from "@/lib/stremboxd/provider";
import { useKeyboardNavigation } from "@/lib/keyboard-navigation";
import { SFX } from "@/lib/sfx";

// Alternative chrome shells: lazy-loaded so the default sidebar boot never parses unused layouts.
const MinUIDock = lazy(() => import("@/chrome/minui-dock").then((m) => ({ default: m.MinUIDock })));
const DraculaSidebar = lazy(() => import("@/chrome/dracula-sidebar").then((m) => ({ default: m.DraculaSidebar })));
const NordSidebar = lazy(() => import("@/chrome/nord-sidebar").then((m) => ({ default: m.NordSidebar })));
const ForestSidebar = lazy(() => import("@/chrome/forest-sidebar").then((m) => ({ default: m.ForestSidebar })));
const RoyalTopbar = lazy(() => import("@/chrome/royal-topbar").then((m) => ({ default: m.RoyalTopbar })));
const SideRail = lazy(() => import("@/chrome/siderail").then((m) => ({ default: m.SideRail })));
const StremioRail = lazy(() => import("@/chrome/stremio-rail").then((m) => ({ default: m.StremioRail })));
const TopDock = lazy(() => import("@/chrome/topdock").then((m) => ({ default: m.TopDock })));
const CinematicOverlay = lazy(() => import("@/chrome/cinematic-overlay").then((m) => ({ default: m.CinematicOverlay })));

// Secondary / platform-conditional global overlays loaded off the critical boot path.
const MobileShell = lazy(() => import("@/mobile/shell").then((m) => ({ default: m.MobileShell })));
const MobileIntegration = lazy(() => import("@/components/mobile-integration").then((m) => ({ default: m.MobileIntegration })));
const MacLinkBridge = lazy(() => import("@/components/mac-link-bridge").then((m) => ({ default: m.MacLinkBridge })));
const MobileNotice = lazy(() => import("@/components/mobile-notice").then((m) => ({ default: m.MobileNotice })));
const ContextMenu = lazy(() => import("@/components/context-menu").then((m) => ({ default: m.ContextMenu })));
const HoverPreview = lazy(() => import("@/components/hover-preview").then((m) => ({ default: m.HoverPreview })));
const EmbedViewportRoot = lazy(() => import("@/components/embed-viewport").then((m) => ({ default: m.EmbedViewportRoot })));
const InstallerViewportRoot = lazy(() => import("@/components/installer-viewport").then((m) => ({ default: m.InstallerViewportRoot })));
const UpdateRoot = lazy(() => import("@/components/update/update-root").then((m) => ({ default: m.UpdateRoot })));
const TogetherChatToast = lazy(() => import("@/components/together-chat-toast").then((m) => ({ default: m.TogetherChatToast })));
const TogetherCursors = lazy(() => import("@/components/together-cursors").then((m) => ({ default: m.TogetherCursors })));
const TogetherHostLeavingPrompt = lazy(() => import("@/components/together-host-leaving-prompt").then((m) => ({ default: m.TogetherHostLeavingPrompt })));
const TogetherInviteToast = lazy(() => import("@/components/together-invite-toast").then((m) => ({ default: m.TogetherInviteToast })));
const TogetherSummonToast = lazy(() => import("@/components/together-summon-toast").then((m) => ({ default: m.TogetherSummonToast })));
const TogetherParticipantLeftToast = lazy(() => import("@/components/together-participant-left-toast").then((m) => ({ default: m.TogetherParticipantLeftToast })));
const SearchOverlay = lazy(() => import("@/components/search/search-overlay").then((m) => ({ default: m.SearchOverlay })));
const CommandPalette = lazy(() => import("@/components/command-palette").then((m) => ({ default: m.CommandPalette })));
const WatchLocalModal = lazy(() => import("@/components/player/watch-local-modal").then((m) => ({ default: m.WatchLocalModal })));
const LocalEpisodesModal = lazy(() => import("@/components/player/local-episodes-modal").then((m) => ({ default: m.LocalEpisodesModal })));
const TopRankModal = lazy(() => import("@/components/top-rank-modal").then((m) => ({ default: m.TopRankModal })));
const TogetherLeaveForLiveModal = lazy(() => import("@/components/together-leave-for-live-modal").then((m) => ({ default: m.TogetherLeaveForLiveModal })));
const PrivateBetaLaunchModal = lazy(() => import("@/components/private-beta-launch-modal").then((m) => ({ default: m.PrivateBetaLaunchModal })));
const ThemeBackdrop = lazy(() => import("@/components/theme-backdrop").then((m) => ({ default: m.ThemeBackdrop })));
const MemoryHud = lazy(() => import("@/components/memory-hud").then((m) => ({ default: m.MemoryHud })));
const WatchActivityConsent = lazy(() => import("@/components/watch-activity-consent").then((m) => ({ default: m.WatchActivityConsent })));
const AnilistSyncToast = lazy(() => import("@/components/anilist/anilist-sync-toast").then((m) => ({ default: m.AnilistSyncToast })));
const MalSyncToast = lazy(() => import("@/components/mal/mal-sync-toast").then((m) => ({ default: m.MalSyncToast })));
const CacheExpiryToast = lazy(() => import("@/components/cache-expiry-toast").then((m) => ({ default: m.CacheExpiryToast })));
const ErrorView = lazy(() => import("@/components/error-view").then((m) => ({ default: m.ErrorView })));
const CurfewGuard = lazy(() => import("@/components/curfew-guard").then((m) => ({ default: m.CurfewGuard })));
const WebhookLoopMount = lazy(() => import("@/components/webhook-loop-mount").then((m) => ({ default: m.WebhookLoopMount })));

const importAnime = () => import("@/views/anime");
const importCalendar = () => import("@/views/calendar");
const importWrapped = () => import("@/views/wrapped");
const importStats = () => import("@/views/stats");
const importSports = () => import("@/views/sports");
const importDetail = () => import("@/views/detail");
const importAddons = () => import("@/views/addons");
const importDiscover = () => import("@/views/discover");
const importCatalogs = () => import("@/views/catalogs");
// The award page reads the bundled award tables as soon as it renders.
const importAward = () =>
  Promise.all([import("@/views/award"), import("@/lib/awards-history").then((m) => m.loadAwardsData())]).then(
    ([view]) => view,
  );
const importAnimeAward = () => import("@/views/anime-award");
const importFilter = () => import("@/views/filter");
const importGrid = () => import("@/views/grid");
const importPerson = () => import("@/views/person");
const importCollection = () => import("@/views/collection");
const importEpisodeDetail = () => import("@/views/episode-detail");
const importPlayPicker = () => import("@/views/play-picker");
const importPlayer = () => import("@/views/player");
const importMovies = () => import("@/views/movies");
const importKids = () => import("@/views/kids");
const importQueue = () => import("@/views/queue");
const importService = () => import("@/views/service");
const importSettings = () => import("@/views/settings");
const importShows = () => import("@/views/shows");
const importLibrary = () => import("@/views/library");
const importSalons = () => import("@/views/salons");
const importLive = () => import("@/views/live");
const importVod = () => import("@/views/playlist-vod");
const importDownloads = () => import("@/views/downloads");
const importMatchDetail = () => import("@/views/live/match-detail-view");
const importOnboarding = () => import("@/components/onboarding");

const MobileSearch = lazy(() => import("@/mobile/search").then((m) => ({ default: m.MobileSearch })));
const AnimeView = lazy(() => importAnime().then((m) => ({ default: m.AnimeView })));
const CalendarView = lazy(() => importCalendar().then((m) => ({ default: m.CalendarView })));
const WrappedView = lazy(() => importWrapped().then((m) => ({ default: m.WrappedView })));
const StatsView = lazy(() => importStats().then((m) => ({ default: m.StatsView })));
const SportsHome = lazy(() => importSports().then((m) => ({ default: m.SportsHome })));
const DetailView = lazy(() => importDetail().then((m) => ({ default: m.DetailView })));
const AddonsView = lazy(() => importAddons().then((m) => ({ default: m.AddonsView })));
const Discover = lazy(() => importDiscover().then((m) => ({ default: m.Discover })));
const Catalogs = lazy(() => importCatalogs().then((m) => ({ default: m.Catalogs })));
const AwardView = lazy(() => importAward().then((m) => ({ default: m.AwardView })));
const AnimeAwardView = lazy(() => importAnimeAward().then((m) => ({ default: m.AnimeAwardView })));
const FilterView = lazy(() => importFilter().then((m) => ({ default: m.FilterView })));
const GridView = lazy(() => importGrid().then((m) => ({ default: m.GridView })));
const PersonView = lazy(() => importPerson().then((m) => ({ default: m.PersonView })));
const CollectionView = lazy(() => importCollection().then((m) => ({ default: m.CollectionView })));
const EpisodeDetailView = lazy(() => importEpisodeDetail().then((m) => ({ default: m.EpisodeDetailView })));
const CollectionsView = lazy(() => import("@/views/collections").then((m) => ({ default: m.CollectionsView })));
const PlayPicker = lazy(() => importPlayPicker().then((m) => ({ default: m.PlayPicker })));
const PlayerView = lazy(() => importPlayer().then((m) => ({ default: m.PlayerView })));
const Movies = lazy(() => importMovies().then((m) => ({ default: m.Movies })));
const Kids = lazy(() => importKids().then((m) => ({ default: m.Kids })));
const KidsDetailView = lazy(() =>
  import("@/views/kids-detail").then((m) => ({ default: m.KidsDetailView })),
);
const QueueView = lazy(() => importQueue().then((m) => ({ default: m.QueueView })));
const ServiceView = lazy(() => importService().then((m) => ({ default: m.ServiceView })));
const Settings = lazy(() => importSettings().then((m) => ({ default: m.Settings })));
const Shows = lazy(() => importShows().then((m) => ({ default: m.Shows })));
const LibraryView = lazy(() => importLibrary().then((m) => ({ default: m.LibraryView })));
const SalonsView = lazy(() => importSalons().then((m) => ({ default: m.SalonsView })));
const LiveView = lazy(() => importLive().then((m) => ({ default: m.LiveView })));
const MatchDetailView = lazy(() => importMatchDetail().then((m) => ({ default: m.MatchDetailView })));
const PlaylistVodView = lazy(() => importVod().then((m) => ({ default: m.PlaylistVodView })));
const DownloadsView = lazy(() => importDownloads().then((m) => ({ default: m.DownloadsView })));
const OnboardingModal = lazy(() => importOnboarding().then((m) => ({ default: m.OnboardingModal })));

function usePlaybackPathPreloader() {
  useEffect(() => {
    if (typeof window === "undefined") return;
    let cancelled = false;
    const win = window as Window & {
      requestIdleCallback?: (cb: () => void, opts?: { timeout?: number }) => number;
    };
    const loaders = [
      importDetail,
      importPlayPicker,
      importPlayer,
      () => import("@/lib/streams/pipeline").then((m) => m.warmStreamCore()),
    ];
    let timer: number;
    const schedule = (delay: number) => {
      timer = window.setTimeout(() => {
        if (cancelled) return;
        const loadNext = () => {
          const load = loaders.shift();
          if (cancelled || !load) return;
          void load().catch(() => undefined).finally(() => {
            if (!cancelled && loaders.length) schedule(60);
          });
        };
        if (win.requestIdleCallback) win.requestIdleCallback(loadNext, { timeout: 2500 });
        else loadNext();
      }, delay);
    };
    schedule(typeof win.requestIdleCallback === "function" ? 0 : 1200);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, []);
}

const KEEP_ALIVE_MS = 1500;
const IDLE_EVICT_MS = 60 * 1000;
const PRESSURE_EVICT_MS = 1500;
const UI_SCALE_MIN = 0.8;
const UI_SCALE_MAX = 1.6;
const UI_SCALE_STEP = 0.05;
const UI_SCALE_ACTIVITY_EVENT = "vayra:ui-scale-activity";

function clampUiScale(scale: number): number {
  return Math.max(UI_SCALE_MIN, Math.min(UI_SCALE_MAX, Math.round(scale * 100) / 100));
}

function useKeepAlive(active: boolean, requested: boolean, pin = false): boolean {
  const [mounted, setMounted] = useState(active && requested);
  if (requested && (active || pin) && !mounted) setMounted(true);
  useEffect(() => {
    if (!requested) {
      setMounted(false);
      return;
    }
    if (active || pin) {
      setMounted(true);
      return;
    }
    const t = setTimeout(() => setMounted(false), KEEP_ALIVE_MS);
    return () => clearTimeout(t);
  }, [active, requested, pin]);
  return mounted;
}

function useIdleEvict(active: boolean, pin = false): boolean {
  const [alive, setAlive] = useState(active);
  const [pressure, setPressure] = useState(false);
  if ((active || pin) && !alive) setAlive(true);
  useEffect(() => subscribeMemoryPressure(setPressure), []);
  useEffect(() => {
    if (active || pin) {
      setAlive(true);
      return;
    }
    if (!alive) return;
    const t = setTimeout(() => setAlive(false), pressure ? PRESSURE_EVICT_MS : IDLE_EVICT_MS);
    return () => clearTimeout(t);
  }, [active, alive, pressure, pin]);
  return alive;
}

export function App() {
  if (isWeb() && isMobileDevice()) {
    return (
      <Suspense fallback={null}>
        <MobileNotice />
      </Suspense>
    );
  }
  return (
    <SettingsProvider>
      <ProfilesProvider>
      <ParentalProvider>
      <TraktProvider>
      <AnilistProvider>
      <MalProvider>
      <SimklProvider>
      <LetterboxdProvider>
      <RankingsProvider>
        <VayraAccountProvider>
        <AuthProvider>
          <OnboardingProvider>
            <TogetherProvider>
            <VaraProvider>
            <CiraProvider>
            <PrivateBetaLaunchProvider>
              <ViewProvider>
                <SearchProvider>
                <DvrProvider>
                <FavoritesProvider>
                <MediaFavoritesProvider>
                <LocalWatchlistProvider>
                <ContextMenuProvider>
                  <TopRankModalProvider>
                    <HarborErrorBoundary>
                      <ProfileIdentitySync />
                      <SettingsProfileBridge />
                      <TrackerProfileBridge />
                      <AnilistAvatarSync />
                      <MalAvatarSync />
                      <MiddleClickScroll />
                      <Suspense fallback={null}>
                        <ThemeBackdrop />
                      </Suspense>
                      <AccessibilityNavigation />
                      <WatchlistSync />
                      <SyncOutboxFlusher />
                      <Suspense fallback={null}>
                        {isMobileTauri() && <MobileIntegration />}
                        {isMobileTauri() && <MobileShell />}
                      </Suspense>
                      <Shell />
                      <Suspense fallback={null}>
                        <OnboardingModal />
                        {currentPlatformCapabilities().salons && <TogetherInviteToast />}
                      </Suspense>
                      {currentPlatformCapabilities().salons && <CiraInviteBridge />}
                      <Suspense fallback={null}>
                        <PrivateBetaLaunchModal />
                      </Suspense>
                      {currentPlatformCapabilities().salons && <VaraInviteBridge />}
                      <Suspense fallback={null}>
                        {isMobileTauri() && <MacLinkBridge />}
                      </Suspense>
                      <Suspense fallback={null}>
                        <WatchActivityConsent />
                      </Suspense>
                      {currentPlatformCapabilities().salons && (
                        <Suspense fallback={null}>
                          <TogetherFloater />
                          <TogetherHostLeavingPrompt />
                          <TogetherSummonToast />
                          <TogetherParticipantLeftToast />
                        </Suspense>
                      )}
                      <Suspense fallback={null}>
                        <AnilistSyncToast />
                        <MalSyncToast />
                        <CacheExpiryToast />
                      </Suspense>
                      <AppFeedbackHost />
                      {currentPlatformCapabilities().salons && (
                        <>
                          <Suspense fallback={null}>
                            <TogetherLeaveForLiveModal />
                          </Suspense>
                          <TogetherLocationPublisher />
                        </>
                      )}
                      <DiscordPresence />
                      <Suspense fallback={null}>
                        <ContextMenu />
                        <WatchLocalModal />
                        <LocalEpisodesModal />
                        <HoverPreview />
                      </Suspense>
                      <CustomHoverCssMount />
                      <Suspense fallback={null}>
                        <TopRankModal />
                        <CurfewGuard />
                      </Suspense>
                      <Suspense fallback={null}>
                        {isMobileTauri() ? <MobileSearch /> : <SearchOverlay />}
                      </Suspense>
                      <SearchHotkey />
                      <Suspense fallback={null}>
                        <CommandPalette />
                      </Suspense>
                      <RoomHotkeys />
                      <Suspense fallback={null}>
                        <EmbedViewportRoot />
                        <InstallerViewportRoot />
                        <UpdateRoot />
                      </Suspense>
                    </HarborErrorBoundary>
                    <Suspense fallback={null}>
                      <ErrorView />
                    </Suspense>
                    <DevErrorTrigger />
                  </TopRankModalProvider>
                </ContextMenuProvider>
                </LocalWatchlistProvider>
                </MediaFavoritesProvider>
                </FavoritesProvider>
                </DvrProvider>
                </SearchProvider>
              </ViewProvider>
            </PrivateBetaLaunchProvider>
            </CiraProvider>
            </VaraProvider>
            </TogetherProvider>
          </OnboardingProvider>
        </AuthProvider>
        </VayraAccountProvider>
      </RankingsProvider>
      </LetterboxdProvider>
      </SimklProvider>
      </MalProvider>
      </AnilistProvider>
      </TraktProvider>
      </ParentalProvider>
      </ProfilesProvider>
    </SettingsProvider>
  );
}

function SyncOutboxFlusher() {
  const { authKey } = useAuth();
  const profileId = useProfiles().activeProfile?.id ?? "default";
  useEffect(() => {
    if (!authKey) return;
    const run = () => {
      void import("@/lib/continuity/outbox")
        .then(({ flushStremioOutbox }) => flushStremioOutbox(authKey, profileId))
        .catch(() => undefined);
    };
    run();
    window.addEventListener("online", run);
    return () => window.removeEventListener("online", run);
  }, [authKey, profileId]);
  return null;
}

function TogetherFloater() {
  const { chromeHidden } = useView();
  if (chromeHidden) return null;
  return (
    <>
      <TogetherChatToast />
      <TogetherCursors />
    </>
  );
}

function TogetherLocationPublisher() {
  const { topKind, meta, personId, picker, player, service, addonDetailId } = useView();
  const { snapshot, sendPresence } = useTogether();
  const inSession = snapshot.state === "joined";
  const participantsCount = snapshot.participants.length;
  useEffect(() => {
    if (!inSession) return;
    const location = computeLocation();
    sendPresence(location ?? undefined);
    const id = window.setInterval(() => {
      if (!document.hidden) sendPresence(location ?? undefined);
    }, 6000);
    const onVisibility = () => {
      if (!document.hidden) sendPresence(location ?? undefined);
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.clearInterval(id);
      document.removeEventListener("visibilitychange", onVisibility);
    };
    function computeLocation(): import("@/lib/together/protocol").ParticipantLocation | null {
      const metaToLoc = (m: import("@/lib/cinemeta").Meta) => ({
        id: m.id,
        type: (m.type === "series" ? "series" : "movie") as "movie" | "series",
        name: m.name,
        poster: m.poster,
        background: m.background,
        releaseInfo: m.releaseInfo,
        logo: m.logo,
      });
      if (player) {
        return {
          kind: "player" as const,
          meta: metaToLoc(player.meta),
          episode: player.episode
            ? { season: player.episode.season, episode: player.episode.episode, name: player.episode.name }
            : undefined,
        };
      }
      if (picker) {
        return {
          kind: "picker" as const,
          meta: metaToLoc(picker.meta),
          episode: picker.episode
            ? { season: picker.episode.season, episode: picker.episode.episode, name: picker.episode.name }
            : undefined,
        };
      }
      if (topKind === "meta" && meta) return { kind: "meta" as const, meta: metaToLoc(meta) };
      if (topKind === "person" && personId != null) return { kind: "person" as const, personId };
      if (topKind === "service" && service) return { kind: "service" as const, service };
      if (topKind === "addon-detail" && addonDetailId)
        return { kind: "addon-detail" as const, addonId: addonDetailId };
      if (topKind === "home") return { kind: "home" };
      if (topKind === "discover") return { kind: "discover" };
      if (topKind === "anime") return { kind: "anime" };
      if (topKind === "queue") return { kind: "queue" };
      if (topKind === "addons") return { kind: "addons" };
      if (topKind === "library") return { kind: "home" };
      if (topKind === "settings") return { kind: "settings" };
      return null;
    }
  }, [
    inSession,
    sendPresence,
    topKind,
    meta,
    picker,
    player,
    meta?.id,
    personId,
    picker?.meta.id,
    picker?.episode?.season,
    picker?.episode?.episode,
    player?.meta.id,
    player?.episode?.season,
    player?.episode?.episode,
    service,
    addonDetailId,
    participantsCount,
  ]);
  return null;
}

function DiscordPresence() {
  useDiscordPresence();
  return null;
}

function useCalendarStartupPrewarm(paused: boolean) {
  const { authKey, user } = useAuth();
  const { isConnected: traktConnected } = useTrakt();
  const { isConnected: simklConnected } = useSimkl();
  const { settings } = useSettings();
  const latestRef = useRef({ authKey, user, traktConnected, simklConnected, settings });
  latestRef.current = { authKey, user, traktConnected, simklConnected, settings };
  const chunkWarmedRef = useRef(false);
  const dataWarmedSigRef = useRef<string | null>(null);

  useEffect(() => {
    if (paused || chunkWarmedRef.current) return;
    const timer = window.setTimeout(() => {
      chunkWarmedRef.current = true;
      void importCalendar().catch(() => undefined);
    }, 1600);
    return () => window.clearTimeout(timer);
  }, [paused]);

  useEffect(() => {
    const src = settings.calendarSource;
    const ready =
      src === "library"
        ? Boolean(authKey)
        : src === "trakt"
          ? traktConnected
          : src === "simkl"
            ? simklConnected
            : src === "all" || src === "custom"
              ? Boolean(settings.tmdbKey)
              : true;
    if (paused || !ready) return;

    const sig = `${src}:${authKey ? 1 : 0}:${traktConnected ? 1 : 0}:${simklConnected ? 1 : 0}:${settings.tmdbKey ? 1 : 0}`;
    if (dataWarmedSigRef.current === sig) return;

    const timer = window.setTimeout(() => {
      dataWarmedSigRef.current = sig;
      const cur = latestRef.current;
      const now = new Date();
      const year = now.getFullYear();
      const month = now.getMonth();
      void Promise.all([
        import("@/lib/calendar-cache"),
        import("@/views/calendar/use-calendar-data"),
      ])
        .then(async ([cacheMod, dataMod]) => {
          const args = {
            source: cur.settings.calendarSource,
            authKey: cur.authKey,
            userId: cur.user?._id,
            traktConnected: cur.traktConnected,
            simklConnected: cur.simklConnected,
            settings: cur.settings,
            year,
            month,
          };
          const key = dataMod.cacheKeyForCalendarArgs(args);
          if (cacheMod.readCalendarCache(key)?.fresh) return;
          const rows = await dataMod.fetchCalendarSourceMonth(args);
          if (rows) cacheMod.writeCalendarCache(key, rows);
        })
        .catch(() => undefined);
    }, 2000);
    return () => window.clearTimeout(timer);
  }, [paused, authKey, traktConnected, simklConnected, settings.calendarSource, settings.tmdbKey]);
}

function useAnimeStartupPrewarm(paused: boolean) {
  const { settings } = useSettings();
  const chunkWarmedRef = useRef(false);
  const dataWarmedRef = useRef(false);

  useEffect(() => {
    if (paused || settings.hideContent.anime || chunkWarmedRef.current) return;
    const timer = window.setTimeout(() => {
      chunkWarmedRef.current = true;
      void importAnime().catch(() => undefined);
    }, 2400);
    return () => window.clearTimeout(timer);
  }, [paused, settings.hideContent.anime]);

  useEffect(() => {
    if (paused || settings.hideContent.anime || dataWarmedRef.current) return;
    const timer = window.setTimeout(() => {
      dataWarmedRef.current = true;
      void Promise.all([
        import("@/lib/use-anilist-top"),
        import("@/lib/anilist/anime-shelves"),
      ])
        .then(async ([anilistMod, shelvesMod]) => {
          const jobs: Array<Promise<unknown>> = [
            shelvesMod.fetchAllAnimeShelves().catch(() => undefined),
          ];
          if (!anilistMod.peekAnilistBrowse("trending")?.fresh) {
            jobs.push(anilistMod.prefetchAnilistBrowse("trending").catch(() => undefined));
          }
          if (!anilistMod.peekAnilistBrowse("top")?.fresh) {
            jobs.push(anilistMod.prefetchAnilistBrowse("top").catch(() => undefined));
          }
          await Promise.all(jobs);
        })
        .catch(() => undefined);
    }, 3200);
    return () => window.clearTimeout(timer);
  }, [paused, settings.hideContent.anime]);
}

function filterReactKey(f: MetaFilter): string {
  if (f.kind === "year" || f.kind === "runtime") return `filter-${f.kind}-${f.mediaType}-${f.value}`;
  if (f.kind === "country" || f.kind === "language") return `filter-${f.kind}-${f.mediaType}-${f.iso}`;
  return `filter-${f.kind}-${f.mediaType}-${f.id}`;
}

function parseDeepLinkEpisode(videoId?: string): { season: number; episode: number } | undefined {
  if (!videoId) return undefined;
  const parts = videoId.split(":");
  if (parts.length < 3) return undefined;
  const season = Number(parts[parts.length - 2]);
  const episode = Number(parts[parts.length - 1]);
  if (!Number.isFinite(season) || !Number.isFinite(episode)) return undefined;
  return { season, episode };
}

function Shell() {
  const fullscreen = useWindowFullscreen();
  const macFullscreen = fullscreen && isMacDesktop();
  const { topKind, service, meta, metaLiveContext, metaEpisodeHint, episodeDetail, personId, collectionId, filter, grid, awardType, animeAwardSource, picker, player, setView, canGoBack, goBack, canGoForward, goForward, openMeta, openPlayer, openPicker, stackKinds, chromeHidden } = useView();
  const { settings, update } = useSettings();
  const { setOpen: setSearchOpen, setQuery: setSearchQuery } = useSearch();
  const uiScaleRef = useRef(settings.uiScale);
  const { activeProfile } = useProfiles();
  const { locked: parentalLocked, hiddenTabs: parentalHiddenTabs } = useParental();
  const kid = activeProfile?.kid ?? null;
  const accessGuardRef = useRef({ activeProfile, kid, parentalLocked, parentalHiddenTabs });
  accessGuardRef.current = { activeProfile, kid, parentalLocked, parentalHiddenTabs };
  const preview = useThemePreview();
  const baseLayout = useMemo(
    () => (hasNativeDesktopUx() ? "sidebar" : preview ? preview.layout : activeLayout(settings.theme)),
    [preview, settings.theme],
  );
  const layout = kid ? "sidebar" : baseLayout;
  const themeHasTopbar =
    layout === "sidebar" ||
    layout === "dracula" ||
    layout === "nord" ||
    layout === "forest" ||
    layout === "stremio";
  usePlaybackPathPreloader();
  useFirstRunLocaleDetect();

  const handleTvBack = useCallback(() => {
    if (stackKinds.length > 1 || topKind !== "home") {
      goBack();
      return true;
    }
    return false;
  }, [goBack, stackKinds.length, topKind]);

  const handleTvBackToNav = useCallback(() => {
    window.scrollTo({ top: 0, left: 0, behavior: "smooth" });
    const nav = document.querySelector<HTMLElement>(
      '[data-vayra-nav] a[href], [data-vayra-nav] button, [data-vayra-nav] [data-focusable="true"]',
    );
    nav?.focus({ preventScroll: true });
  }, []);

  useKeyboardNavigation({
    enabled: !player && !picker,
    wrap: false,
    onBack: handleTvBack,
    onBackToNav: handleTvBackToNav,
  });
  useEffect(() => {
    if (settings.soundTheme) {
      SFX.setTheme(settings.soundTheme);
    }
  }, [settings.soundTheme]);
  useEffect(() => startMaintenance(), []);
  useEffect(() => startWindowFullscreenSync(), []);
  // Once per launch: torrents left by earlier playback would download for ever.
  useEffect(() => {
    void forgetUnusedTorrents(torrentsKeptByDownloads(downloadSnapshot()));
  }, []);
  // The engine reads its cache settings from its own config file at startup, so
  // settings that arrived any other way — a restored backup, a second machine —
  // would otherwise show in the panel without the engine ever seeing them.
  useEffect(() => {
    void syncEngineCacheOptions({
      dir: settings.streamCacheDir || null,
      retentionHours: settings.streamCacheRetentionHours,
      maxGb: settings.streamCacheMaxGb,
      uploadLimitKbps: settings.streamUploadLimitKbps,
    });
    // Startup reconciliation only: the panel pushes its own changes as they happen.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const initAudio = () => SFX.init();
    window.addEventListener("pointerdown", initAudio, { once: true });
    window.addEventListener("keydown", initAudio, { once: true });

    const onMouseOver = (e: MouseEvent) => {
      const target = e.target as HTMLElement;
      const isInteractive = target.closest('a[href], button, [data-focusable="true"], [role="button"]');
      if (isInteractive && !isInteractive.contains(e.relatedTarget as Node)) {
        SFX.hover();
      }
    };

    const onClick = (e: MouseEvent) => {
      const target = e.target as HTMLElement;
      const btn = target.closest('button, a[href], [data-focusable="true"]');
      if (btn) {
        const ariaLabel = (btn.getAttribute('aria-label') || '').toLowerCase();
        const isBack = ariaLabel.includes('back') || btn.closest('[data-vayra-nav]');
        
        const isMovieCard = btn.querySelector('img') || btn.hasAttribute('data-media-card') || btn.classList.contains('media-card') || btn.closest('[data-tv-hero-zone]');

        if (isBack) SFX.close();
        else if (isMovieCard) SFX.open();
        else SFX.click();
      }
    };

    window.addEventListener("mouseover", onMouseOver);
    window.addEventListener("click", onClick, { capture: true });

    return () => {
      window.removeEventListener("pointerdown", initAudio);
      window.removeEventListener("keydown", initAudio);
      window.removeEventListener("mouseover", onMouseOver);
      window.removeEventListener("click", onClick, { capture: true });
    };
  }, []);
  
  useEffect(() => {
    const onMouseDown = (e: MouseEvent) => {
      if (e.button === 3) {
        const localBack = new Event("vayra:local-back", { cancelable: true });
        if (!window.dispatchEvent(localBack)) {
          e.preventDefault();
          return;
        }
        if (canGoBack) {
          e.preventDefault();
          goBack();
        }
      } else if (e.button === 4 && canGoForward) {
        e.preventDefault();
        goForward();
      }
    };
    window.addEventListener("mousedown", onMouseDown, true);
    return () => window.removeEventListener("mousedown", onMouseDown, true);
  }, [canGoBack, goBack, canGoForward, goForward]);

  useEffect(() => {
    uiScaleRef.current = settings.uiScale;
  }, [settings.uiScale]);

  useEffect(() => {
    const setUiScale = (next: number) => {
      const uiScale = clampUiScale(next);
      if (uiScale !== uiScaleRef.current) {
        uiScaleRef.current = uiScale;
        update({ uiScale });
      }
    };
    const stepUiScale = (direction: 1 | -1) => {
      setUiScale(uiScaleRef.current + direction * UI_SCALE_STEP);
    };
    const usesZoomModifier = (e: KeyboardEvent | WheelEvent) => e.ctrlKey || e.metaKey;
    const isDefaultUiScaleUp = (e: KeyboardEvent) =>
      usesZoomModifier(e) && (e.key === "+" || e.key === "=");
    const isDefaultUiScaleDown = (e: KeyboardEvent) =>
      usesZoomModifier(e) && (e.key === "-" || e.key === "_");
    const isDefaultUiScaleReset = (e: KeyboardEvent) =>
      usesZoomModifier(e) && e.key === "0";
    const onKey = (e: KeyboardEvent) => {
      const binding = eventToBinding(e);
      const overrides = settings.hotkeys ?? {};
      const uiScaleUpCustom = "globalUiScaleUp" in overrides;
      const uiScaleDownCustom = "globalUiScaleDown" in overrides;
      const uiScaleResetCustom = "globalUiScaleReset" in overrides;
      const matchesUp =
        effectiveBinding("globalUiScaleUp", overrides) === binding || (!uiScaleUpCustom && isDefaultUiScaleUp(e));
      const matchesDown =
        effectiveBinding("globalUiScaleDown", overrides) === binding || (!uiScaleDownCustom && isDefaultUiScaleDown(e));
      const matchesReset =
        effectiveBinding("globalUiScaleReset", overrides) === binding || (!uiScaleResetCustom && isDefaultUiScaleReset(e));
      if (!matchesUp && !matchesDown && !matchesReset) return;
      if (player && matchesReset) return;
      e.preventDefault();
      e.stopPropagation();
      if (e.repeat) return;
      window.dispatchEvent(new Event(UI_SCALE_ACTIVITY_EVENT));
      if (matchesReset) {
        setUiScale(1);
      } else if (matchesUp) {
        stepUiScale(1);
      } else if (matchesDown) {
        stepUiScale(-1);
      }
    };
    const onWheel = (e: WheelEvent) => {
      if (!usesZoomModifier(e)) return;
      e.preventDefault();
      e.stopPropagation();
      window.dispatchEvent(new Event(UI_SCALE_ACTIVITY_EVENT));
      stepUiScale(e.deltaY < 0 ? 1 : -1);
    };
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("wheel", onWheel, { capture: true, passive: false });
    return () => {
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("wheel", onWheel, true);
    };
  }, [player, settings.hotkeys, update]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const macFullscreenShortcut =
        isMacDesktop() &&
        e.ctrlKey &&
        e.metaKey &&
        !e.altKey &&
        !e.shiftKey &&
        e.key.toLowerCase() === "f";
      if (e.key === "F11" || macFullscreenShortcut) {
        e.preventDefault();
        void toggleWindowFullscreen();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  useEffect(() => {
    if (typeof window === "undefined" || !("__TAURI_INTERNALS__" in window)) return;
    let unlisten: (() => void) | undefined;
    let cancelled = false;
    void import("@tauri-apps/api/event").then(({ listen }) =>
      listen("vayra://app-closing", async () => {
        await import("@/views/player/hooks/use-stremio-sync")
          .then(({ flushCloudSync }) => flushCloudSync())
          .catch(() => undefined);
        const { invoke } = await import("@tauri-apps/api/core");
        await invoke("vayra_flush_done").catch(() => undefined);
      }).then((u) => {
        if (cancelled) u();
        else unlisten = u;
      }),
    );
    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, []);

  useEffect(() => {
    const VIEW_TO_PARENTAL_TAB: Partial<Record<View, LockableTab>> = {
      discover: "discover",
      catalogs: "discover",
      movies: "movies",
      shows: "shows",
      anime: "anime",
      sports: "sports",
      live: "liveTv",
      vod: "liveTv",
      calendar: "calendar",
      library: "library",
      downloads: "library",
      stats: "library",
      addons: "addons",
    };
    const w = window as unknown as {
      vayra?: Record<string, unknown>;
      harbor?: Record<string, unknown>;
    };
    const api = {
      ...(w.vayra ?? w.harbor ?? {}),
      navigate: (v: string) => {
        const g = accessGuardRef.current;
        if (g.kid || isProfileCurfewLocked(g.activeProfile)) return;
        const target = v as View;
        if (g.parentalLocked) {
          if (target === "settings") return;
          const tab = VIEW_TO_PARENTAL_TAB[target];
          if (tab && g.parentalHiddenTabs[tab]) return;
        }
        setView(target);
      },
      back: () => goBack(),
      search: () => {
        const g = accessGuardRef.current;
        if (g.kid || isProfileCurfewLocked(g.activeProfile)) return;
        setSearchOpen(true);
      },
    };
    w.vayra = api;
    // window.harbor is a permanent backward-compat alias of window.vayra
    // (same object reference) so existing user themes keep working.
    w.harbor = w.vayra;
  }, [setView, goBack, setSearchOpen]);

  useEffect(() => {
    void import("@/lib/addon-store").then(({ seedDefaultAddonsIfFirstRun }) =>
      seedDefaultAddonsIfFirstRun(),
    );
  }, []);

  const playbackBusy = !!picker || !!player;
  useCalendarStartupPrewarm(playbackBusy);
  useAnimeStartupPrewarm(playbackBusy);

  useEffect(() => {
    let dispose: (() => void) | null = null;
    void import("@/lib/deep-link").then(({ startDeepLinkBridge, onDeepLinkInstall, onDeepLinkOpen, onOpenLocalFile, onOpenMagnet }) => {
      void startDeepLinkBridge().then((stopBridge) => {
        const isMediaBlocked = (mediaType: string): boolean => {
          const g = accessGuardRef.current;
          if (g.kid || isProfileCurfewLocked(g.activeProfile)) return true;
          if (!g.parentalLocked) return false;
          if (mediaType === "movie" && g.parentalHiddenTabs.movies) return true;
          if ((mediaType === "series" || mediaType === "tv") && g.parentalHiddenTabs.shows) return true;
          if (mediaType === "anime" && g.parentalHiddenTabs.anime) return true;
          return false;
        };
        const stopListener = onDeepLinkInstall(() => {
          const g = accessGuardRef.current;
          if (g.kid || isProfileCurfewLocked(g.activeProfile)) return;
          if (g.parentalLocked && g.parentalHiddenTabs.addons) return;
          if (window.__harborInstallerOpen) return;
          setView("addons");
        });
        const stopOpen = onDeepLinkOpen(({ type, id, videoId }) => {
          if (isMediaBlocked(type)) return;
          const hint = parseDeepLinkEpisode(videoId);
          openMeta({ id, type: type as MetaType, name: "" }, hint ? { episodeHint: hint } : undefined);
        });
        const stopFile = onOpenLocalFile((path) => {
          const g = accessGuardRef.current;
          if (g.kid || isProfileCurfewLocked(g.activeProfile)) return;
          if (g.parentalLocked && g.parentalHiddenTabs.library) return;
          const name = (path.replace(/\\/g, "/").split("/").pop() || "Video").replace(/\.[^.]+$/, "");
          openPlayer({ meta: { id: `local:${path}`, type: "movie", name }, url: path, title: name, notWebReady: true });
        });
        const stopMagnet = onOpenMagnet((magnet) => {
          const g = accessGuardRef.current;
          if (g.kid || isProfileCurfewLocked(g.activeProfile) || g.parentalLocked) return;
          setSearchQuery(magnet);
          setSearchOpen(true);
        });
        dispose = () => {
          stopBridge();
          stopListener();
          stopOpen();
          stopFile();
          stopMagnet();
        };
      });
    });
    return () => {
      dispose?.();
    };
  }, [setView, openMeta, openPlayer, setSearchOpen, setSearchQuery]);

  // VAYRA Connect: a paired phone asks this Mac to play a title.
  useEffect(() => {
    if (!settings.connectEnabled) return;
    let cancelled = false;
    let stop: (() => void) | null = null;
    void import("@/lib/connect/host")
      .then(({ onConnectCommand }) =>
        onConnectCommand((command) => {
          // Where a paired phone left off joins this Mac's Continue Watching.
          if (command.type === "history") {
            void import("@/lib/connect/history").then(({ importConnectHistory }) => {
              if (!cancelled) importConnectHistory(command.history);
            });
            return;
          }
          if (command.type !== "load") return;
          const g = accessGuardRef.current;
          if (g.kid || isProfileCurfewLocked(g.activeProfile)) return;
          const { meta, episode, startSec } = command;
          if (g.parentalLocked) {
            if (meta.type === "movie" && g.parentalHiddenTabs.movies) return;
            if (meta.type === "series" && g.parentalHiddenTabs.shows) return;
          }
          const launch = () =>
            openPicker({ id: meta.id, type: meta.type, name: meta.name, poster: meta.poster }, episode, {
              autoPlay: true,
              resume: true,
            });
          if (typeof startSec === "number" && Number.isFinite(startSec) && startSec > 5) {
            void import("@/lib/resume")
              .then(({ saveResumeMs }) => {
                if (!cancelled) {
                  saveResumeMs(meta.id, Math.floor(startSec * 1000), episode?.season, episode?.episode);
                }
              })
              .catch(() => {})
              .finally(() => {
                if (!cancelled) launch();
              });
          } else {
            launch();
          }
        }),
      )
      .then((unlisten) => {
        if (cancelled) unlisten();
        else stop = unlisten;
      })
      .catch(() => {});
    return () => {
      cancelled = true;
      stop?.();
    };
  }, [settings.connectEnabled, openPicker]);

  // VAYRA Connect: paired phones can import this Mac's addons.
  useEffect(() => {
    if (!settings.connectEnabled || isMobileTauri() || isWeb()) return;
    let cancelled = false;
    let off: (() => void) | null = null;
    void import("@/lib/connect/host")
      .then(({ publishInstalledAddons }) => {
        if (cancelled) return;
        const publish = () => void publishInstalledAddons().catch(() => { /* Connect stopped: nobody to tell. */ });
        publish();
        window.addEventListener("vayra:addons-changed", publish);
        off = () => window.removeEventListener("vayra:addons-changed", publish);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
      off?.();
    };
  }, [settings.connectEnabled]);

  useEffect(() => {
    if (topKind === "anime" && settings.hideContent.anime) setView("home");
  }, [topKind, settings.hideContent.anime, setView]);

  useEffect(() => {
    if (!kid || player) return;
    const allowed =
      topKind === "kids" ||
      topKind === "meta" ||
      topKind === "picker" ||
      topKind === "grid" ||
      topKind === "collection";
    if (!allowed) setView("kids");
  }, [kid, player, topKind, setView]);

  useEffect(() => {
    if (!activeProfile) return;
    if (!activeProfile.kid && topKind === "kids") setView("home");
  }, [activeProfile, setView, topKind]);

  const playerActive = !!player;
  useEffect(() => setNativeMemoryActive(playerActive), [playerActive]);
  const pickerTop = topKind === "picker";
  const personTop = topKind === "person";
  const collectionTop = topKind === "collection";
  const episodeDetailTop = topKind === "episode-detail";
  const collectionsIndexTop = topKind === "collections";
  const collectionsIndexAlive = useKeepAlive(
    collectionsIndexTop,
    true,
    stackKinds.includes("collections"),
  );
  const detailTop = topKind === "meta";
  const detailBehindPicker =
    pickerTop &&
    !isMobileTauri() &&
    stackKinds.length >= 2 &&
    stackKinds[stackKinds.length - 2] === "meta";
  const filterTop = topKind === "filter";
  const gridTop = topKind === "grid";
  const awardTop = topKind === "award";
  const animeAwardTop = topKind === "anime-award";
  const settingsTop = topKind === "settings";
  const animeTop = topKind === "anime";
  const discoverTop = topKind === "discover";
  const catalogsTop = topKind === "catalogs";
  const addonsTop = topKind === "addons" || topKind === "addon-detail";
  const calendarTop = topKind === "calendar";
  const wrappedTop = topKind === "wrapped";
  const unifiedLibraryDownloads = hasNativeDesktopUx();
  const statsTop = !unifiedLibraryDownloads && topKind === "stats";
  const sportsTop = topKind === "sports";
  const queueTop = topKind === "queue";
  const serviceTop = topKind === "service";
  const homeTop = topKind === "home";
  const moviesTop = topKind === "movies";
  const kidsTop = topKind === "kids";
  const showsTop = topKind === "shows";
  const libraryTop =
    topKind === "library" ||
    (unifiedLibraryDownloads && (topKind === "downloads" || topKind === "stats"));
  const salonsTop = topKind === "salons";
  const liveTop = topKind === "live";
  const vodTop = topKind === "vod";
  const downloadsTop = !unifiedLibraryDownloads && topKind === "downloads";
  const matchDetailTop = topKind === "match-detail";

  const [immersive, setImmersive] = useState(false);
  useEffect(() => {
    const onImm = (e: Event) => setImmersive((e as CustomEvent<boolean>).detail === true);
    window.addEventListener("vayra:immersive", onImm);
    return () => window.removeEventListener("vayra:immersive", onImm);
  }, []);
  useEffect(() => {
    if (!liveTop && immersive) setImmersive(false);
  }, [liveTop, immersive]);

  useEffect(() => {
    const root = document.documentElement;
    if (playerActive || pickerTop || immersive || settingsTop || chromeHidden) root.dataset.chromeHidden = "true";
    else delete root.dataset.chromeHidden;
  }, [playerActive, pickerTop, immersive, settingsTop, chromeHidden]);

  useEffect(() => {
    document.querySelectorAll("[data-vayra-nav]").forEach((el) => {
      const target = el.getAttribute("data-vayra-nav");
      const active =
        target === topKind ||
        (unifiedLibraryDownloads &&
          target === "library" &&
          (topKind === "downloads" || topKind === "stats"));
      el.toggleAttribute("data-active", active);
    });
  }, [topKind, unifiedLibraryDownloads]);

  const layer = (top: boolean) => (top ? "contents" : "hidden");

  const overlayPinned = useOverlayPinned();
  const settingsAlive = useIdleEvict(settingsTop, overlayPinned);
  const animeAlive = useIdleEvict(animeTop);
  const discoverAlive = useIdleEvict(discoverTop);
  const catalogsAlive = useIdleEvict(catalogsTop);
  const addonsAlive = useIdleEvict(addonsTop);
  const calendarAlive = useIdleEvict(calendarTop);
  const wrappedAlive = useIdleEvict(wrappedTop);
  const statsAlive = useIdleEvict(statsTop);
  const sportsAlive = useIdleEvict(sportsTop);
  const queueAlive = useKeepAlive(queueTop, queueTop);
  const serviceAlive = useKeepAlive(serviceTop, serviceTop && !!service);
  const detailAlive = useKeepAlive(detailTop, !!meta, stackKinds.includes("meta"));
  const personAlive = useKeepAlive(personTop, personId !== null);
  const collectionAlive = useKeepAlive(
    collectionTop,
    collectionId !== null,
    stackKinds.includes("collection"),
  );
  const episodeDetailAlive = useKeepAlive(
    episodeDetailTop,
    !!episodeDetail,
    stackKinds.includes("episode-detail"),
  );
  const { matchDetailGame } = useView();
  const matchDetailAlive = useKeepAlive(matchDetailTop, !!matchDetailGame);
  const filterAlive = useKeepAlive(filterTop, !!filter);
  const gridAlive = useKeepAlive(gridTop, !!grid, stackKinds.includes("grid"));
  const awardAlive = useKeepAlive(awardTop, awardTop);
  const animeAwardAlive = useKeepAlive(animeAwardTop, animeAwardTop && !!animeAwardSource);
  const pickerAlive = useKeepAlive(pickerTop, !!picker);
  const moviesAlive = useIdleEvict(moviesTop);
  const kidsAlive = useIdleEvict(kidsTop);
  const showsAlive = useIdleEvict(showsTop);
  const libraryAlive = useIdleEvict(libraryTop);
  const salonsAlive = useIdleEvict(salonsTop);
  const liveAlive = useIdleEvict(liveTop);
  const vodAlive = useIdleEvict(vodTop);
  const downloadsAlive = useIdleEvict(downloadsTop);

  // This registry is the mount contract for every primary View. Keeping it as
  // an exhaustive Record makes a removed mount a type error instead of dead,
  // silently unreachable UI.
  const primaryViewMounts = {
    home: (
      <div className={layer(homeTop)}>
        <Home active={homeTop} />
      </div>
    ),
    settings: settingsAlive ? (
      <div className={layer(settingsTop)}>
        <Suspense fallback={<ViewLoading />}>
          <Settings active={settingsTop} />
        </Suspense>
      </div>
    ) : null,
    anime: animeAlive ? (
      <div className={layer(animeTop)}>
        <Suspense fallback={<ViewLoading />}>
          <AnimeView active={animeTop} />
        </Suspense>
      </div>
    ) : null,
    discover: discoverAlive ? (
      <div className={layer(discoverTop)}>
        <Suspense fallback={<ViewLoading />}>
          <Discover active={discoverTop} />
        </Suspense>
      </div>
    ) : null,
    catalogs: catalogsAlive ? (
      <div className={layer(catalogsTop)}>
        <Suspense fallback={<ViewLoading />}>
          <Catalogs active={catalogsTop} />
        </Suspense>
      </div>
    ) : null,
    addons: addonsAlive ? (
      <div className={layer(addonsTop)}>
        <Suspense fallback={<ViewLoading />}>
          <AddonsView />
        </Suspense>
      </div>
    ) : null,
    calendar: calendarAlive ? (
      <div className={layer(calendarTop)}>
        <Suspense fallback={<ViewLoading />}>
          <CalendarView />
        </Suspense>
      </div>
    ) : null,
    wrapped: wrappedAlive ? (
      <div className={layer(wrappedTop)}>
        <Suspense fallback={<ViewLoading />}>
          <WrappedView active={wrappedTop} />
        </Suspense>
      </div>
    ) : null,
    stats: statsAlive ? (
      <div className={layer(statsTop)}>
        <Suspense fallback={<ViewLoading />}>
          <StatsView active={statsTop} />
        </Suspense>
      </div>
    ) : null,
    sports: sportsAlive ? (
      <div className={layer(sportsTop)}>
        <Suspense fallback={<ViewLoading />}>
          <SportsHome active={sportsTop} />
        </Suspense>
      </div>
    ) : null,
    movies: moviesAlive ? (
      <div className={layer(moviesTop)}>
        <Suspense fallback={<ViewLoading />}>
          <Movies active={moviesTop} />
        </Suspense>
      </div>
    ) : null,
    kids: kidsAlive ? (
      <div className={layer(kidsTop)}>
        <Suspense fallback={<ViewLoading />}>
          <Kids active={kidsTop} />
        </Suspense>
      </div>
    ) : null,
    shows: showsAlive ? (
      <div className={layer(showsTop)}>
        <Suspense fallback={<ViewLoading />}>
          <Shows active={showsTop} />
        </Suspense>
      </div>
    ) : null,
    library: libraryAlive ? (
      <div className={layer(libraryTop)}>
        <Suspense fallback={<ViewLoading />}>
          <LibraryView active={libraryTop} />
        </Suspense>
      </div>
    ) : null,
    salons: salonsAlive && currentPlatformCapabilities().salons ? (
      <div className={layer(salonsTop)}>
        <Suspense fallback={<ViewLoading />}>
          <SalonsView active={salonsTop} />
        </Suspense>
      </div>
    ) : null,
    live: liveAlive && currentPlatformCapabilities().iptv ? (
      <div className={layer(liveTop)}>
        <Suspense fallback={<ViewLoading />}>
          <LiveView active={liveTop} />
        </Suspense>
      </div>
    ) : null,
    vod: vodAlive && currentPlatformCapabilities().iptv ? (
      <div className={layer(vodTop)}>
        <Suspense fallback={<ViewLoading />}>
          <PlaylistVodView active={vodTop} />
        </Suspense>
      </div>
    ) : null,
    downloads: downloadsAlive ? (
      <div className={layer(downloadsTop)}>
        <Suspense fallback={<ViewLoading />}>
          <DownloadsView />
        </Suspense>
      </div>
    ) : null,
  } satisfies Record<View, ReactNode>;

  return (
    <div
      data-kids={kidsTop || kid ? "on" : undefined}
      data-mac-fullscreen-chrome={macFullscreen && !playerActive ? "" : undefined}
      className="relative flex h-full"
    >
      {!settingsTop && !playerActive && (!liveTop || hasNativeDesktopUx()) && !pickerTop && layout === "sidebar" && <Sidebar />}
      <Suspense fallback={null}>
        {!settingsTop && !playerActive && !liveTop && !pickerTop && layout === "dracula" && <DraculaSidebar />}
        {!settingsTop && !playerActive && !liveTop && !pickerTop && layout === "nord" && <NordSidebar />}
        {!settingsTop && !playerActive && !liveTop && !pickerTop && layout === "forest" && <ForestSidebar />}
        {!settingsTop && !playerActive && !liveTop && !pickerTop && layout === "stremio" && <StremioRail />}
        {!settingsTop && !playerActive && !pickerTop && layout === "topdock" && <TopDock />}
        {!settingsTop && !playerActive && !pickerTop && layout === "cinematic" && <CinematicOverlay />}
        {!settingsTop && !playerActive && !pickerTop && layout === "royal" && <RoyalTopbar />}
        {!settingsTop && !playerActive && !pickerTop && layout === "rail" && <SideRail />}
        {!playerActive && !pickerTop && layout === "minui" && <MinUIDock />}
      </Suspense>
      {!playerActive && !pickerTop && layout === "topdock" && <FloatingBack offsetTop={92} />}
      {!playerActive && !pickerTop && layout === "cinematic" && <FloatingBack offsetTop={92} />}
      {!playerActive && !pickerTop && layout === "royal" && <FloatingBack offsetTop={92} />}
      {!playerActive && !pickerTop && layout === "rail" && <FloatingBack offsetLeft={settings.sidebarCollapsed ? 88 : 220} offsetTop={28} />}
      {!playerActive && !pickerTop && layout === "custom" && <FloatingBack offsetLeft={20} offsetTop={20} />}
      {!playerActive && !pickerTop && layout === "custom" && (
        <div className="fixed end-3 top-3 z-[120]">
          <WindowControls />
        </div>
      )}
      {!playerActive && !macFullscreen && <WindowResizeEdges />}
      <div className={`relative flex min-h-0 min-w-0 flex-1 flex-col ${playerActive ? "invisible" : ""}`}>
        {Object.entries(primaryViewMounts).map(([view, mount]) => (
          <Fragment key={view}>
            {mount ? <SectionErrorBoundary label={view}>{mount}</SectionErrorBoundary> : null}
          </Fragment>
        ))}
        {queueAlive && (
          <div className={layer(queueTop)}>
            <SectionErrorBoundary label="Queue">
              <Suspense fallback={<ViewLoading />}>
                <QueueView />
              </Suspense>
            </SectionErrorBoundary>
          </div>
        )}
        {serviceAlive && service && (
          <div className={layer(serviceTop)}>
            <SectionErrorBoundary label="Service" resetKey={service}>
              <Suspense fallback={<ViewLoading />}>
                <ServiceView key={service} service={service} />
              </Suspense>
            </SectionErrorBoundary>
          </div>
        )}
        {detailAlive && meta && (
          <div
            className={layer(detailTop || detailBehindPicker)}
            aria-hidden={detailBehindPicker ? "true" : undefined}
            inert={detailBehindPicker || undefined}
          >
            <SectionErrorBoundary label={meta.name} resetKey={meta.id}>
              <Suspense fallback={<ViewLoading />}>
                {kid ? (
                  <KidsDetailView key={`kid-meta-${meta.id}`} meta={meta} episodeHint={metaEpisodeHint ?? undefined} />
                ) : (
                  <DetailView key={`meta-${meta.id}`} meta={meta} liveContext={metaLiveContext} episodeHint={metaEpisodeHint ?? undefined} />
                )}
              </Suspense>
            </SectionErrorBoundary>
          </div>
        )}
        {personAlive && personId !== null && (
          <div className={layer(personTop)}>
            <SectionErrorBoundary resetKey={String(personId)}>
              <Suspense fallback={<ViewLoading />}>
                <PersonView key={`person-${personId}`} personId={personId} />
              </Suspense>
            </SectionErrorBoundary>
          </div>
        )}
        {collectionAlive && collectionId !== null && (
          <div className={layer(collectionTop)}>
            <SectionErrorBoundary resetKey={String(collectionId)}>
              <Suspense fallback={<ViewLoading />}>
                <CollectionView key={`collection-${collectionId}`} collectionId={collectionId} />
              </Suspense>
            </SectionErrorBoundary>
          </div>
        )}
        {episodeDetailAlive && episodeDetail && (
          <div className={layer(episodeDetailTop)}>
            <SectionErrorBoundary resetKey={`${episodeDetail.seriesId}-${episodeDetail.season}-${episodeDetail.episode}`}>
              <Suspense fallback={<ViewLoading />}>
                <EpisodeDetailView
                  key={`episode-${episodeDetail.seriesId}-${episodeDetail.season}-${episodeDetail.episode}`}
                  seriesId={episodeDetail.seriesId}
                  season={episodeDetail.season}
                  episode={episodeDetail.episode}
                  seriesMeta={episodeDetail.seriesMeta}
                  seed={episodeDetail.seed}
                />
              </Suspense>
            </SectionErrorBoundary>
          </div>
        )}
        {matchDetailAlive && matchDetailGame && (
          <div className={layer(matchDetailTop)}>
            <SectionErrorBoundary resetKey={String(matchDetailGame.id)}>
              <Suspense fallback={<ViewLoading />}>
                <MatchDetailView key={`match-${matchDetailGame.id}`} game={matchDetailGame} />
              </Suspense>
            </SectionErrorBoundary>
          </div>
        )}
        {filterAlive && filter && (
          <div className={layer(filterTop)}>
            <SectionErrorBoundary resetKey={filterReactKey(filter)}>
              <Suspense fallback={<ViewLoading />}>
                <FilterView key={filterReactKey(filter)} filter={filter} />
              </Suspense>
            </SectionErrorBoundary>
          </div>
        )}
        {gridAlive && grid && (
          <div className={layer(gridTop)}>
            <SectionErrorBoundary resetKey={grid.title}>
              <Suspense fallback={<ViewLoading />}>
                <GridView key={`grid-${grid.title}`} grid={grid} />
              </Suspense>
            </SectionErrorBoundary>
          </div>
        )}
        {collectionsIndexAlive && (
          <div className={layer(collectionsIndexTop)}>
            <SectionErrorBoundary>
              <Suspense fallback={<ViewLoading />}>
                <CollectionsView />
              </Suspense>
            </SectionErrorBoundary>
          </div>
        )}
        {awardAlive && awardType && (
          <div className={layer(awardTop)}>
            <SectionErrorBoundary resetKey={awardType}>
              <Suspense fallback={<ViewLoading />}>
                <AwardView key={`award-${awardType}`} awardType={awardType} />
              </Suspense>
            </SectionErrorBoundary>
          </div>
        )}
        {animeAwardAlive && animeAwardSource && (
          <div className={layer(animeAwardTop)}>
            <SectionErrorBoundary resetKey={animeAwardSource}>
              <Suspense fallback={<ViewLoading />}>
                <AnimeAwardView key={`anime-award-${animeAwardSource}`} sourceId={animeAwardSource} />
              </Suspense>
            </SectionErrorBoundary>
          </div>
        )}
        {pickerAlive && picker && (
          <div className={layer(pickerTop)}>
            <SectionErrorBoundary label={picker.meta.name} resetKey={`${picker.meta.id}-${picker.attempt ?? 0}`}>
              <Suspense fallback={<ViewLoading />}>
                <PlayPicker
                  key={`picker-${picker.meta.id}-${picker.episode?.season ?? ""}-${picker.episode?.episode ?? ""}-${picker.attempt ?? 0}-${picker.intent ?? "play"}`}
                  meta={picker.meta}
                  episode={picker.episode}
                  autoPlay={picker.intent === "play" || picker.intent == null ? picker.autoPlay : false}
                  attempt={picker.attempt}
                  intent={picker.intent}
                  resume={picker.resume}
                  seasonEpisodes={picker.seasonEpisodes}
                />
              </Suspense>
            </SectionErrorBoundary>
          </div>
        )}
        {pickerTop && !themeHasTopbar && (
          <div className="fixed end-3 top-3 z-[120]">
            <WindowControls />
          </div>
        )}
        {!hasNativeDesktopUx() && (
          <div
            aria-hidden
            className="pointer-events-none absolute inset-x-0 top-0 z-30 h-24 [background:linear-gradient(to_bottom,color-mix(in_srgb,var(--vayra-top-bg,var(--color-canvas))_85%,transparent)_0%,color-mix(in_srgb,var(--vayra-top-bg,var(--color-canvas))_40%,transparent)_50%,transparent_100%)]"
          />
        )}
        {!immersive && (themeHasTopbar || (settingsTop && layout !== "minui" && layout !== "custom")) && <Topbar />}
        {!immersive && layout === "rail" && !settingsTop && (
          <div
            aria-hidden
            className="pointer-events-none absolute inset-x-0 top-0 z-10 h-20 bg-gradient-to-b from-canvas/90 via-canvas/40 to-transparent"
          />
        )}
      </div>
      {player && (
        <SectionErrorBoundary label={player.meta.name} resetKey={player.meta.id}>
          <Suspense fallback={<ViewLoading />}>
            <PlayerView key={player.meta.id.startsWith("iptv:") ? "player-live" : `player-${player.meta.id}`} src={player} />
          </Suspense>
        </SectionErrorBoundary>
      )}
      <CustomCodeMount />
      <Suspense fallback={null}>
        <WebhookLoopMount />
        <MemoryHud />
      </Suspense>
      {!player && <OfflineBanner />}
    </div>
  );
}

export type { Frame };
