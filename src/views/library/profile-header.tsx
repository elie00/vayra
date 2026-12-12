import { LogIn, Pencil } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { ProfileAvatar } from "@/chrome/sidebar/profile-chip";
import { AuthModal } from "@/components/auth-modal";
import { useAuth } from "@/lib/auth";
import { useCira } from "@/lib/cira/provider";
import { useContinueWatching } from "@/lib/continue-watching";
import { useDownloads } from "@/lib/download/downloads-store";
import { useT } from "@/lib/i18n";
import { useProfiles } from "@/lib/profiles";
import { useSettings } from "@/lib/settings";
import { useVayraAccount } from "@/lib/vayra-account";
import { useView } from "@/lib/view";
import { readLocalEntries, subscribeWatchlist, type LocalEntry } from "@/lib/watchlist";
import { filterLibrary } from "@/lib/watchlist-merge";
import { readLibrarySnapshot } from "@/views/home/home-snapshot";

export function ProfileHeader({ hasDownloadsTab }: { hasDownloadsTab: boolean }) {
  const t = useT();
  const { openSettings } = useView();
  const { activeProfile } = useProfiles();
  const { settings } = useSettings();
  const { user: vayraUser } = useVayraAccount();
  const { authKey, user: stremioUser } = useAuth();
  const cira = useCira();
  const downloads = useDownloads();
  const inProgress = useContinueWatching(undefined, 50);
  const [localEntries, setLocalEntries] = useState<LocalEntry[]>(() => readLocalEntries());
  const [authOpen, setAuthOpen] = useState(false);

  useEffect(() => {
    const refresh = () => setLocalEntries(readLocalEntries());
    window.addEventListener("storage", refresh);
    const unsub = subscribeWatchlist(refresh);
    return () => {
      window.removeEventListener("storage", refresh);
      unsub();
    };
  }, []);

  const savedCount = useMemo(() => {
    const ids = new Set(localEntries.map((entry) => entry.id));
    if (authKey) {
      const snap = readLibrarySnapshot(stremioUser?._id);
      if (snap) {
        for (const item of filterLibrary(snap, settings.libraryBookmarkedOnly)) {
          ids.add(item._id);
        }
      }
    }
    return ids.size;
  }, [authKey, localEntries, settings.libraryBookmarkedOnly, stremioUser?._id]);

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

  return (
    <>
      <div className="vayra-surface flex flex-wrap items-center justify-between gap-4 border-edge/70 bg-surface/85 px-5 py-4 backdrop-blur-md">
        <div className="flex min-w-0 items-center gap-4">
          <span className="shrink-0 rounded-full ring-1 ring-edge/70">
            <ProfileAvatar profile={activeProfile} fallbackAvatar={settings.harborAvatar} size="lg" />
          </span>
          <div className="flex min-w-0 flex-col gap-1">
            <div className="flex min-w-0 flex-wrap items-center gap-2.5">
              <h1 className="truncate font-display text-[28px] font-medium leading-[1.1] tracking-tight text-ink sm:text-[32px]">
                {displayName}
              </h1>
              {cira.me?.handle && (
                <span className="shrink-0 rounded-full border border-edge/70 bg-elevated/80 px-2.5 py-0.5 font-mono text-[12px] text-ink-muted">
                  @{cira.me.handle}
                </span>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[13px] text-ink-muted">
              <span className="inline-flex items-center gap-1.5">
                <span
                  aria-hidden="true"
                  className={`h-1.5 w-1.5 shrink-0 rounded-full ${vayraUser ? "bg-success" : "bg-ink-subtle/60"}`}
                />
                <span>{vayraUser ? t("VAYRA account") : t("Local profile")}</span>
              </span>
              {summaryParts.length > 0 && (
                <>
                  <span aria-hidden="true" className="text-ink-subtle">·</span>
                  <span className="tabular-nums">{summaryParts.join(" · ")}</span>
                </>
              )}
            </div>
          </div>
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => openSettings("account")}
            className="mac-secondary-button shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60"
          >
            <Pencil size={14} strokeWidth={2} />
            <span>{t("Edit profile")}</span>
          </button>
          {!vayraUser && (
            <button
              type="button"
              onClick={() => setAuthOpen(true)}
              className="mac-secondary-button shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60"
            >
              <LogIn size={14} strokeWidth={2} />
              <span>{t("Sign in")}</span>
            </button>
          )}
        </div>
      </div>

      {authOpen && <AuthModal onClose={() => setAuthOpen(false)} />}
    </>
  );
}
