import anilistIcon from "@/assets/anilist.png";
import { useT } from "@/lib/i18n";
import { useSettings } from "@/lib/settings";

const ROWS = [
  { key: "yourLists", label: "Your lists" },
  { key: "trending", label: "Trending" },
  { key: "top100", label: "Top 100" },
] as const;

export function AnilistRowControls() {
  const t = useT();
  const { settings, update } = useSettings();
  const hidden = settings.animeAnilistRowsHidden;
  const toggle = (key: string) => {
    const next = hidden.includes(key) ? hidden.filter((k) => k !== key) : [...hidden, key];
    update({ animeAnilistRowsHidden: next });
  };
  return (
    // On a phone the chips scroll sideways on one line, under the full width.
    <div className="flex items-center gap-2 ps-[9px] max-sm:-mx-4 max-sm:overflow-x-auto max-sm:px-4 max-sm:[scrollbar-width:none] max-sm:[&::-webkit-scrollbar]:hidden max-sm:[&>*]:shrink-0 max-sm:[&>*]:whitespace-nowrap">
      <span className="me-1 flex items-center gap-1.5 text-[12px] font-semibold uppercase tracking-[0.16em] text-ink-subtle">
        <img src={anilistIcon} alt="" className="h-[15px] w-[15px] rounded-[3px]" />
        {t("AniList rows")}
      </span>
      {ROWS.map((r) => {
        const on = !hidden.includes(r.key);
        return (
          <button
            key={r.key}
            type="button"
            onClick={() => toggle(r.key)}
            aria-pressed={on}
            className={`h-9 rounded-full px-3.5 text-[13px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60 ${
              on
                ? "bg-accent/16 text-ink ring-1 ring-inset ring-accent/35 font-semibold"
                : "border border-edge/70 bg-surface/80 font-medium text-ink-muted hover:border-edge hover:bg-elevated hover:text-ink"
            }`}
          >
            {t(r.label)}
          </button>
        );
      })}
    </div>
  );
}
