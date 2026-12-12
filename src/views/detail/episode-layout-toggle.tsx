import { GalleryHorizontal, LayoutGrid, List } from "lucide-react";
import { useT } from "@/lib/i18n";

type Layout = "list" | "strip" | "grid";

export function EpisodeLayoutToggle({
  value,
  onChange,
}: {
  value: Layout;
  onChange: (v: Layout) => void;
}) {
  const t = useT();
  const options: { key: Layout; label: string; icon: typeof List }[] = [
    { key: "list", label: t("List view"), icon: List },
    { key: "strip", label: t("Horizontal view"), icon: GalleryHorizontal },
    { key: "grid", label: t("Grid view"), icon: LayoutGrid },
  ];
  return (
    <div className="flex h-10 items-center gap-0.5 rounded-full border border-[var(--cinema-rule,var(--color-edge-soft))] bg-surface/90 p-1">
      {options.map(({ key, label, icon: Icon }) => (
        <button
          key={key}
          type="button"
          aria-label={label}
          aria-pressed={value === key}
          onClick={() => onChange(key)}
          className={`flex h-8 w-8 items-center justify-center rounded-full transition-colors focus-visible:ring-2 focus-visible:ring-accent/60 ${
            value === key
              ? "bg-accent/16 text-accent ring-1 ring-inset ring-accent/35"
              : "text-ink-muted hover:text-ink"
          }`}
        >
          <Icon size={15} strokeWidth={2.2} />
        </button>
      ))}
    </div>
  );
}
