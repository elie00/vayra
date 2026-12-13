import {
  Award,
  Eye,
  EyeOff,
  Flame,
  ImagePlus,
  LogIn,
  Pencil,
  Sparkles,
  Trash2,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { ProfileAvatar } from "@/chrome/sidebar/profile-chip";
import { AuthModal } from "@/components/auth-modal";
import { useAuth } from "@/lib/auth";
import { useCira } from "@/lib/cira/provider";
import { useContinueWatching } from "@/lib/continue-watching";
import { useDownloads } from "@/lib/download/downloads-store";
import { useT } from "@/lib/i18n";
import { useOptionalMediaFavorites } from "@/lib/media-favorites";
import { playbackEntries } from "@/lib/playback-history";
import {
  clearProfileBanner,
  getProfileBannerVisible,
  loadProfileBanner,
  saveProfileBanner,
  setProfileBannerVisible,
} from "@/lib/profile-banner-storage";
import { useProfiles } from "@/lib/profiles";
import { useSettings } from "@/lib/settings";
import { useVayraAccount } from "@/lib/vayra-account";
import { useView } from "@/lib/view";
import { readLocalEntries, subscribeWatchlist, type LocalEntry } from "@/lib/watchlist";
import { filterLibrary } from "@/lib/watchlist-merge";
import { readLibrarySnapshot } from "@/views/home/home-snapshot";
import { computeProfileMetrics } from "./profile-metrics";

function formatRelativeDay(timestamp: number | null, locale: string): string | null {
  if (!timestamp) return null;
  const diffDays = Math.max(0, Math.round((Date.now() - timestamp) / (24 * 60 * 60 * 1000)));
  try {
    const rtf = new Intl.RelativeTimeFormat(locale || "fr", { numeric: "auto" });
    return rtf.format(-diffDays, "day");
  } catch {
    return diffDays === 0 ? "0d" : `${diffDays}d`;
  }
}

export function ProfileHeader({ hasDownloadsTab }: { hasDownloadsTab: boolean }) {
  const t = useT();
  const { openSettings, openMeta } = useView();
  const { activeProfile, activeId } = useProfiles();
  const profileId = activeId ?? activeProfile?.id ?? "default";
  const { settings } = useSettings();
  const { user: vayraUser } = useVayraAccount();
  const { authKey, user: stremioUser } = useAuth();
  const cira = useCira();
  const downloads = useDownloads();
  const inProgress = useContinueWatching(undefined, 50);
  const favoritesStore = useOptionalMediaFavorites();
  const [localEntries, setLocalEntries] = useState<LocalEntry[]>(() => readLocalEntries());
  const [authOpen, setAuthOpen] = useState(false);
  const [bannerUrl, setBannerUrl] = useState<string | null>(null);
  const [bannerVisible, setBannerVisibleState] = useState<boolean>(() =>
    getProfileBannerVisible(profileId),
  );
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const refresh = () => setLocalEntries(readLocalEntries());
    window.addEventListener("storage", refresh);
    const unsub = subscribeWatchlist(refresh);
    return () => {
      window.removeEventListener("storage", refresh);
      unsub();
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    setBannerVisibleState(getProfileBannerVisible(profileId));
    void loadProfileBanner(profileId).then((url) => {
      if (!cancelled) setBannerUrl(url);
    });
    return () => {
      cancelled = true;
    };
  }, [profileId]);

  const snapshotItems = useMemo(() => {
    if (!authKey) return [];
    const snap = readLibrarySnapshot(stremioUser?._id);
    if (!snap) return [];
    return filterLibrary(snap, settings.libraryBookmarkedOnly);
  }, [authKey, settings.libraryBookmarkedOnly, stremioUser?._id]);

  const savedCount = useMemo(() => {
    const ids = new Set(localEntries.map((entry) => entry.id));
    for (const item of snapshotItems) {
      ids.add(item._id);
    }
    return ids.size;
  }, [localEntries, snapshotItems]);

  const favorites = useMemo(
    () =>
      favoritesStore
        ? [...favoritesStore.items.values()].sort((a, b) => b.addedAt - a.addedAt)
        : [],
    [favoritesStore],
  );

  const metrics = useMemo(
    () =>
      computeProfileMetrics({
        items: snapshotItems,
        playbackHistory: playbackEntries(),
        favoritesCount: favorites.length,
      }),
    [snapshotItems, favorites.length],
  );

  const inProgressCount = inProgress.length;
  const readyDownloadsCount = hasDownloadsTab
    ? downloads.filter((d) => d.status === "done").length
    : 0;

  const displayName =
    activeProfile?.name ?? vayraUser?.email?.split("@")[0] ?? t("profile.fallback");

  const summaryParts = [
    savedCount > 0 ? t("{n} saved", { n: savedCount }) : null,
    inProgressCount > 0 ? t("{n} in progress", { n: inProgressCount }) : null,
    readyDownloadsCount > 0 ? t("{n} downloaded", { n: readyDownloadsCount }) : null,
  ].filter((part): part is string => part !== null);

  const lastActiveText = formatRelativeDay(metrics.lastActiveAt, settings.uiLanguage ?? "fr");

  const handleBannerToggle = () => {
    const next = !bannerVisible;
    setBannerVisibleState(next);
    setProfileBannerVisible(profileId, next);
  };

  const handleBannerPick = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    const saved = await saveProfileBanner(profileId, file);
    if (saved) {
      setBannerUrl(saved);
      if (!bannerVisible) {
        setBannerVisibleState(true);
        setProfileBannerVisible(profileId, true);
      }
    }
  };

  const handleBannerRemove = async () => {
    await clearProfileBanner(profileId);
    setBannerUrl(null);
  };

  const showcaseFavorites = favorites.filter((f) => Boolean(f.poster)).slice(0, 4);

  return (
    <>
      <section aria-label={t("Profile")} className="flex flex-col gap-5">
        <input
          ref={fileInputRef}
          type="file"
          accept="image/*"
          onChange={(e) => void handleBannerPick(e)}
          className="sr-only"
          aria-label={t("Choose banner image")}
        />

        <div>
          {bannerVisible && (
            <div className="relative h-36 w-full overflow-hidden rounded-2xl border border-edge-soft/65 bg-surface sm:h-44">
              {bannerUrl ? (
                <img
                  src={bannerUrl}
                  alt=""
                  className="h-full w-full object-cover"
                />
              ) : (
                <div
                  aria-hidden="true"
                  className="h-full w-full bg-[radial-gradient(ellipse_at_top_right,color-mix(in_srgb,var(--color-accent)_22%,transparent),transparent_58%),linear-gradient(135deg,color-mix(in_srgb,var(--color-elevated)_96%,transparent),color-mix(in_srgb,var(--color-canvas)_92%,transparent))]"
                />
              )}
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 bg-gradient-to-t from-canvas/80 via-canvas/15 to-transparent"
              />
              <div className="absolute end-3 top-3 flex items-center gap-1.5 rounded-full border border-edge-soft/75 bg-canvas/75 p-1 backdrop-blur-md">
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  title={t("Choose banner image")}
                  aria-label={t("Choose banner image")}
                  className="inline-flex h-7 items-center gap-1.5 rounded-full px-2.5 text-[11.5px] font-medium text-ink transition-colors hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60"
                >
                  <ImagePlus size={13} strokeWidth={2} aria-hidden />
                  <span className="hidden sm:inline">{t("Banner")}</span>
                </button>
                {bannerUrl && (
                  <button
                    type="button"
                    onClick={() => void handleBannerRemove()}
                    title={t("Remove banner image")}
                    aria-label={t("Remove banner image")}
                    className="inline-flex h-7 w-7 items-center justify-center rounded-full text-ink-muted transition-colors hover:bg-white/10 hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60"
                  >
                    <Trash2 size={13} strokeWidth={2} aria-hidden />
                  </button>
                )}
                <button
                  type="button"
                  onClick={handleBannerToggle}
                  title={t("Hide banner")}
                  aria-label={t("Hide banner")}
                  className="inline-flex h-7 w-7 items-center justify-center rounded-full text-ink-muted transition-colors hover:bg-white/10 hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60"
                >
                  <EyeOff size={13} strokeWidth={2} aria-hidden />
                </button>
              </div>
            </div>
          )}

          <div
            className={`flex flex-wrap items-end justify-between gap-4 ${
              bannerVisible ? "px-2 sm:px-4" : ""
            }`}
          >
            <div className={bannerVisible ? "-mt-10 relative z-10 sm:-mt-12" : ""}>
              <span className="inline-flex rounded-full bg-canvas p-1 ring-1 ring-edge-soft/75 shadow-[0_10px_28px_-14px_rgba(0,0,0,0.8)]">
                <ProfileAvatar
                  profile={activeProfile}
                  fallbackAvatar={settings.harborAvatar}
                  size="lg"
                />
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2 pt-2">
              {!bannerVisible && (
                <button
                  type="button"
                  onClick={handleBannerToggle}
                  className="inline-flex h-9 items-center gap-1.5 rounded-full border border-edge-soft/80 bg-surface/80 px-3.5 text-[12.5px] font-medium text-ink-muted transition-colors hover:border-edge hover:bg-elevated hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60"
                >
                  <Eye size={13} strokeWidth={2} aria-hidden />
                  <span>{t("Show banner")}</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => openSettings("account")}
                className="inline-flex h-9 items-center gap-1.5 rounded-full border border-edge-soft/80 bg-surface/80 px-4 text-[12.5px] font-medium text-ink transition-colors hover:border-edge hover:bg-elevated focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60"
              >
                <Pencil size={13} strokeWidth={2} aria-hidden />
                <span>{t("Edit profile")}</span>
              </button>
              {!vayraUser && (
                <button
                  type="button"
                  onClick={() => setAuthOpen(true)}
                  className="inline-flex h-9 items-center gap-1.5 rounded-full bg-ink px-4 text-[12.5px] font-semibold text-canvas transition-opacity hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60"
                >
                  <LogIn size={13} strokeWidth={2.1} aria-hidden />
                  <span>{t("Sign in")}</span>
                </button>
              )}
            </div>
          </div>

          <div className={`mt-3 flex flex-col gap-1.5 ${bannerVisible ? "px-2 sm:px-4" : ""}`}>
            <h1 className="truncate font-display text-[24px] font-semibold leading-[1.12] tracking-[-0.02em] text-ink sm:text-[28px]">
              {displayName}
            </h1>
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[13px] text-ink-muted">
              {cira.me?.handle && (
                <span className="font-mono text-[12.5px] text-ink-muted">
                  @{cira.me.handle}
                </span>
              )}
              <span className="inline-flex items-center gap-1.5 rounded-full border border-edge-soft/70 bg-elevated/75 px-2.5 py-0.5 text-[11.5px] font-medium text-ink">
                <span
                  aria-hidden="true"
                  className={`h-1.5 w-1.5 shrink-0 rounded-full ${vayraUser ? "bg-success" : "bg-ink-subtle/70"}`}
                />
                <span>{vayraUser ? t("VAYRA account") : t("Local profile")}</span>
              </span>
              {lastActiveText && (
                <span className="text-ink-subtle">
                  · {t("Last watched {when}", { when: lastActiveText })}
                </span>
              )}
              {summaryParts.length > 0 && (
                <span className="tabular-nums text-ink-muted">
                  · {summaryParts.join(" · ")}
                </span>
              )}
            </div>
          </div>
        </div>

        {/* Unified Promethee-style 4-column metric bar */}
        <div className="grid grid-cols-1 gap-px overflow-hidden rounded-2xl border border-edge-soft/75 bg-edge-soft/50 sm:grid-cols-2 lg:grid-cols-4">
          <div className="flex items-center justify-between gap-3 bg-surface/95 px-4 py-3.5">
            <div className="min-w-0">
              <p className="text-[11px] font-medium text-ink-subtle">{t("Rank & Watch time")}</p>
              <p className="mt-1 font-display text-[17px] font-semibold leading-tight text-ink">
                {t(metrics.rank.tierKey)}
              </p>
              <p className="mt-0.5 text-[12px] tabular-nums text-ink-muted">
                {t("{n} h watched", { n: metrics.watchHours })}
              </p>
            </div>
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-accent/14 text-accent">
              <Award size={18} strokeWidth={2} aria-hidden />
            </span>
          </div>

          <div className="flex flex-col justify-center bg-surface/95 px-4 py-3.5">
            <p className="text-[11px] font-medium text-ink-subtle">{t("Titles watched")}</p>
            <div className="mt-1 flex items-center gap-2.5">
              <span className="font-display text-[17px] font-semibold tabular-nums text-ink">
                {metrics.watchedCount}
              </span>
              <div
                aria-hidden="true"
                className="h-1.5 flex-1 overflow-hidden rounded-full bg-edge-soft/70"
              >
                <div
                  className="h-full rounded-full bg-accent transition-[width] duration-300"
                  style={{ width: `${Math.max(4, metrics.rank.progressPct)}%` }}
                />
              </div>
              <span className="shrink-0 text-[11.5px] tabular-nums text-ink-subtle">
                {metrics.rank.nextTarget != null
                  ? t("{n} to next", { n: metrics.rank.remainingToNext })
                  : t("Max tier")}
              </span>
            </div>
          </div>

          <div className="flex flex-col justify-center bg-surface/95 px-4 py-3.5">
            <p className="text-[11px] font-medium text-ink-subtle">{t("Weekly average")}</p>
            <div className="mt-1 flex items-baseline gap-2">
              <span className="font-display text-[17px] font-semibold tabular-nums text-ink">
                {t("{n} h", { n: metrics.weeklyAverageHours })}
              </span>
              <span className="text-[12px] tabular-nums text-ink-muted">
                {metrics.activeLast30 > 0
                  ? t("{n} active this month", { n: metrics.activeLast30 })
                  : t("Last 28 days")}
              </span>
            </div>
          </div>

          <div className="flex flex-col justify-center bg-surface/95 px-4 py-3.5">
            <p className="text-[11px] font-medium text-ink-subtle">{t("Streak")}</p>
            <div className="mt-1 flex items-baseline gap-2">
              <span className="inline-flex items-center gap-1 font-display text-[17px] font-semibold tabular-nums text-ink">
                <Flame size={15} strokeWidth={2.1} className="text-accent" aria-hidden />
                {t("{n} d", { n: metrics.currentStreakDays })}
              </span>
              <span className="text-[12px] tabular-nums text-ink-subtle">
                {t("Best {n}", { n: metrics.bestStreakDays })}
              </span>
            </div>
          </div>
        </div>

        {/* Vitrine / Showcase */}
        <div className="flex flex-col gap-2.5">
          <h2 className="text-[13px] font-semibold text-ink">{t("Showcase")}</h2>
          {metrics.milestones.length === 0 && showcaseFavorites.length === 0 ? (
            <div className="flex items-center gap-3 rounded-xl border border-edge-soft/60 bg-surface/65 px-4 py-3 text-[12.5px] text-ink-muted">
              <Sparkles size={15} strokeWidth={2} className="shrink-0 text-accent" aria-hidden />
              <span>{t("Watch titles or save favorites to populate your showcase.")}</span>
            </div>
          ) : (
            <div className="flex flex-wrap items-stretch gap-2.5">
              {metrics.milestones.map((m) => (
                <div
                  key={m.id}
                  className="flex min-w-[116px] flex-col items-center justify-center gap-1.5 rounded-2xl border border-edge-soft/65 bg-surface/85 px-3.5 py-3 text-center"
                >
                  <span className="flex h-10 w-10 items-center justify-center rounded-full bg-accent/14 text-accent ring-1 ring-accent/25">
                    <Award size={18} strokeWidth={2} aria-hidden />
                  </span>
                  <span className="text-[12px] font-semibold leading-tight text-ink">
                    {t(m.titleKey)}
                  </span>
                  <span className="text-[10.5px] text-ink-subtle">{t(m.subtitleKey)}</span>
                </div>
              ))}
              {showcaseFavorites.map((fav) => (
                <button
                  key={fav.id}
                  type="button"
                  onClick={() =>
                    openMeta?.({
                      id: fav.id,
                      type: fav.type,
                      name: fav.name || fav.id,
                      poster: fav.poster,
                    })
                  }
                  title={fav.name || fav.id}
                  className="group relative h-[106px] w-[74px] shrink-0 overflow-hidden rounded-xl border border-edge-soft/65 bg-elevated transition-transform duration-150 hover:-translate-y-0.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60"
                >
                  <img
                    src={fav.poster}
                    alt={fav.name || fav.id}
                    className="h-full w-full object-cover"
                    loading="lazy"
                  />
                </button>
              ))}
            </div>
          )}
        </div>
      </section>

      {authOpen && <AuthModal onClose={() => setAuthOpen(false)} />}
    </>
  );
}
