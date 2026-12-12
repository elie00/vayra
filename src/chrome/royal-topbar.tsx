import { useEffect, useRef, useState, type ReactNode } from "react";
import { LogIn, LogOut, Pencil, Search, Settings as SettingsLucide } from "lucide-react";
import { HarborMark } from "@/components/icons/harbor-mark";
import { CatAvatar } from "@/components/icons/cat-avatar";
import {
  COLLECTION_NAV_ITEMS,
  PRIMARY_NAV_ITEMS,
} from "@/chrome/nav-items";
import { ChromeWindowStrip, useChromeNav } from "@/chrome/use-chrome-nav";
import { AuthModal } from "@/components/auth-modal";
import { TogetherButton } from "@/chrome/topbar";
import { useVayraAccount } from "@/lib/vayra-account";
import { useT } from "@/lib/i18n";
import { useProfiles } from "@/lib/profiles";
import { useSearch } from "@/lib/search-context";
import { effectiveBinding, eventToBinding, formatBindingForDisplay, isTypingTarget } from "@/lib/hotkeys";
import { useSettings } from "@/lib/settings";
import { useView } from "@/lib/view";
import { OverflowNav, type NavEntry } from "@/chrome/nav-overflow";

const PRIMARY = PRIMARY_NAV_ITEMS;
const BAR_SECONDARY = COLLECTION_NAV_ITEMS.filter((item) => item.section === "collections");

export function RoyalTopbar() {
  const { view, setView, chromeHidden, isVisible, navigate, pinModal, logoMark: customMark } =
    useChromeNav();
  const { setOpen: setSearchOpen } = useSearch();
  const t = useT();

  const navEntries: NavEntry[] = [...PRIMARY, ...BAR_SECONDARY].filter(isVisible).map((item) => {
    const active = view === item.view;
    const label = t(item.label);
    return {
      key: item.view,
      label,
      active,
      onSelect: () => navigate(item),
      node: (
        <button
          type="button"
          onClick={() => navigate(item)}
          aria-current={active ? "page" : undefined}
          aria-label={label}
          title={label}
          className={`relative flex h-9 items-center gap-2 whitespace-nowrap rounded-md px-2.5 text-[13.5px] font-medium leading-none transition-colors duration-150 ${
            active ? "text-accent" : "text-ink-muted hover:text-ink"
          }`}
        >
          {active && (
            <span
              aria-hidden
              className="absolute inset-0 -z-10 rounded-md bg-accent-soft ring-1 ring-[color-mix(in_srgb,var(--color-accent)_22%,transparent)]"
            />
          )}
          <span className="grid h-[18px] w-[18px] place-items-center [&_svg]:h-[18px] [&_svg]:w-[18px]">
            {item.render(false)}
          </span>
          <span className="hidden xl:inline">{label}</span>
        </button>
      ),
    };
  });

  return (
    <>
      <header
        aria-hidden={chromeHidden}
        className={`fixed inset-x-0 top-0 z-[60] flex h-20 items-center px-4 transition-[opacity,transform] duration-300 ease-[cubic-bezier(0.16,1,0.3,1)] ${
          chromeHidden ? "pointer-events-none -translate-y-1.5 opacity-0" : "translate-y-0 opacity-100"
        }`}
      >
        <div
          data-tauri-drag-region
          className="harbor-royal-bar pointer-events-auto grid h-14 w-full grid-cols-[1fr_auto] items-center gap-3 rounded-[10px] border border-[color-mix(in_srgb,var(--color-accent)_22%,var(--color-edge))] bg-canvas/85 ps-3.5 pe-2 shadow-[inset_0_1px_0_color-mix(in_srgb,var(--color-accent)_14%,transparent),0_22px_60px_-26px_rgba(0,0,0,0.85)] backdrop-blur-xl"
        >
          <div className="flex min-w-0 items-center gap-2.5">
            <button
              type="button"
              onClick={() => setView("home")}
              className="flex shrink-0 items-center gap-2.5 text-ink"
              aria-label={t("chrome.harborHome")}
            >
              {customMark ? (
                <img src={customMark} alt="" draggable={false} className="h-7 w-7 object-contain" />
              ) : (
                <HarborMark className="h-7 w-7" />
              )}
              <span
                className="hidden text-[18px] font-medium uppercase leading-none tracking-[0.14em] text-ink lg:inline"
                style={{ fontFamily: "var(--font-display)" }}
              >
                VAYRA
              </span>
            </button>

            <Filigree />

            <OverflowNav
              entries={navEntries}
              gapPx={2}
              className="flex-1"
              moreClassName="relative flex h-9 items-center gap-1.5 whitespace-nowrap rounded-md px-2.5 text-[13.5px] font-medium leading-none text-ink-muted transition-colors duration-150 hover:text-ink"
            />
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            <SearchPill onOpen={() => setSearchOpen(true)} />
            {view !== "live" && <TogetherButton variant="ghost" />}
            <RoyalProfileMenu
              onOpenSettings={() => setView("settings")}
              settingsActive={view === "settings"}
            />
            <ChromeWindowStrip variant="royal" showRestore />
          </div>
        </div>
      </header>
      {pinModal}
    </>
  );
}

function Filigree() {
  return (
    <span aria-hidden className="harbor-royal-filigree relative mx-1 h-6 w-px shrink-0 overflow-hidden">
      <span className="absolute inset-0 bg-[color-mix(in_srgb,var(--color-accent)_42%,transparent)]" />
      <span className="harbor-royal-glint absolute inset-x-0 top-0 h-1.5 bg-[linear-gradient(to_bottom,transparent,color-mix(in_srgb,var(--color-accent)_85%,white),transparent)]" />
    </span>
  );
}

function SearchPill({ onOpen }: { onOpen: () => void }) {
  const { settings } = useSettings();
  const t = useT();
  const binding = effectiveBinding("globalSearchFocus", settings.hotkeys ?? {});

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (isTypingTarget(e)) return;
      if (eventToBinding(e) !== binding) return;
      e.preventDefault();
      onOpen();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [binding, onOpen]);

  return (
    <button
      type="button"
      onClick={onOpen}
      aria-label={t("common.search")}
      className="group hidden h-9 items-center gap-2.5 rounded-full border border-[color-mix(in_srgb,var(--color-accent)_16%,var(--color-edge))] bg-surface/50 ps-3 pe-2 text-ink-subtle transition-colors duration-150 hover:border-[color-mix(in_srgb,var(--color-accent)_42%,transparent)] hover:bg-surface/80 hover:text-ink-muted sm:flex"
    >
      <Search size={14} strokeWidth={2.2} />
      <span className="hidden text-[12.5px] leading-none md:inline">{t("common.search")}</span>
      <kbd className="ms-2 hidden items-center rounded-[5px] border border-edge-soft bg-elevated/60 px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase leading-none text-ink-subtle md:flex">
        {formatBindingForDisplay(binding)}
      </kbd>
    </button>
  );
}

function RoyalProfileMenu({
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
  const [authOpen, setAuthOpen] = useState(false);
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
  const color = activeProfile?.color ?? "#ffffff";
  const avatarSrc = activeProfile?.avatar ?? settings.harborAvatar ?? null;
  const dismiss = (run: () => void) => {
    setOpen(false);
    run();
  };

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-haspopup="menu"
        aria-expanded={open}
        className="flex h-9 items-center gap-2 rounded-md border border-transparent ps-1 pe-2.5 text-[13px] font-medium text-ink-muted transition-colors duration-150 hover:border-[color-mix(in_srgb,var(--color-accent)_30%,transparent)] hover:text-ink focus-visible:ring-2 focus-visible:ring-accent/60"
      >
        <span
          className="flex h-7 w-7 shrink-0 items-center justify-center overflow-hidden rounded-full ring-1 ring-[color-mix(in_srgb,var(--color-accent)_40%,transparent)]"
          style={{ background: color }}
        >
          {avatarSrc ? (
            <img src={avatarSrc} alt="" className="h-full w-full object-cover" draggable={false} />
          ) : (
            <CatAvatar className="h-full w-full" />
          )}
        </span>
        <span className="hidden max-w-[8rem] truncate md:inline">{name}</span>
      </button>
      {open && (
        <div className="harbor-royal-menu absolute end-0 top-[calc(100%+10px)] z-40 w-60 overflow-hidden rounded-[10px] border border-[color-mix(in_srgb,var(--color-accent)_24%,var(--color-edge))] bg-elevated/95 shadow-[0_24px_60px_-18px_rgba(0,0,0,0.85)] backdrop-blur-2xl">
          <div className="border-b border-edge/70 px-4 py-3">
            <div
              className="text-[14px] leading-tight text-ink"
              style={{ fontFamily: "var(--font-display)" }}
            >
              {name}
            </div>
            {user?.email && (
              <div className="truncate pt-0.5 text-[11.5px] text-ink-subtle">{user.email}</div>
            )}
          </div>
          <div className="flex flex-col py-1">
            <MenuItem onClick={() => dismiss(() => openSettings("account"))}>
              <Pencil size={13} strokeWidth={2.2} /> {t("Edit profile")}
            </MenuItem>
            <MenuItem active={settingsActive} onClick={() => dismiss(onOpenSettings)}>
              <SettingsLucide size={13} strokeWidth={2.2} /> {t("nav.settings")}
            </MenuItem>
            {user ? (
              <MenuItem bordered onClick={() => dismiss(() => void signOut())}>
                <LogOut size={13} strokeWidth={2.2} /> {t("Sign out")}
              </MenuItem>
            ) : (
              <MenuItem bordered onClick={() => dismiss(() => setAuthOpen(true))}>
                <LogIn size={13} strokeWidth={2.2} /> {t("Sign in to VAYRA")}
              </MenuItem>
            )}
          </div>
        </div>
      )}
      {authOpen && <AuthModal onClose={() => setAuthOpen(false)} />}
    </div>
  );
}

function MenuItem({
  onClick,
  active,
  bordered,
  children,
}: {
  onClick: () => void;
  active?: boolean;
  bordered?: boolean;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`flex items-center gap-2.5 px-4 py-2.5 text-start text-[13px] transition-colors hover:bg-accent/14 hover:text-ink focus-visible:ring-2 focus-visible:ring-accent/60 ${
        bordered ? "mt-1 border-t border-edge/70 pt-3" : ""
      } ${active ? "bg-accent/10 font-semibold text-accent" : "text-ink-muted"}`}
    >
      {children}
    </button>
  );
}
