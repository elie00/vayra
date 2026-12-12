import { Star } from "lucide-react";
import { useT } from "@/lib/i18n";

export function FavoriteButton({
  active,
  onToggle,
  size = 16,
  variant = "overlay",
}: {
  active: boolean;
  onToggle: () => void;
  size?: number;
  variant?: "overlay" | "inline";
}) {
  const t = useT();
  return (
    <button
      onClick={(e) => {
        e.stopPropagation();
        e.preventDefault();
        onToggle();
      }}
      aria-label={active ? t("Remove from favorites") : t("Add to favorites")}
      aria-pressed={active}
      className={
        variant === "overlay"
          ? `flex h-7 w-7 items-center justify-center rounded-full backdrop-blur-sm transition-colors focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60 ${
              active
                ? "bg-[#0e1a26]/88 text-white ring-1 ring-white/25 hover:bg-[#182b3e]"
                : "bg-[#0e1a26]/88 text-white/80 ring-1 ring-white/15 opacity-0 group-hover:opacity-100 hover:bg-[#182b3e] hover:text-white"
            }`
          : `flex h-7 w-7 items-center justify-center rounded-md transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60 ${
              active
                ? "text-accent hover:bg-elevated"
                : "text-ink-subtle hover:bg-elevated hover:text-ink"
            }`
      }
    >
      <Star
        size={size}
        strokeWidth={active ? 0 : 1.9}
        fill={active ? "currentColor" : "none"}
      />
    </button>
  );
}
