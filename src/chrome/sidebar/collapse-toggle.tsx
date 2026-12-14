import { PanelLeftClose, PanelLeftOpen } from "lucide-react";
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
      className={`flex items-center justify-center rounded-lg text-ink-muted transition-colors duration-150 hover:bg-white/[0.08] hover:text-ink focus-visible:ring-2 focus-visible:ring-accent/60 ${
        compact
          ? "h-8 w-8 shrink-0"
          : collapsed
            ? "h-9 w-9 shrink-0 rounded-xl"
            : "h-9 w-9 shrink-0 min-[960px]:w-full gap-2.5 min-[960px]:justify-start min-[960px]:px-3"
      }`}
    >
      {collapsed ? (
        <PanelLeftOpen size={16} strokeWidth={1.9} className="dir-icon text-ink" />
      ) : (
        <PanelLeftClose size={16} strokeWidth={1.9} className="dir-icon text-ink" />
      )}
      {!collapsed && !compact && (
        <span className="hidden text-[12.5px] font-medium min-[960px]:inline">{t("Collapse")}</span>
      )}
    </button>
  );
}
