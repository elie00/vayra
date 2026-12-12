import { ArrowLeft, LogOut, Pencil, Search, Settings as SettingsIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { ChromeWindowStrip, resolveThemeLogos } from "@/chrome/use-chrome-nav";
import { CatAvatar } from "@/components/icons/cat-avatar";
import { HarborMark } from "@/components/icons/harbor-mark";
import { RecordingPill } from "@/chrome/recording-pill";
import { TogetherButton } from "@/chrome/topbar";
import { useVayraAccount } from "@/lib/vayra-account";
import { useT } from "@/lib/i18n";
import { useProfiles } from "@/lib/profiles";
import { useSearch } from "@/lib/search-context";
import { useSettings } from "@/lib/settings";
import { useView } from "@/lib/view";

export function FloatingTop() {
  const { view, setView, chromeHidden, canGoBack, goBack, topKind, exitPlayback } = useView();
  const { settings } = useSettings();
  const { setOpen: setSearchOpen } = useSearch();
  const t = useT();

  const { mark: customMark } = resolveThemeLogos(settings.theme.preset);
  const liveActive = view === "live";
  const showBack = canGoBack && topKind !== "home" && topKind !== "picker";
  const onBack = () => (topKind === "picker" ? exitPlayback() : goBack());

  return (
    <div
      aria-hidden={chromeHidden}
      data-tauri-drag-region
      className={`fixed inset-x-0 top-0 z-[55] flex h-14 items-center gap-2 px-5 transition-opacity duration-300 ${chromeHidden ? "pointer-events-none opacity-0" : "opacity-100"}`}
    >
      <button
        type="button"
        onClick={() => setView("home")}
        className="harbor-minui-mark flex shrink-0 items-center gap-2 rounded-full px-1.5 py-1 text-ink transition-colors"
        aria-label={t("chrome.harborHome")}
      >
        {customMark ? (
          <img src={customMark} alt="" draggable={false} className="h-8 w-8 object-contain" />
        ) : (
          <HarborMark className="h-8 w-8" />
        )}
      </button>
      {showBack && (
        <button
          type="button"
          onClick={onBack}
          aria-label={t("common.back")}
          className="pointer-events-auto flex h-10 shrink-0 items-center gap-2 rounded-full border border-edge/70 bg-elevated/85 ps-2.5 pe-4 text-[13px] font-semibold text-ink-muted shadow-[0_2px_8px_-4px_rgba(15,15,18,0.16)] backdrop-blur-xl transition-[transform,opacity,background-color,border-color,color,box-shadow] hover:-translate-y-px hover:border-edge hover:text-ink hover:shadow-[0_4px_12px_-4px_rgba(15,15,18,0.22)] focus-visible:ring-2 focus-visible:ring-accent/60"
        >
          <ArrowLeft size={15} strokeWidth={2.2} className="dir-icon" />
          {t("common.back")}
        </button>
      )}
      <div className="flex flex-1" data-tauri-drag-region />
      <div className="pointer-events-auto flex shrink-0 items-center gap-1.5">
        <RecordingPill />
        {!liveActive && <TogetherButton variant="ghost" popoverPlacement="below-right" />}
        <PillBtn label={t("common.search")} onClick={() => setSearchOpen(true)}>
          <Search size={16} strokeWidth={2.2} />
          <span className="hidden sm:inline">{t("common.search")}</span>
        </PillBtn>
        <ProfilePill onOpenSettings={() => setView("settings")} settingsActive={view === "settings"} />
        <ChromeWindowStrip variant="minui" />
      </div>
    </div>
  );
}

function PillBtn({
  onClick,
  label,
  children,
}: {
  onClick: () => void;
  label: string;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      title={label}
      className="flex h-10 items-center gap-2 rounded-full border border-edge/70 bg-elevated/85 px-3.5 text-[13px] font-semibold text-ink-muted shadow-[0_2px_8px_-4px_rgba(15,15,18,0.18)] backdrop-blur-xl transition-[transform,opacity,background-color,border-color,color,box-shadow] hover:-translate-y-px hover:border-edge hover:text-ink hover:shadow-[0_4px_12px_-4px_rgba(15,15,18,0.22)] focus-visible:ring-2 focus-visible:ring-accent/60"
    >
      {children}
    </button>
  );
}

function ProfilePill({
  onOpenSettings,
  settingsActive,
}: {
  onOpenSettings: () => void;
  settingsActive: boolean;
}) {
  const { user, signOut } = useVayraAccount();
  const { settings } = useSettings();
  const { activeProfile } = useProfiles();
  const { openSettings } = useView();
  const t = useT();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [open]);

  const name =
    activeProfile?.name ?? user?.email?.split("@")[0] ?? t("profile.fallback");
  const color = activeProfile?.color ?? "var(--color-accent)";
  const harborAvatar = settings.harborAvatar;

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="flex h-10 items-center gap-2 rounded-full border border-edge/70 bg-elevated/85 ps-1.5 pe-3 text-[13px] font-semibold text-ink-muted shadow-[0_2px_8px_-4px_rgba(15,15,18,0.18)] backdrop-blur-xl transition-[transform,opacity,background-color,border-color,color,box-shadow] hover:-translate-y-px hover:border-edge hover:text-ink hover:shadow-[0_4px_12px_-4px_rgba(15,15,18,0.22)] focus-visible:ring-2 focus-visible:ring-accent/60"
      >
        <span
          className="flex h-7 w-7 shrink-0 items-center justify-center overflow-hidden rounded-full ring-2"
          style={{ background: color, boxShadow: "inset 0 1px 0 rgba(255,255,255,0.4)" }}
        >
          {harborAvatar ? (
            <img src={harborAvatar} alt="" className="h-full w-full object-cover" draggable={false} />
          ) : (
            <CatAvatar className="h-full w-full" />
          )}
        </span>
        <span className="hidden max-w-[9rem] truncate sm:inline">{name}</span>
      </button>
      {open && (
        <div className="absolute end-0 top-[calc(100%+10px)] z-50 w-64 overflow-hidden rounded-2xl border border-edge/70 bg-elevated/95 shadow-[0_24px_60px_-20px_rgba(15,15,18,0.35)] backdrop-blur-2xl">
          <div className="border-b border-edge/70 px-4 py-3">
            <div className="text-[13.5px] font-semibold text-ink">{name}</div>
            {user?.email && (
              <div className="truncate text-[11.5px] text-ink-subtle">{user.email}</div>
            )}
          </div>
          <div className="flex flex-col">
            <MenuRow
              onClick={() => {
                openSettings("account");
                setOpen(false);
              }}
              icon={<Pencil size={14} strokeWidth={2.2} />}
            >
              {t("Edit profile")}
            </MenuRow>
            <MenuRow
              onClick={() => {
                onOpenSettings();
                setOpen(false);
              }}
              icon={<SettingsIcon size={14} strokeWidth={2.2} />}
              active={settingsActive}
            >
              {t("nav.settings")}
            </MenuRow>
            {user && (
              <MenuRow
                onClick={() => {
                  void signOut();
                  setOpen(false);
                }}
                icon={<LogOut size={14} strokeWidth={2.2} />}
                separator
              >
                {t("Sign out")}
              </MenuRow>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function MenuRow({
  onClick,
  icon,
  active,
  separator,
  children,
}: {
  onClick: () => void;
  icon: React.ReactNode;
  active?: boolean;
  separator?: boolean;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`flex items-center gap-2.5 px-4 py-2.5 text-start text-[13.5px] font-medium transition-colors hover:bg-accent/12 focus-visible:ring-2 focus-visible:ring-accent/60 ${active ? "bg-accent/14 font-semibold text-ink" : "text-ink-muted hover:text-ink"} ${separator ? "border-t border-edge/70" : ""}`}
    >
      {icon} {children}
    </button>
  );
}
