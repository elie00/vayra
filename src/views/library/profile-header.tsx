import {
  Eye,
  EyeOff,
  ImagePlus,
  LogIn,
  Pencil,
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
  const { openSettings } = useView();
  const { activeProfile, activeId } = useProfiles();
  const profileId = activeId ?? activeProfile?.id ?? "default";
  const { settings } = useSettings();
  const { user: vayraUser } = useVayraAccount();
  const { authKey, user: stremioUser } = useAuth();
  const cira = useCira();
  const downloads = useDownloads();
  const inProgress = useContinueWatching(undefined, 50);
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

  const metrics = useMemo(
    () =>
      computeProfileMetrics({
        items: snapshotItems,
        playbackHistory: playbackEntries(),
        favoritesCount: 0,
      }),
    [snapshotItems],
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
                  className="h-full w-full [background:radial-gradient(ellipse_at_top_right,color-mix(in_srgb,var(--color-accent)_18%,transparent),transparent_58%),var(--vayra-canvas-bg,var(--color-surface))]"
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
      </section>

      {authOpen && <AuthModal onClose={() => setAuthOpen(false)} />}
    </>
  );
}
