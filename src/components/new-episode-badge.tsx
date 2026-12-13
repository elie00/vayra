import { useT } from "@/lib/i18n";

export function NewEpisodeBadge({
  count,
  compact = false,
  className = "",
}: {
  count: number;
  compact?: boolean;
  className?: string;
}) {
  const t = useT();
  if (count <= 0) return null;

  const badgeTitle =
    count === 1
      ? t("1 new episode since you last watched")
      : t("{n} new episodes since you last watched", { n: count });

  return (
    <span
      data-new-episode-badge
      title={badgeTitle}
      className={`inline-flex max-w-full items-center overflow-hidden rounded-[6px] shadow-[0_8px_22px_-6px_rgba(0,0,0,0.8)] ring-1 ring-white/20 backdrop-blur-md ${className}`}
    >
      <span className="whitespace-nowrap bg-white px-2 py-[3px] text-[10px] font-bold leading-tight tracking-[0.01em] text-[#0c141b]">
        {count === 1 ? t("New episode") : t("New episodes")}
      </span>
      {!compact && (
        <span className="whitespace-nowrap bg-[#0e1a26]/92 px-2 py-[3px] text-[10px] font-semibold leading-tight text-white/95">
          {t("Watch now")}
        </span>
      )}
    </span>
  );
}
