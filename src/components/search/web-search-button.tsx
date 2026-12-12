import { Globe } from "lucide-react";
import { useSettings } from "@/lib/settings";
import { useT } from "@/lib/i18n";
import { HoverTooltip } from "@/components/hover-tooltip";

export function WebSearchButton() {
  const { settings, update } = useSettings();
  const t = useT();
  const active = settings.aiWebSearch;
  return (
    <HoverTooltip
      label={active ? t("Live web on") : t("Live web off")}
      side="top"
      align="center"
    >
      <button
        type="button"
        onClick={() => update({ aiWebSearch: !active })}
        aria-label={t("Toggle live web")}
        aria-pressed={active}
        className={`flex h-10 w-10 items-center justify-center rounded-full border transition-[background-color,border-color,color,opacity,box-shadow] focus-visible:ring-2 focus-visible:ring-accent/60 ${
          active
            ? "border-accent/40 bg-accent/16 text-accent ring-1 ring-inset ring-accent/35"
            : "border-edge/70 bg-surface/80 text-ink-muted hover:border-edge hover:text-ink"
        }`}
      >
        <Globe size={17} strokeWidth={1.9} />
      </button>
    </HoverTooltip>
  );
}
