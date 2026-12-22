import { Check, Download, Play, Star } from "lucide-react";
import type { Meta } from "@/lib/cinemeta";
import { useT } from "@/lib/i18n";
import { useLocalizedOverview } from "@/lib/use-localized-overview";
import { readPersonalTitleStatus } from "./personal-state";
import { ResultPoster } from "./result-poster";
import { useView } from "@/lib/view";

function MetaRow({ m, onClose, index }: { m: Meta; onClose: () => void; index?: number }) {
  const t = useT();
  const { openMeta, openPicker } = useView();
  const description = useLocalizedOverview(m);
  const personal = readPersonalTitleStatus(m);
  const staggered = index != null;

  const handleOpen = () => {
    openMeta(m);
    onClose();
  };

  const handleResume = () => {
    const prog = personal.inProgress;
    const ep =
      prog && typeof prog.season === "number" && typeof prog.episode === "number"
        ? { season: prog.season, episode: prog.episode }
        : undefined;
    if (openPicker) {
      openPicker(m, ep, { autoPlay: true, resume: true });
    } else {
      openMeta(m, ep ? { episodeHint: ep } : undefined);
    }
    onClose();
  };

  const progressLabel = personal.inProgress
    ? [
        typeof personal.inProgress.season === "number" && typeof personal.inProgress.episode === "number"
          ? `S${personal.inProgress.season} E${personal.inProgress.episode}`
          : t("In progress"),
        personal.inProgress.pct != null ? `${personal.inProgress.pct}%` : null,
      ]
        .filter(Boolean)
        .join(" · ")
    : null;

  return (
    <div
      style={staggered ? { animationDelay: `${Math.min(index, 8) * 55}ms` } : undefined}
      className={`group flex min-w-0 items-center gap-2 rounded-xl border border-transparent px-3 py-2.5 transition-[background-color,border-color] duration-150 hover:border-edge/70 hover:bg-elevated/65 ${
        staggered ? "animate-ai-reveal" : ""
      }`}
    >
      <button
        type="button"
        onClick={handleOpen}
        className="flex min-w-0 flex-1 items-center gap-4 text-start focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60 rounded-lg"
      >
        <div className="h-[90px] w-[60px] shrink-0 overflow-hidden rounded-lg shadow-[0_8px_20px_-8px_rgba(0,0,0,0.65)] ring-1 ring-white/10">
          <ResultPoster id={m.id} poster={m.poster} className="block h-full w-full transition-transform duration-200 group-hover:scale-[1.03]" />
        </div>
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <span className="truncate text-[15.5px] font-semibold tracking-[-0.01em] text-ink">{m.name}</span>
          <div className="flex flex-wrap items-center gap-2 text-[12.5px] text-ink-muted">
            {m.releaseInfo && <span>{m.releaseInfo}</span>}
            {m.releaseInfo && m.imdbRating && (
              <span aria-hidden className="h-1 w-1 rounded-full bg-ink-subtle" />
            )}
            {m.imdbRating && (
              <span className="flex items-center gap-1 text-ink">
                <Star size={11} className="fill-accent text-accent" />
                {m.imdbRating}
              </span>
            )}
            {progressLabel && (
              <span
                data-personal-badge="in-progress"
                className="rounded-md bg-accent/18 px-1.5 py-0.5 text-[11px] font-semibold text-accent"
              >
                {progressLabel}
              </span>
            )}
            {personal.watched && (
              <span
                data-personal-badge="watched"
                className="inline-flex items-center gap-1 rounded-md border border-edge/70 bg-elevated/80 px-1.5 py-0.5 text-[11px] font-medium text-ink-muted"
              >
                <Check size={10} strokeWidth={2.5} />
                {t("Watched")}
              </span>
            )}
            {personal.offline && (
              <span
                data-personal-badge="offline"
                className="inline-flex items-center gap-1 rounded-md border border-edge/70 bg-elevated/80 px-1.5 py-0.5 text-[11px] font-medium text-ink-muted"
              >
                <Download size={10} strokeWidth={2.3} />
                {t("Offline")}
              </span>
            )}
          </div>
          {description && (
            <span className="line-clamp-2 text-[12.5px] leading-snug text-ink-subtle">
              {description}
            </span>
          )}
        </div>
      </button>
      {personal.inProgress && (
        <button
          type="button"
          onClick={handleResume}
          aria-label={`${t("Resume")} ${m.name}`}
          className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-ink px-3 py-1.5 text-[12px] font-semibold text-canvas transition-opacity hover:opacity-90 focus-visible:ring-2 focus-visible:ring-accent/60"
        >
          <Play size={11} className="fill-current" strokeWidth={0} />
          {t("Resume")}
        </button>
      )}
    </div>
  );
}

export function MetaList({
  title,
  items,
  onClose,
  stagger = false,
}: {
  title?: string;
  items: Meta[];
  onClose: () => void;
  stagger?: boolean;
}) {
  if (items.length === 0) return null;
  return (
    <section className="min-w-0">
      {title && (
        <h3 className="vayra-kicker mb-3">
          {title}
        </h3>
      )}
      <div className="grid min-w-0 gap-1">
        {items.map((m, i) => (
          <MetaRow key={m.id} m={m} onClose={onClose} index={stagger ? i : undefined} />
        ))}
      </div>
    </section>
  );
}
