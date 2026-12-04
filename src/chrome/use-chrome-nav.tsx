import { useCallback, useState } from "react";
import type { NavItem } from "@/chrome/nav-items";
import { ParentalPinModal } from "@/components/parental-pin-modal";
import { useT } from "@/lib/i18n";
import { isMacDesktop } from "@/lib/platform";
import { useParental } from "@/lib/parental";
import { useSettings } from "@/lib/settings";
import { getThemeById } from "@/lib/theme";
import { useView, type View } from "@/lib/view";
import { close, minimize, toggleMaximize, useMaximized } from "@/lib/window";

const IS_TAURI = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

export function resolveThemeLogos(preset: string): {
  mark: string | null;
  wordmark: string | null;
} {
  const themePreset = preset !== "custom" ? getThemeById(preset) : null;
  return {
    mark: themePreset?.logo?.mark ?? null,
    wordmark: themePreset?.logo?.wordmark ?? null,
  };
}

/**
 * Shared chrome navigation state: visibility filtering, parental PIN gating,
 * active theme logos, and the unlock modal.
 */
export function useChromeNav(onAfterNavigate?: (v: View) => void) {
  const { view, setView, chromeHidden } = useView();
  const { locked, unlock, hiddenTabs } = useParental();
  const { settings } = useSettings();
  const [pinFor, setPinFor] = useState<View | null>(null);

  const isVisible = useCallback(
    (item: NavItem) => {
      if (item.view === "vod" && !settings.showPlaylistsTab) return false;
      if (item.hideKey && settings.hideContent[item.hideKey]) return false;
      if (locked && item.parentalKey && hiddenTabs[item.parentalKey]) return false;
      return true;
    },
    [settings.showPlaylistsTab, settings.hideContent, locked, hiddenTabs],
  );

  const isItemPinGated = useCallback(
    (item: NavItem) =>
      locked && !!(item.pinGated || (item.parentalKey && hiddenTabs[item.parentalKey])),
    [locked, hiddenTabs],
  );

  const navigate = useCallback(
    (item: NavItem) => {
      if (isItemPinGated(item)) {
        setPinFor(item.view);
        return;
      }
      setView(item.view);
      onAfterNavigate?.(item.view);
    },
    [isItemPinGated, setView, onAfterNavigate],
  );

  const { mark: logoMark, wordmark: logoWordmark } = resolveThemeLogos(settings.theme.preset);

  const pinModal =
    pinFor !== null ? (
      <ParentalPinModal
        mode={{
          kind: "unlock",
          onUnlock: () => {
            const v = pinFor;
            setPinFor(null);
            if (v) {
              setView(v);
              onAfterNavigate?.(v);
            }
          },
          onCancel: () => setPinFor(null),
        }}
        verify={unlock}
      />
    ) : null;

  return {
    view,
    setView,
    chromeHidden,
    settings,
    locked,
    unlock,
    hiddenTabs,
    isVisible,
    isItemPinGated,
    navigate,
    pinFor,
    setPinFor,
    pinModal,
    logoMark,
    logoWordmark,
  };
}

type StripVariant = "glass" | "royal" | "rail" | "minui";

const STRIP_WRAP: Record<StripVariant, string> = {
  glass: "ms-1 flex items-center gap-0.5",
  royal: "ms-0.5 flex items-center gap-1",
  rail: "flex items-center justify-end gap-0.5 pt-1",
  minui: "ms-1 flex items-center gap-1",
};

const STRIP_BTN: Record<StripVariant, (danger?: boolean) => string> = {
  glass: () =>
    "flex h-8 w-8 items-center justify-center rounded-full text-ink-muted transition-colors hover:bg-white/15 hover:text-ink",
  royal: (danger) =>
    `flex h-8 w-8 items-center justify-center rounded-md border border-transparent text-ink-subtle transition-colors duration-150 hover:bg-elevated ${
      danger
        ? "hover:border-[color-mix(in_srgb,var(--color-danger)_45%,transparent)] hover:text-danger"
        : "hover:border-[color-mix(in_srgb,var(--color-accent)_40%,transparent)] hover:text-ink"
    }`,
  rail: () =>
    "flex h-7 w-7 items-center justify-center rounded-full text-ink-subtle transition-colors hover:bg-elevated/60 hover:text-ink",
  minui: (danger) =>
    `flex h-9 w-9 items-center justify-center rounded-full border border-edge-soft bg-surface text-ink-muted shadow-[0_2px_6px_-4px_rgba(15,15,18,0.18)] transition-[transform,opacity,background-color,border-color,color,box-shadow] hover:-translate-y-px ${
      danger ? "hover:border-danger/40 hover:text-danger" : "hover:border-edge hover:text-ink"
    }`,
};

/** Compact desktop Tauri minimize / zoom / close button strip shared across chrome bars. */
export function ChromeWindowStrip({
  variant = "glass",
  showRestore = false,
}: {
  variant?: StripVariant;
  showRestore?: boolean;
}) {
  const { settings } = useSettings();
  const maxed = useMaximized();
  const t = useT();
  if (!IS_TAURI || settings.useNativeTitleBar || isMacDesktop()) return null;

  const svgSize = variant === "rail" ? 12 : 13;
  const strokeWidth = variant === "minui" ? "1.5" : "1.4";
  const btnClass = STRIP_BTN[variant];

  return (
    <div className={STRIP_WRAP[variant]}>
      <button type="button" onClick={minimize} aria-label={t("chrome.minimize")} title={t("chrome.minimize")} className={btnClass()}>
        <svg width={svgSize} height={svgSize} viewBox="0 0 13 13" fill="none">
          <path d="M3 6.5h7" stroke="currentColor" strokeWidth={strokeWidth} strokeLinecap="round" />
        </svg>
      </button>
      <button
        type="button"
        onClick={toggleMaximize}
        aria-label={showRestore && maxed ? t("chrome.restore") : t("chrome.maximize")}
        title={showRestore && maxed ? t("chrome.restore") : t("chrome.maximize")}
        className={btnClass()}
      >
        <svg width={svgSize} height={svgSize} viewBox="0 0 13 13" fill="none">
          {showRestore && maxed ? (
            <>
              <rect x="2.5" y="4.5" width="6" height="6" stroke="currentColor" strokeWidth={strokeWidth} rx="1" />
              <path
                d="M5 4.5V3a.5.5 0 0 1 .5-.5h5a.5.5 0 0 1 .5.5v5a.5.5 0 0 1-.5.5H9"
                stroke="currentColor"
                strokeWidth={strokeWidth}
                fill="none"
              />
            </>
          ) : (
            <rect x="3" y="3" width="7" height="7" stroke="currentColor" strokeWidth={strokeWidth} rx={variant === "minui" ? "1.5" : "1.2"} />
          )}
        </svg>
      </button>
      <button type="button" onClick={close} aria-label={t("common.close")} title={t("common.close")} className={btnClass(true)}>
        <svg width={svgSize} height={svgSize} viewBox="0 0 13 13" fill="none">
          <path d="M3.5 3.5l6 6M9.5 3.5l-6 6" stroke="currentColor" strokeWidth={strokeWidth} strokeLinecap="round" />
        </svg>
      </button>
    </div>
  );
}
