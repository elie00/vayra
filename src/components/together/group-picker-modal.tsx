import { useEffect, useMemo, useRef, useState } from "react";
import { Check, Clock, EyeOff, Plus, Sparkles, Trash2, Users, X } from "lucide-react";
import { topMovies, type Meta } from "@/lib/cinemeta";
import { MOVIE_GENRES } from "@/lib/feed/tags";
import { useT } from "@/lib/i18n";
import { tmdbDiscover } from "@/lib/providers/tmdb";
import { useSettings } from "@/lib/settings";
import {
  pickGroupRecommendations,
  type GroupCandidateInput,
  type GroupPickResult,
  type ParticipantTaste,
} from "@/lib/together/group-picker";
import { useFocusTrap } from "@/lib/use-focus-trap";
import { useView } from "@/lib/view";

const GENRE_CHOICES = Object.keys(MOVIE_GENRES);
const TIME_CHOICES: Array<{ value: number | null; labelKey: string }> = [
  { value: null, labelKey: "Any length" },
  { value: 90, labelKey: "Under 90 min" },
  { value: 120, labelKey: "Under 2 hours" },
];

export function GroupPickerModal({
  onClose,
  initialCatalog,
}: {
  onClose: () => void;
  initialCatalog?: GroupCandidateInput[];
}) {
  const t = useT();
  const { settings } = useSettings();
  const { openMeta } = useView();
  const dialogRef = useRef<HTMLDivElement>(null);
  useFocusTrap(dialogRef, true);

  const [participants, setParticipants] = useState<ParticipantTaste[]>([]);
  const [name, setName] = useState("");
  const [liked, setLiked] = useState<string[]>([]);
  const [excluded, setExcluded] = useState<string[]>([]);
  const [maxMin, setMaxMin] = useState<number | null>(null);
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<GroupPickResult | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onClose]);

  const toggleGenre = (genre: string, target: "liked" | "excluded") => {
    if (target === "liked") {
      setLiked((cur) => (cur.includes(genre) ? cur.filter((g) => g !== genre) : [...cur, genre]));
      setExcluded((cur) => cur.filter((g) => g !== genre));
    } else {
      setExcluded((cur) => (cur.includes(genre) ? cur.filter((g) => g !== genre) : [...cur, genre]));
      setLiked((cur) => cur.filter((g) => g !== genre));
    }
  };

  const addParticipant = () => {
    const cleanName = name.trim() || `${t("Viewer")} ${participants.length + 1}`;
    const entry: ParticipantTaste = {
      id: `p-${Date.now()}-${participants.length}`,
      name: cleanName,
      likedGenres: liked,
      excludedGenres: excluded,
      maxMinutes: maxMin,
    };
    setParticipants((cur) => [...cur, entry]);
    // Immediately clear private selections before passing the device to the next viewer.
    setName("");
    setLiked([]);
    setExcluded([]);
    setMaxMin(null);
    setResult(null);
  };

  const removeParticipant = (id: string) => {
    setParticipants((cur) => cur.filter((p) => p.id !== id));
    setResult(null);
  };

  const allEntries = useMemo(() => {
    if (liked.length === 0 && excluded.length === 0 && maxMin == null) return participants;
    return [
      ...participants,
      {
        id: "draft",
        name: name.trim() || `${t("Viewer")} ${participants.length + 1}`,
        likedGenres: liked,
        excludedGenres: excluded,
        maxMinutes: maxMin,
      },
    ];
  }, [participants, liked, excluded, maxMin, name, t]);

  const findPicks = async () => {
    if (allEntries.length === 0) return;
    setLoading(true);
    try {
      let pool: GroupCandidateInput[] = initialCatalog ?? [];
      if (pool.length === 0) {
        const metas: Meta[] = settings.tmdbKey
          ? await tmdbDiscover(settings.tmdbKey, "movie", {
              sort_by: "popularity.desc",
              "vote_average.gte": "6.5",
              "vote_count.gte": "400",
              page: "1",
            }).catch(() => [])
          : await topMovies().catch(() => []);
        pool = metas.map((meta) => ({ meta }));
      }
      setResult(pickGroupRecommendations(allEntries, pool, { limit: 3 }));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div
      ref={dialogRef}
      role="dialog"
      aria-modal="true"
      aria-label={t("What should we watch together?")}
      className="fixed inset-0 z-[220] flex items-center justify-center p-4"
    >
      <button
        type="button"
        tabIndex={-1}
        aria-hidden="true"
        onClick={onClose}
        className="fixed inset-0 bg-black/70 backdrop-blur-md"
      />
      <div className="modal-panel relative z-10 flex max-h-[88vh] w-full max-w-[680px] flex-col overflow-hidden rounded-2xl border border-edge/70 bg-elevated shadow-[0_32px_90px_-24px_rgba(0,0,0,0.88)]">
        <div className="flex items-start justify-between gap-3 border-b border-edge/60 px-5 py-4">
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.14em] text-accent">
              <Users size={13} strokeWidth={2.2} aria-hidden />
              <span>{t("Group match")}</span>
            </div>
            <h2 className="mt-1 text-[18px] font-semibold text-ink">
              {t("What should we watch together?")}
            </h2>
            <p className="mt-0.5 text-[12px] text-ink-muted">
              {t("Everyone adds preferences and private vetoes. Individual refusals are never revealed.")}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t("common.close")}
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-ink-subtle transition-colors hover:bg-raised hover:text-ink focus-visible:ring-2 focus-visible:ring-accent/60"
          >
            <X size={17} strokeWidth={2.2} />
          </button>
        </div>

        <div className="flex flex-1 flex-col gap-5 overflow-y-auto px-5 py-4">
          {participants.length > 0 && (
            <div className="flex flex-wrap items-center gap-2">
              {participants.map((p) => (
                <span
                  key={p.id}
                  className="inline-flex items-center gap-2 rounded-full border border-edge/70 bg-canvas/60 px-3 py-1 text-[12px] font-medium text-ink"
                >
                  <Check size={12} className="text-accent" />
                  <span>{p.name}</span>
                  <button
                    type="button"
                    aria-label={t("Remove {name}", { name: p.name })}
                    onClick={() => removeParticipant(p.id)}
                    className="text-ink-subtle hover:text-danger"
                  >
                    <Trash2 size={12} />
                  </button>
                </span>
              ))}
            </div>
          )}

          <div className="flex flex-col gap-3 rounded-xl border border-edge/60 bg-canvas/45 p-4">
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={t("Viewer name (optional)")}
                aria-label={t("Viewer name (optional)")}
                className="h-10 min-w-[180px] flex-1 rounded-xl border border-edge/70 bg-elevated px-3 text-[13px] text-ink placeholder:text-ink-subtle focus:border-accent focus:outline-none"
              />
              <div className="flex items-center gap-1.5">
                <Clock size={13} className="text-ink-subtle" aria-hidden />
                {TIME_CHOICES.map((opt) => (
                  <button
                    key={String(opt.value)}
                    type="button"
                    aria-pressed={maxMin === opt.value}
                    onClick={() => setMaxMin(opt.value)}
                    className={`h-9 rounded-lg border px-2.5 text-[11.5px] font-medium transition-colors ${
                      maxMin === opt.value
                        ? "border-accent/50 bg-accent/18 text-ink"
                        : "border-edge/70 bg-surface text-ink-muted hover:text-ink"
                    }`}
                  >
                    {t(opt.labelKey)}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <span className="mb-2 block text-[11.5px] font-semibold uppercase tracking-[0.12em] text-ink-subtle">
                {t("In the mood for")}
              </span>
              <div className="flex flex-wrap gap-1.5">
                {GENRE_CHOICES.map((g) => (
                  <button
                    key={`like-${g}`}
                    type="button"
                    aria-pressed={liked.includes(g)}
                    onClick={() => toggleGenre(g, "liked")}
                    className={`h-8 rounded-lg border px-2.5 text-[12px] font-medium transition-colors ${
                      liked.includes(g)
                        ? "border-accent/50 bg-accent/20 text-ink"
                        : "border-edge/70 bg-surface text-ink-muted hover:text-ink"
                    }`}
                  >
                    {t(g)}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <span className="mb-2 flex items-center gap-1.5 text-[11.5px] font-semibold uppercase tracking-[0.12em] text-ink-subtle">
                <EyeOff size={12} aria-hidden />
                {t("Private exclusions (kept secret)")}
              </span>
              <div className="flex flex-wrap gap-1.5">
                {GENRE_CHOICES.map((g) => (
                  <button
                    key={`veto-${g}`}
                    type="button"
                    aria-pressed={excluded.includes(g)}
                    onClick={() => toggleGenre(g, "excluded")}
                    className={`h-8 rounded-lg border px-2.5 text-[12px] font-medium transition-colors ${
                      excluded.includes(g)
                        ? "border-danger/50 bg-danger/18 text-danger"
                        : "border-edge/70 bg-surface text-ink-muted hover:text-ink"
                    }`}
                  >
                    {t(g)}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex justify-end">
              <button
                type="button"
                onClick={addParticipant}
                className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-edge/70 bg-elevated px-3.5 text-[12.5px] font-semibold text-ink transition-colors hover:border-accent/50"
              >
                <Plus size={14} />
                {t("Save & add next viewer")}
              </button>
            </div>
          </div>

          {result && (
            <section data-group-picks={result.picks.length} className="flex flex-col gap-2.5">
              <h3 className="flex items-center gap-1.5 text-[12px] font-semibold uppercase tracking-[0.14em] text-accent">
                <Sparkles size={13} aria-hidden />
                {t("Top shared picks")}
              </h3>
              {result.picks.length === 0 ? (
                <p className="text-[13px] text-ink-muted">
                  {t("No title matched every constraint. Try relaxing the time limit or adding another genre.")}
                </p>
              ) : (
                <div className="grid gap-2 sm:grid-cols-3">
                  {result.picks.map((pick) => (
                    <button
                      key={pick.meta.id}
                      type="button"
                      onClick={() => {
                        openMeta(pick.meta);
                        onClose();
                      }}
                      className="flex flex-col gap-1.5 rounded-xl border border-edge/70 bg-canvas/60 p-3 text-start transition-colors hover:border-accent/60 hover:bg-canvas"
                    >
                      <span className="line-clamp-2 text-[14px] font-semibold text-ink">
                        {pick.meta.name}
                      </span>
                      {pick.meta.releaseInfo && (
                        <span className="text-[11.5px] text-ink-subtle">{pick.meta.releaseInfo}</span>
                      )}
                      {pick.sharedGenres.length > 0 && (
                        <span className="mt-auto text-[11px] font-medium text-accent">
                          {pick.sharedGenres.map((g) => t(g)).join(" · ")}
                        </span>
                      )}
                    </button>
                  ))}
                </div>
              )}
            </section>
          )}
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-edge/60 px-5 py-3.5">
          <button
            type="button"
            disabled={loading || allEntries.length === 0}
            onClick={() => void findPicks()}
            className="inline-flex h-10 items-center gap-2 rounded-xl bg-ink px-5 text-[13px] font-semibold text-canvas transition-opacity hover:opacity-90 disabled:opacity-50"
          >
            <Sparkles size={14} />
            {loading ? t("Picking…") : t("Find 3 shared picks")}
          </button>
        </div>
      </div>
    </div>
  );
}
