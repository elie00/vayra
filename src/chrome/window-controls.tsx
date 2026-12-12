import type { ReactNode } from "react";
import {
  close,
  minimize,
  toggleMaximize,
  useMaximized,
  windowControlShortcut,
  windowZoomLabel,
} from "@/lib/window";
import { useSettings } from "@/lib/settings";
import { useT } from "@/lib/i18n";
import { hasDesktopFeatures, isMacDesktop } from "@/lib/platform";

// Custom window controls (minimize/maximize/close) only exist on non-macOS
// desktop Tauri; macOS uses native traffic-light controls and Android has none.
const IS_TAURI = hasDesktopFeatures();

export function WindowControls() {
  const { settings } = useSettings();
  const maxed = useMaximized();
  const t = useT();
  if (!IS_TAURI || settings.useNativeTitleBar || isMacDesktop()) return null;
  return (
    <div
      data-tauri-drag-region="false"
      className="inline-flex items-center gap-0.5 rounded-full border border-edge/70 bg-elevated/85 p-0.5 shadow-[0_8px_24px_-12px_rgba(0,0,0,0.45)] backdrop-blur-xl"
    >
      <Ctl
        label={t("chrome.minimize")}
        shortcut={windowControlShortcut("minimize")}
        onClick={() => void minimize()}
      >
        <path d="M3 6.5h7" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
      </Ctl>
      <Ctl
        label={windowZoomLabel(maxed, t)}
        shortcut={windowControlShortcut("zoom")}
        onClick={() => void toggleMaximize()}
      >
        {maxed ? (
          <>
            <rect x="2.5" y="4.5" width="6" height="6" stroke="currentColor" strokeWidth="1.4" rx="1" />
            <path d="M5 4.5V3a.5.5 0 0 1 .5-.5h5a.5.5 0 0 1 .5.5v5a.5.5 0 0 1-.5.5H9" stroke="currentColor" strokeWidth="1.4" fill="none" />
          </>
        ) : (
          <rect x="3" y="3" width="7" height="7" stroke="currentColor" strokeWidth="1.4" rx="1.2" />
        )}
      </Ctl>
      <Ctl
        label={t("common.close")}
        shortcut={windowControlShortcut("close")}
        onClick={() => void close()}
        danger
      >
        <path d="M3.5 3.5l6 6M9.5 3.5l-6 6" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
      </Ctl>
    </div>
  );
}

function Ctl({
  label,
  shortcut,
  onClick,
  danger,
  children,
}: {
  label: string;
  shortcut?: string;
  onClick: () => void;
  danger?: boolean;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      aria-keyshortcuts={shortcut}
      title={label}
      onClick={onClick}
      data-tauri-drag-region="false"
      className={`flex h-8 w-9 items-center justify-center rounded-full text-ink-muted transition-[color,background-color] duration-150 focus-visible:ring-2 focus-visible:ring-accent/60 ${
        danger ? "hover:bg-danger hover:text-white" : "hover:bg-elevated hover:text-ink"
      }`}
    >
      <svg aria-hidden="true" focusable="false" width="15" height="15" viewBox="0 0 13 13" fill="none">
        {children}
      </svg>
    </button>
  );
}
