import { useT } from "@/lib/i18n";
import { useTopRankModal, type TopRankDept } from "@/lib/top-rank-modal";

const DEPT_LABELS: Record<TopRankDept, string> = {
  Acting: "Top 100 Actor",
  Directing: "Top 100 Director",
  Production: "Top 100 Producer",
  Writing: "Top 100 Writer",
};

export function RankBadge({ rank, dept = "Acting" }: { rank: number; dept?: TopRankDept }) {
  const { open } = useTopRankModal();
  const t = useT();
  const label = t(DEPT_LABELS[dept]);
  return (
    <span
      role="button"
      tabIndex={0}
      onClick={(e) => {
        e.stopPropagation();
        e.preventDefault();
        open(dept);
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.stopPropagation();
          e.preventDefault();
          open(dept);
        }
      }}
      title={`${label} · #${rank}`}
      className="absolute start-2 top-2 flex cursor-pointer items-center gap-0.5 rounded-md border border-white/12 bg-[#0e1a26]/88 px-1.5 py-0.5 text-[10.5px] font-bold text-white backdrop-blur-sm transition-[transform,opacity,background-color,border-color,color] hover:scale-105 hover:border-white/40 hover:bg-[#182b3e] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60"
    >
      <span className="text-[8.5px] uppercase tracking-[0.18em] text-white/75">{t("Top")}</span>
      <span className="text-white">{rank}</span>
    </span>
  );
}
