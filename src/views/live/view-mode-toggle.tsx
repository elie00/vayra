import { Grid2x2, Home, LayoutGrid, ListTree } from "lucide-react";
import { useT } from "@/lib/i18n";
import { isWindowsDesktop } from "@/lib/platform";

export type ViewMode = "home" | "grid" | "guide" | "multiview";

export function ViewModeToggle({ mode, onChange }: { mode: ViewMode; onChange: (m: ViewMode) => void }) {
  const t = useT();
  return (
    <div className="flex h-11 shrink-0 items-center gap-0.5 rounded-xl border border-edge/70 bg-surface/90 p-1">
      <ToggleButton
        active={mode === "home"}
        onClick={() => onChange("home")}
        icon={<Home size={14} strokeWidth={2} />}
        label={t("Home")}
      />
      <ToggleButton
        active={mode === "grid"}
        onClick={() => onChange("grid")}
        icon={<LayoutGrid size={14} strokeWidth={2} />}
        label={t("Grid")}
      />
      <ToggleButton
        active={mode === "guide"}
        onClick={() => onChange("guide")}
        icon={<ListTree size={14} strokeWidth={2} />}
        label={t("Guide")}
      />
      {isWindowsDesktop() && (
        <ToggleButton
          active={mode === "multiview"}
          onClick={() => onChange("multiview")}
          icon={<Grid2x2 size={14} strokeWidth={2} />}
          label={t("Multiview")}
        />
      )}
    </div>
  );
}

function ToggleButton({
  active,
  onClick,
  icon,
  label,
}: {
  active: boolean;
  onClick: () => void;
  icon: React.ReactNode;
  label: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`flex h-full items-center gap-1.5 rounded-lg px-3 text-[13px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60 ${
        active
          ? "bg-accent/16 text-ink ring-1 ring-inset ring-accent/35 font-semibold"
          : "font-medium text-ink-muted hover:bg-elevated hover:text-ink"
      }`}
    >
      <span className={active ? "text-accent" : undefined}>{icon}</span>
      {label}
    </button>
  );
}
