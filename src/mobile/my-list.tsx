import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { Bookmark, MoreVertical, Pencil, Play } from "lucide-react";
import { ProfileAvatar } from "@/chrome/sidebar/profile-chip";
import { useAnilist } from "@/lib/anilist/provider";
import type { Meta } from "@/lib/cinemeta";
import { useCira } from "@/lib/cira/provider";
import { useContinueWatching, type CwCard } from "@/lib/continue-watching";
import { dismissCwById } from "@/lib/cw-dismiss";
import { resolveLumaResumeTarget } from "@/lib/luma/resume-target";
import { useDownloads } from "@/lib/download/downloads-store";
import { useT } from "@/lib/i18n";
import { useMal } from "@/lib/mal/provider";
import { useOptionalMediaFavorites } from "@/lib/media-favorites";
import { currentPlatformCapabilities } from "@/lib/platform-capabilities";
import { useProfiles } from "@/lib/profiles";
import { useSettings } from "@/lib/settings";
import { useSimkl } from "@/lib/simkl/provider";
import { useLetterboxd } from "@/lib/stremboxd/provider";
import { useTrakt } from "@/lib/trakt/provider";
import { useFocusTrap } from "@/lib/use-focus-trap";
import { useVayraAccount } from "@/lib/vayra-account";
import { useView } from "@/lib/view";
import { removeFromWatchlist } from "@/lib/watchlist";
import type { WatchlistMerged } from "@/lib/watchlist-merge";
import { tabAvailable } from "@/views/library/tab-availability";
import { useWatchlistData } from "@/views/library/use-watchlist-data";
import { haptic } from "./haptics";
import { useSheetClose } from "./sheet-presence";
import { useSheetDrag } from "./use-sheet-drag";

const DownloadsView = lazy(() => import("@/views/downloads").then((m) => ({ default: m.DownloadsView })));
const FavoritesTab = lazy(() => import("@/views/library/favorites-tab").then((m) => ({ default: m.FavoritesTab })));
const HistoryTab = lazy(() => import("@/views/library/history-tab").then((m) => ({ default: m.HistoryTab })));
const StatsView = lazy(() => import("@/views/stats").then((m) => ({ default: m.StatsView })));
const TraktTab = lazy(() => import("@/views/library/trakt-tab").then((m) => ({ default: m.TraktTab })));
const AnilistTab = lazy(() => import("@/views/library/anilist-tab").then((m) => ({ default: m.AnilistTab })));
const SimklTab = lazy(() => import("@/views/library/simkl-tab").then((m) => ({ default: m.SimklTab })));
const MalTab = lazy(() => import("@/views/library/mal-tab").then((m) => ({ default: m.MalTab })));
const LetterboxdTab = lazy(() => import("@/views/library/letterboxd-tab").then((m) => ({ default: m.LetterboxdTab })));

// The unified mobile Profile + Library tab: compact profile header on top, then
// horizontal tabs for My list, Continue watching, Downloads, Favorites, History,
// Stats, and any connected external trackers.

type Tab =
  | "list"
  | "resume"
  | "downloads"
  | "favorites"
  | "history"
  | "stats"
  | "trakt"
  | "anilist"
  | "simkl"
  | "mal"
  | "letterboxd";

export function MobileMyList() {
  const t = useT();
  const { openSettings } = useView();
  const { activeProfile } = useProfiles();
  const { settings } = useSettings();
  const { user: vayraUser } = useVayraAccount();
  const cira = useCira();
  const downloads = useDownloads();
  const favoritesStore = useOptionalMediaFavorites();
  const favCount = favoritesStore?.count ?? 0;
  const { isConnected: traktConnected } = useTrakt();
  const { isConnected: anilistConnected } = useAnilist();
  const { isConnected: simklConnected } = useSimkl();
  const { isConnected: malConnected } = useMal();
  const lb = useLetterboxd();
  const capabilities = currentPlatformCapabilities();
  const hasDownloadsTab = tabAvailable("downloads", capabilities);
  const [tab, setTab] = useState<Tab>("list");

  useEffect(() => {
    if (
      (tab === "trakt" && !traktConnected) ||
      (tab === "anilist" && !anilistConnected) ||
      (tab === "simkl" && !simklConnected) ||
      (tab === "mal" && !malConnected) ||
      (tab === "letterboxd" && !lb.isActive) ||
      (tab === "downloads" && !hasDownloadsTab)
    ) {
      setTab("list");
    }
  }, [tab, traktConnected, anilistConnected, simklConnected, malConnected, lb.isActive, hasDownloadsTab]);

  const displayName =
    activeProfile?.name ?? vayraUser?.email?.split("@")[0] ?? t("profile.fallback");
  const subtitle = cira.me?.handle
    ? `@${cira.me.handle}`
    : vayraUser
      ? t("VAYRA account")
      : t("Local profile");

  const tabs: { id: Tab; label: string; count?: number }[] = [
    { id: "list", label: t("My list") },
    { id: "resume", label: t("Continue Watching") },
    ...(hasDownloadsTab
      ? [{ id: "downloads" as const, label: t("Downloads"), count: downloads.length }]
      : []),
    { id: "favorites", label: t("Favorites"), count: favCount },
    { id: "history", label: t("History") },
    { id: "stats", label: t("Stats") },
    ...(traktConnected ? [{ id: "trakt" as const, label: "Trakt" }] : []),
    ...(anilistConnected ? [{ id: "anilist" as const, label: "AniList" }] : []),
    ...(simklConnected ? [{ id: "simkl" as const, label: "Simkl" }] : []),
    ...(malConnected ? [{ id: "mal" as const, label: "MAL" }] : []),
    ...(lb.isActive ? [{ id: "letterboxd" as const, label: "Letterboxd" }] : []),
  ];

  return (
    <main className="flex-1 overflow-y-auto px-4 pb-[calc(5.5rem+var(--vayra-safe-bottom))] pt-[calc(5rem+var(--harbor-status-bar,1.75rem))]">
      <div className="flex items-center justify-between gap-3 pt-1">
        <div className="flex min-w-0 items-center gap-3">
          <span className="shrink-0 rounded-full ring-1 ring-white/15">
            <ProfileAvatar profile={activeProfile} fallbackAvatar={settings.harborAvatar} size="md" />
          </span>
          <div className="flex min-w-0 flex-col">
            <h1 className="truncate type-title-2 font-semibold text-ink">{displayName}</h1>
            <p className="truncate type-footnote text-ink-muted">{subtitle}</p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => openSettings("account")}
          aria-label={t("Edit profile")}
          className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-ink/[0.10] text-ink-muted active:bg-raised active:text-ink"
        >
          <Pencil size={18} strokeWidth={2} />
        </button>
      </div>
      <div
        role="tablist"
        aria-label={t("Profile")}
        className="relative mt-4 flex gap-5 overflow-x-auto border-b border-white/12 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        {tabs.map((item) => (
          <button
            key={item.id}
            type="button"
            role="tab"
            aria-selected={tab === item.id}
            onClick={() => {
              haptic("tick");
              setTab(item.id);
            }}
            className={`relative inline-flex min-h-12 shrink-0 items-center gap-1.5 whitespace-nowrap type-callout font-semibold transition-colors ${
              tab === item.id ? "text-ink" : "text-ink-subtle"
            }`}
          >
            <span>{item.label}</span>
            {item.count != null && item.count > 0 && (
              <span
                className={`rounded-full px-1.5 py-0.5 type-micro font-semibold leading-none tabular-nums ${
                  tab === item.id ? "bg-accent/18 text-accent" : "bg-ink/[0.08] text-ink-muted"
                }`}
              >
                {item.count}
              </span>
            )}
            {tab === item.id && (
              <span aria-hidden className="absolute inset-x-0 -bottom-px h-[3px] rounded-t-full bg-accent" />
            )}
          </button>
        ))}
      </div>
      <div className="pt-4">
        {tab === "list" && <WatchlistRows />}
        {tab === "resume" && <ResumeRows />}
        {tab === "downloads" && hasDownloadsTab && (
          <Suspense fallback={null}>
            <DownloadsView embedded />
          </Suspense>
        )}
        {tab === "favorites" && (
          <Suspense fallback={null}>
            <FavoritesTab />
          </Suspense>
        )}
        {tab === "history" && (
          <Suspense fallback={null}>
            <HistoryTab />
          </Suspense>
        )}
        {tab === "stats" && (
          <Suspense fallback={null}>
            <StatsView active embedded />
          </Suspense>
        )}
        {tab === "trakt" && traktConnected && (
          <Suspense fallback={null}>
            <TraktTab />
          </Suspense>
        )}
        {tab === "anilist" && anilistConnected && (
          <Suspense fallback={null}>
            <AnilistTab />
          </Suspense>
        )}
        {tab === "simkl" && simklConnected && (
          <Suspense fallback={null}>
            <SimklTab />
          </Suspense>
        )}
        {tab === "mal" && malConnected && (
          <Suspense fallback={null}>
            <MalTab />
          </Suspense>
        )}
        {tab === "letterboxd" && lb.isActive && (
          <Suspense fallback={null}>
            <LetterboxdTab />
          </Suspense>
        )}
      </div>
    </main>
  );
}

function WatchlistRows() {
  const t = useT();
  const { openMeta } = useView();
  const { merged, handleRemove, authKey } = useWatchlistData();
  const [menuFor, setMenuFor] = useState<WatchlistMerged | null>(null);
  const items = [...merged].sort((a, b) => (b.date ?? 0) - (a.date ?? 0));

  if (items.length === 0) {
    return (
      <Empty icon={<Bookmark size={22} />} title={t("Nothing saved yet")}>
        {t("Tap + on a title to keep it here.")}
      </Empty>
    );
  }
  return (
    <>
      <ul className="flex flex-col gap-3">
        {items.map((item) => (
          <Row
            key={item.key}
            still={item.meta.background || item.meta.poster}
            title={item.meta.name}
            sub={item.meta.releaseInfo}
            onOpen={() => openMeta(item.meta)}
            onMenu={() => setMenuFor(item)}
            menuLabel={t("Options for {name}", { name: item.meta.name })}
          />
        ))}
      </ul>
      {menuFor && (
        <ActionSheet title={menuFor.meta.name} onClose={() => setMenuFor(null)}>
          <SheetAction
            onClick={() => {
              if (menuFor.stremioId && authKey) void handleRemove(menuFor.stremioId);
              else removeFromWatchlist(menuFor.meta.id);
              setMenuFor(null);
            }}
            danger
          >
            {t("Remove from my list")}
          </SheetAction>
        </ActionSheet>
      )}
    </>
  );
}

function ResumeRows() {
  const t = useT();
  const { openMeta, openPlayer } = useView();
  const cards = useContinueWatching(undefined, 40);
  const [menuFor, setMenuFor] = useState<CwCard | null>(null);
  if (cards.length === 0) {
    return (
      <Empty icon={<Play size={22} />} title={t("Nothing to resume")}>
        {t("Titles you start show up here.")}
      </Empty>
    );
  }
  const openCard = (c: CwCard) => {
    if (c.lumaEntry) {
      const target = resolveLumaResumeTarget(c.lumaEntry);
      if (target.kind === "local") {
        openPlayer(target.player);
        return;
      }
      if (target.kind === "missing-local") return;
      openMeta(
        target.meta,
        target.episode
          ? { episodeHint: { season: target.episode.season, episode: target.episode.episode } }
          : undefined,
      );
      return;
    }
    const meta: Meta = {
      id: c.id,
      type: c.type,
      name: c.name,
      poster: c.poster,
      background: c.background,
    };
    const ep = c.season != null && c.episode != null ? { season: c.season, episode: c.episode } : undefined;
    openMeta(meta, ep ? { episodeHint: ep } : undefined);
  };
  return (
    <>
      <ul className="flex flex-col gap-3">
        {cards.map((c) => {
          const ep = c.season != null && c.episode != null ? { season: c.season, episode: c.episode } : undefined;
          return (
            <Row
              key={c.id}
              still={c.background || c.poster}
              title={c.name}
              sub={ep ? t("S{season} E{episode}", { season: ep.season, episode: ep.episode }) : undefined}
              progress={c.progress}
              onOpen={() => openCard(c)}
              onMenu={() => setMenuFor(c)}
              menuLabel={t("Options for {name}", { name: c.name })}
            />
          );
        })}
      </ul>
      {menuFor && (
        <ActionSheet title={menuFor.name} onClose={() => setMenuFor(null)}>
          <SheetAction
            onClick={() => {
              dismissCwById(menuFor.id);
              setMenuFor(null);
            }}
            danger
          >
            {t("Remove from Continue Watching")}
          </SheetAction>
        </ActionSheet>
      )}
    </>
  );
}

function Row({
  still,
  title,
  sub,
  progress,
  onOpen,
  onMenu,
  menuLabel,
}: {
  still?: string;
  title: string;
  sub?: string;
  progress?: number;
  onOpen: () => void;
  onMenu?: () => void;
  menuLabel?: string;
}) {
  return (
    <li className="flex items-center gap-3">
      <button type="button" onClick={onOpen} className="flex min-w-0 flex-1 items-center gap-3 text-start active:opacity-70">
        <span className="relative aspect-video w-[44%] shrink-0 overflow-hidden rounded-md bg-elevated">
          {still && <img src={downscale(still)} alt="" decoding="async" loading="lazy" className="absolute inset-0 h-full w-full object-cover" />}
          {progress != null && progress > 0 && (
            <span className="absolute inset-x-0 bottom-0 h-1 bg-black/55">
              <span className="block h-full rounded-e-full bg-white" style={{ width: `${Math.min(1, progress) * 100}%` }} />
            </span>
          )}
        </span>
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="line-clamp-2 type-callout font-semibold text-ink" dir="auto">{title}</span>
          {sub && <span className="type-footnote text-ink-subtle">{sub}</span>}
        </span>
      </button>
      {onMenu && (
        <button
          type="button"
          onClick={onMenu}
          aria-label={menuLabel}
          className="-me-2 flex h-12 w-12 shrink-0 items-center justify-center rounded-full text-ink-muted active:bg-elevated active:text-ink"
        >
          <MoreVertical size={20} />
        </button>
      )}
    </li>
  );
}

function Empty({ icon, title, children }: { icon: React.ReactNode; title: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-2 px-6 pt-16 text-center">
      <span className="flex h-12 w-12 items-center justify-center rounded-full bg-elevated text-ink-muted">{icon}</span>
      <p className="type-callout font-semibold text-ink">{title}</p>
      <p className="type-footnote text-ink-muted">{children}</p>
    </div>
  );
}

function ActionSheet({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  const t = useT();
  const sheetRef = useRef<HTMLElement>(null);
  const [closing, close] = useSheetClose(onClose);
  useSheetDrag(sheetRef, close, !closing);
  useFocusTrap(sheetRef, !closing);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [close]);

  return (
    <div data-closing={closing ? "" : undefined} className="fixed inset-0 z-[130]">
      <button type="button" aria-label={t("common.close")} onClick={close} className="vayra-scrim absolute inset-0 bg-black/60" />
      <section
        ref={sheetRef}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className="vayra-sheet absolute inset-x-0 bottom-0 flex flex-col gap-1 rounded-t-[1.75rem] bg-elevated/95 px-4 pb-[calc(1rem+var(--vayra-safe-bottom))] pt-2.5 ring-1 ring-[var(--cinema-rule)] backdrop-blur-2xl"
      >
        <div aria-hidden className="flex shrink-0 justify-center pb-2">
          <span className="h-1 w-8 rounded-full bg-ink-subtle/40" />
        </div>
        <p className="truncate px-2 pb-2 type-footnote font-semibold text-ink-subtle">{title}</p>
        {children}
        <SheetAction onClick={close}>{t("Cancel")}</SheetAction>
      </section>
    </div>
  );
}

function SheetAction({ danger = false, onClick, children }: { danger?: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`flex h-12 items-center rounded-xl px-3 text-start type-callout font-semibold active:bg-raised ${danger ? "text-danger" : "text-ink"}`}
    >
      {children}
    </button>
  );
}

function downscale(url: string): string {
  return url.replace(/\/t\/p\/(original|w1280|w780|w500)\//, "/t/p/w500/");
}
