import { SidebarToggleIcon } from "@/components/icons/sidebar-toggle-icon";
import { useT } from "@/lib/i18n";
import { desktopUx } from "@/lib/platform";
import { useSettings } from "@/lib/settings";

export function CollapseToggle({
  collapsed,
  compact = false,
}: {
  collapsed: boolean;
  compact?: boolean;
}) {
  const { update } = useSettings();
  const t = useT();
  const label = collapsed ? t("Expand sidebar") : t("Collapse sidebar");
  const os = desktopUx();
  const kbd = os === "mac" ? "⌘B" : os === "windows" ? "Ctrl B" : "Ctrl+B";
  return (
    <button
      type="button"
      data-tauri-drag-region="false"
      onClick={() => update({ sidebarCollapsed: !collapsed })}
      aria-label={label}
      aria-keyshortcuts={os === "mac" ? "Meta+B" : "Control+B"}
      aria-pressed={collapsed}
      title={os ? `${label} (${kbd})` : label}
      className={`flex shrink-0 items-center justify-center text-ink/85 transition-colors duration-150 hover:bg-white/[0.08] hover:text-ink focus-visible:ring-2 focus-visible:ring-accent/60 ${
        compact ? "h-8 w-8 rounded-lg" : "h-9 w-9 rounded-xl"
      }`}
    >
      <SidebarToggleIcon collapsed={collapsed} size={compact ? 17 : 18} className="dir-icon" />
    </button>
  );
}
