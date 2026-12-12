import { Languages, Zap } from "lucide-react";
import { useT } from "@/lib/i18n";
import { abbreviateLanguages, normalizeLangCode } from "./picker-utils";

export function CachedFilterPill({
  on,
  hiddenCount,
  onToggle,
}: {
  on: boolean;
  hiddenCount: number;
  onToggle: () => void;
}) {
  const t = useT();
  return (
    <button
      onClick={onToggle}
      className={`flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[10.5px] font-semibold uppercase tracking-[0.18em] transition-colors focus-visible:ring-2 focus-visible:ring-accent/60 ${
        on
          ? "bg-accent/16 text-ink ring-1 ring-inset ring-accent/35 hover:bg-accent/22"
          : "text-ink-subtle/80 hover:bg-elevated/60 hover:text-ink-muted"
      }`}
      aria-pressed={on}
    >
      <Zap size={11} fill={on ? "currentColor" : "none"} strokeWidth={2.2} className={on ? "text-accent" : undefined} />
      {on ? t("Cached only · +{count}", { count: hiddenCount }) : t("Show all sources")}
    </button>
  );
}

export function LanguageFilterPill({
  languages,
  on,
  hiddenCount,
  onToggle,
  isAnime,
}: {
  languages: string[];
  on: boolean;
  hiddenCount: number;
  onToggle: () => void;
  isAnime: boolean;
}) {
  const t = useT();
  const display = isAnime
    ? languages
    : languages.filter((l) => normalizeLangCode(l) !== "ja");
  const label = abbreviateLanguages(display);
  return (
    <button
      onClick={onToggle}
      className={`flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[10.5px] font-semibold uppercase tracking-[0.18em] transition-colors focus-visible:ring-2 focus-visible:ring-accent/60 ${
        on
          ? "bg-accent/16 text-ink ring-1 ring-inset ring-accent/35 hover:bg-accent/22"
          : "text-ink-subtle/80 hover:bg-elevated/60 hover:text-ink-muted"
      }`}
      aria-pressed={on}
    >
      <Languages size={11} strokeWidth={2.2} className={on ? "text-accent" : undefined} />
      {on ? t("{label} only · +{count}", { label, count: hiddenCount }) : t("Show {label} only", { label })}
    </button>
  );
}
