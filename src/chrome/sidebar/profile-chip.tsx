import { LogIn, LogOut, MoreHorizontal, Pencil } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { isLibraryView } from "@/chrome/mac-navigation";
import { AuthModal } from "@/components/auth-modal";
import { CatAvatar } from "@/components/icons/cat-avatar";
import { useActiveDownloadCount } from "@/lib/download/downloads-store";
import { useT } from "@/lib/i18n";
import { useProfiles, type Profile } from "@/lib/profiles";
import { useSettings } from "@/lib/settings";
import { useVayraAccount } from "@/lib/vayra-account";
import { useView } from "@/lib/view";

export function ProfileChip({
  collapsed = false,
  menuPlacement = "above",
  onNavigate,
}: { collapsed?: boolean; menuPlacement?: "above" | "below"; onNavigate?: () => void } = {}) {
  const { user, signOut } = useVayraAccount();
  const { settings } = useSettings();
  const { activeProfile } = useProfiles();
  const { view, setView, openSettings } = useView();
  const activeDownloads = useActiveDownloadCount();
  const t = useT();
  const [menuOpen, setMenuOpen] = useState(false);
  const [authOpen, setAuthOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const active = isLibraryView(view);

  useEffect(() => {
    if (!menuOpen) return;
    const onDown = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setMenuOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setMenuOpen(false);
        triggerRef.current?.focus();
      }
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [menuOpen]);

  const displayName = activeProfile?.name ?? user?.email?.split("@")[0] ?? t("profile.fallback");

  return (
    <div ref={ref} className="relative">
      <div
        className={`flex items-center ${
          collapsed
            ? "justify-center"
            : `justify-center rounded-xl transition-[background-color,border-color] duration-150 motion-reduce:transition-none min-[960px]:border ${
                active
                  ? "min-[960px]:border-accent/35 min-[960px]:bg-white/[0.11]"
                  : "min-[960px]:border-edge-soft/75 min-[960px]:bg-white/[0.06] min-[960px]:hover:border-edge min-[960px]:hover:bg-white/[0.11]"
              }`
        }`}
      >
        <button
          ref={triggerRef}
          type="button"
          data-vayra-nav="library"
          data-active={active ? "" : undefined}
          aria-current={active ? "page" : undefined}
          onClick={() => {
            setView("library");
            onNavigate?.();
            setMenuOpen(false);
          }}
          onContextMenu={
            collapsed
              ? (e) => {
                  e.preventDefault();
                  setMenuOpen((o) => !o);
                }
              : undefined
          }
          aria-label={displayName}
          title={collapsed ? displayName : undefined}
          className={`group flex min-w-0 flex-1 items-center justify-center gap-3 rounded-xl py-2 text-start transition-[background-color,border-color] duration-150 motion-reduce:transition-none focus-visible:ring-2 focus-visible:ring-accent/60 ${
            collapsed
              ? active
                ? "bg-white/[0.11] text-ink ring-1 ring-inset ring-accent/35"
                : "hover:bg-white/[0.08]"
              : `${active ? "max-[959px]:bg-white/[0.11] max-[959px]:text-ink max-[959px]:ring-1 max-[959px]:ring-inset max-[959px]:ring-accent/35" : "max-[959px]:hover:bg-white/[0.08]"} min-[960px]:justify-start min-[960px]:ps-2.5 min-[960px]:pe-1`
          }`}
        >
          {/* No profile-colour ring, as on the phone: a coloured circle round the picture read as Stremio. */}
          <span
            className={`relative shrink-0 rounded-full ${
              active ? "ring-2 ring-accent/60" : "ring-1 ring-edge/70"
            }`}
          >
            <ProfileAvatar profile={activeProfile} fallbackAvatar={settings.harborAvatar} size="sm" />
            {collapsed && activeDownloads > 0 && (
              <span
                aria-hidden="true"
                className="absolute -end-0.5 -top-0.5 h-2 w-2 rounded-full bg-ink ring-2 ring-canvas"
              />
            )}
          </span>
          <div className={`hidden min-w-0 flex-1 ${collapsed ? "" : "min-[960px]:block"}`}>
            <div className="truncate text-[13.5px] font-semibold leading-tight tracking-[-0.01em] text-ink">
              {displayName}
            </div>
            <div className="mt-0.5 flex items-center gap-1.5 truncate text-[11.5px] font-normal leading-tight text-ink-muted">
              <span
                aria-hidden="true"
                className={`h-1.5 w-1.5 shrink-0 rounded-full ${user ? "bg-success" : "bg-ink-subtle/60"}`}
              />
              <span className="truncate">
                <SubtitleText user={user} />
              </span>
            </div>
          </div>
          {!collapsed && activeDownloads > 0 && (
            <span className="hidden shrink-0 rounded-full bg-accent/16 px-2 py-0.5 text-[11px] font-semibold leading-none tabular-nums text-accent ring-1 ring-inset ring-accent/30 min-[960px]:inline-flex">
              {activeDownloads > 99 ? "99+" : activeDownloads}
            </span>
          )}
        </button>
        {!collapsed && (
          <button
            type="button"
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            aria-label={t("Profile options")}
            onClick={() => setMenuOpen((o) => !o)}
            className="me-1.5 hidden h-8 w-8 shrink-0 items-center justify-center rounded-lg text-ink-subtle transition-colors hover:bg-raised hover:text-ink focus-visible:ring-2 focus-visible:ring-accent/60 min-[960px]:flex"
          >
            <MoreHorizontal size={15} strokeWidth={1.9} aria-hidden="true" />
          </button>
        )}
      </div>

      {menuOpen && (
        <div
          role="menu"
          className={`absolute z-[90] overflow-hidden rounded-2xl border border-edge/70 bg-elevated/95 shadow-[0_24px_48px_-14px_rgba(0,0,0,0.72)] backdrop-blur-2xl ${
            menuPlacement === "below" ? "top-full mt-2" : "bottom-full mb-2"
          } ${collapsed ? "start-0 w-64" : "inset-x-0 min-w-56"}`}
        >
          <div className="flex flex-col p-1">
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                openSettings("account");
                setMenuOpen(false);
              }}
              className="flex items-center gap-2.5 rounded-xl px-3 py-2.5 text-start text-[13px] text-ink-muted transition-colors hover:bg-white/[0.11] hover:text-ink focus-visible:bg-white/[0.11] focus-visible:text-ink"
            >
              <Pencil size={14} strokeWidth={1.9} />
              {t("Edit profile")}
            </button>
            <div className="my-1 h-px bg-edge/70" aria-hidden="true" />
            {user ? (
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  void signOut();
                  setMenuOpen(false);
                }}
                className="flex items-center gap-2.5 rounded-xl px-3 py-2.5 text-start text-[13px] text-ink-muted transition-colors hover:bg-white/[0.11] hover:text-ink focus-visible:bg-white/[0.11] focus-visible:text-ink"
              >
                <LogOut size={14} strokeWidth={1.9} />
                {t("profile.signOut")}
              </button>
            ) : (
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setAuthOpen(true);
                  setMenuOpen(false);
                }}
                className="flex items-center gap-2.5 rounded-xl px-3 py-2.5 text-start text-[13px] text-ink-muted transition-colors hover:bg-white/[0.11] hover:text-ink focus-visible:bg-white/[0.11] focus-visible:text-ink"
              >
                <LogIn size={14} strokeWidth={1.9} />
                {t("Sign in to VAYRA")}
              </button>
            )}
          </div>
        </div>
      )}

      {authOpen && <AuthModal onClose={() => setAuthOpen(false)} />}
    </div>
  );
}

export function ProfileAvatar({
  profile,
  fallbackAvatar,
  compact,
  size,
}: {
  profile: Profile | null;
  fallbackAvatar: string | null;
  compact?: boolean;
  size?: "xs" | "sm" | "md" | "lg";
}) {
  const dim =
    size === "xs"
      ? "h-6 w-6"
      : size === "lg"
        ? "h-14 w-14"
        : size === "sm" || compact
          ? "h-9 w-9"
          : "h-11 w-11";
  const src = profile?.avatar ?? fallbackAvatar ?? null;
  return (
    <div className={`${dim} shrink-0 overflow-hidden rounded-full bg-elevated`}>
      {src ? (
        <img src={src} alt="" className="h-full w-full object-cover" draggable={false} />
      ) : (
        <CatAvatar className="h-full w-full" />
      )}
    </div>
  );
}

function SubtitleText({ user }: { user: { email?: string } | null }) {
  const t = useT();
  if (user) {
    return <>{t("VAYRA account")}</>;
  }
  return <>{t("Local profile")}</>;
}
