import { useT } from "@/lib/i18n";
import { Check, Download, Play, Star } from "lucide-react";
import type { SearchResults } from "@/lib/search";
import { readPersonalTitleStatus } from "./personal-state";
import { ResultPoster } from "./result-poster";
import { useLocalizedOverview } from "@/lib/use-localized-overview";
import { useView } from "@/lib/view";

export function TopMatch({
  match,
  onClose,
}: {
  match: NonNullable<SearchResults["topMatch"]>;
  onClose: () => void;
}) {
  const t = useT();
  const { openMeta, openPicker } = useView();
  const yearTxt = match.meta.releaseInfo ?? "";
  const rating = match.voteAverage && match.voteAverage > 0 ? match.voteAverage.toFixed(1) : null;
  const synopsis = (useLocalizedOverview(match.meta) ?? "").trim();
  const personal = readPersonalTitleStatus(match.meta);

  const handleOpen = () => {
    openMeta(match.meta);
    onClose();
  };

  const handleResume = () => {
    const prog = personal.inProgress;
    const ep =
      prog && typeof prog.season === "number" && typeof prog.episode === "number"
        ? { season: prog.season, episode: prog.episode }
        : undefined;
    if (openPicker) {
      openPicker(match.meta, ep, { autoPlay: true, resume: true });
    } else {
      openMeta(match.meta, ep ? { episodeHint: ep } : undefined);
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

  const badges = (
    <>
      {progressLabel && (
        <span
          data-personal-badge="in-progress"
          className="rounded-md bg-accent/20 px-2 py-0.5 text-[12px] font-semibold text-accent"
        >
          {progressLabel}
        </span>
      )}
      {personal.watched && (
        <span
          data-personal-badge="watched"
          className="inline-flex items-center gap-1 rounded-md border border-edge/70 bg-elevated/75 px-2 py-0.5 text-[12px] font-medium text-ink"
        >
          <Check size={11} strokeWidth={2.5} />
          {t("Watched")}
        </span>
      )}
      {personal.offline && (
        <span
          data-personal-badge="offline"
          className="inline-flex items-center gap-1 rounded-md border border-edge/70 bg-elevated/75 px-2 py-0.5 text-[12px] font-medium text-ink"
        >
          <Download size={11} strokeWidth={2.2} />
          {t("Offline")}
        </span>
      )}
    </>
  );

  return (
    <section className="vayra-stage">
      {match.backdrop && (
        <div
          aria-hidden
          className="pointer-events-none absolute inset-0 -z-10"
          style={{
            backgroundImage: `url(${match.backdrop})`,
            backgroundSize: "cover",
            backgroundPosition: "center 30%",
            opacity: 0.28,
            filter: "blur(32px) saturate(1.2)",
          }}
        />
      )}
      <div className="pointer-events-none absolute inset-0 -z-10 bg-gradient-to-r from-canvas/95 via-canvas/86 to-canvas/60 rtl:bg-gradient-to-l" />

      {personal.inProgress ? (
        <div className="group flex w-full items-stretch gap-6 p-6 text-start sm:gap-7 sm:p-7">
          <button
            type="button"
            onClick={handleOpen}
            aria-label={match.meta.name}
            className="relative w-[152px] shrink-0 overflow-hidden rounded-xl shadow-[0_20px_50px_-18px_rgba(0,0,0,0.75)] ring-1 ring-white/10 focus-visible:ring-2 focus-visible:ring-accent/60 sm:w-[168px]"
          >
            <ResultPoster
              id={match.meta.id}
              poster={match.meta.poster}
              className="block h-full w-full transition-transform duration-300 group-hover:scale-[1.02]"
            />
          </button>

          <div className="flex min-w-0 flex-1 flex-col justify-between py-0.5">
            <div className="flex flex-col">
              <span className="vayra-kicker text-accent">
                {t("Top match")}
              </span>
              <h2
                className="mt-1.5 font-display text-[clamp(28px,3vw,42px)] font-semibold leading-[1.06] tracking-[-0.025em] text-ink"
              >
                {match.meta.name}
              </h2>
              <div className="mt-2.5 flex flex-wrap items-center gap-2 text-[13.5px] text-ink-muted">
                <span className="rounded-md border border-edge/70 bg-elevated/75 px-2 py-0.5 text-[12px] font-medium text-ink">
                  {t(match.kind === "movie" ? "Movie" : "Series")}
                </span>
                {yearTxt && (
                  <>
                    <Dot />
                    <span>{yearTxt}</span>
                  </>
                )}
                {rating && (
                  <>
                    <Dot />
                    <span className="flex items-center gap-1 font-medium text-ink">
                      <Star size={12} className="fill-accent text-accent" />
                      {rating}
                    </span>
                  </>
                )}
                {badges}
              </div>
              {synopsis && (
                <p className="mt-3.5 line-clamp-3 max-w-[60ch] text-[14px] leading-relaxed text-ink-muted">
                  {synopsis}
                </p>
              )}
            </div>
            <div className="mt-5 flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                onClick={handleResume}
                className="inline-flex min-h-10 items-center gap-2 rounded-xl bg-ink px-5 py-2 text-[13.5px] font-semibold text-canvas transition-opacity duration-150 hover:opacity-90 focus-visible:ring-2 focus-visible:ring-accent/60"
              >
                <Play size={14} className="fill-current" strokeWidth={0} />
                {t("Resume")}
              </button>
              <button
                type="button"
                onClick={handleOpen}
                className="inline-flex min-h-10 items-center gap-2 rounded-xl border border-edge/70 bg-elevated/75 px-4 py-2 text-[13.5px] font-semibold text-ink transition-colors hover:border-edge hover:bg-elevated focus-visible:ring-2 focus-visible:ring-accent/60"
              >
                {t("Open")}
              </button>
            </div>
          </div>
        </div>
      ) : (
        <button
          type="button"
          onClick={handleOpen}
          className="group flex w-full items-stretch gap-6 p-6 text-start transition-colors duration-200 hover:bg-white/[0.015] focus-visible:ring-2 focus-visible:ring-accent/60 sm:gap-7 sm:p-7"
        >
          <div className="relative w-[152px] shrink-0 overflow-hidden rounded-xl shadow-[0_20px_50px_-18px_rgba(0,0,0,0.75)] ring-1 ring-white/10 sm:w-[168px]">
            <ResultPoster
              id={match.meta.id}
              poster={match.meta.poster}
              className="block h-full w-full transition-transform duration-300 group-hover:scale-[1.02]"
            />
          </div>

          <div className="flex min-w-0 flex-1 flex-col justify-between py-0.5">
            <div className="flex flex-col">
              <span className="vayra-kicker text-accent">
                {t("Top match")}
              </span>
              <h2
                className="mt-1.5 font-display text-[clamp(28px,3vw,42px)] font-semibold leading-[1.06] tracking-[-0.025em] text-ink"
              >
                {match.meta.name}
              </h2>
              <div className="mt-2.5 flex flex-wrap items-center gap-2 text-[13.5px] text-ink-muted">
                <span className="rounded-md border border-edge/70 bg-elevated/75 px-2 py-0.5 text-[12px] font-medium text-ink">
                  {t(match.kind === "movie" ? "Movie" : "Series")}
                </span>
                {yearTxt && (
                  <>
                    <Dot />
                    <span>{yearTxt}</span>
                  </>
                )}
                {rating && (
                  <>
                    <Dot />
                    <span className="flex items-center gap-1 font-medium text-ink">
                      <Star size={12} className="fill-accent text-accent" />
                      {rating}
                    </span>
                  </>
                )}
                {badges}
              </div>
              {synopsis && (
                <p className="mt-3.5 line-clamp-3 max-w-[60ch] text-[14px] leading-relaxed text-ink-muted">
                  {synopsis}
                </p>
              )}
            </div>
            <div className="mt-5 inline-flex min-h-10 max-w-max items-center gap-2 self-start rounded-xl bg-ink px-5 py-2 text-[13.5px] font-semibold text-canvas transition-opacity duration-150 group-hover:opacity-90">
              <Play size={14} className="fill-current" strokeWidth={0} />
              {t("Open")}
            </div>
          </div>
        </button>
      )}
    </section>
  );
}

function Dot() {
  return <span aria-hidden className="h-1 w-1 rounded-full bg-ink-subtle" />;
}
