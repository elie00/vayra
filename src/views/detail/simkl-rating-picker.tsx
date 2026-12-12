import { useEffect, useRef, useState } from "react";
import { Star } from "lucide-react";
import { emitAppFeedback } from "@/lib/app-feedback";
import { stremioIdToSimklTarget } from "@/lib/simkl/ids";
import { kitsuToMal } from "@/lib/providers/anime-mapping";
import type { SimklTarget } from "@/lib/simkl/types";
import { addSimklRating, removeSimklRating, getCachedRatingByTarget } from "@/lib/simkl/ratings";
import { useT } from "@/lib/i18n";

export function SimklRatingPicker({
  harborId,
  type,
  simklConnected,
}: {
  harborId: string;
  type: "movie" | "series";
  simklConnected: boolean;
}) {
  const t = useT();
  const [target, setTarget] = useState<SimklTarget | null>(null);
  const [currentRating, setCurrentRating] = useState<number | null>(null);
  const [hoverRating, setHoverRating] = useState<number>(0);
  const [ready, setReady] = useState(false);
  const reqSeqRef = useRef(0);

  useEffect(() => {
    if (!simklConnected) {
      setTarget(null);
      setCurrentRating(null);
      setReady(false);
      return;
    }
    let cancelled = false;
    setReady(false);
    void (async () => {
      let tgt: SimklTarget | null = null;
      const resolution = stremioIdToSimklTarget(harborId);
      if (resolution.ok) {
        tgt = resolution.target;
      } else if (harborId.startsWith("kitsu:")) {
        const n = Number(harborId.split(":")[1]);
        const mal = Number.isFinite(n) ? await kitsuToMal(n).catch(() => null) : null;
        if (mal != null) tgt = { kind: "show", ids: { mal } };
      }
      if (cancelled) return;
      if (!tgt) {
        setTarget(null);
        return;
      }
      if (type === "series" && tgt.kind === "movie") tgt = { kind: "show", ids: tgt.ids };
      if (type === "movie" && (tgt.kind === "show" || tgt.kind === "anime")) {
        tgt = { kind: "movie", ids: tgt.ids };
      }

      setTarget(tgt);
      setCurrentRating(getCachedRatingByTarget(tgt));
      setReady(true);
    })();
    return () => {
      cancelled = true;
    };
  }, [harborId, type, simklConnected]);

  if (!simklConnected || !target || !ready) return null;

  const handleRatingClick = async (val: number) => {
    const seq = ++reqSeqRef.current;
    const prevRating = currentRating;
    const nextRating = prevRating === val ? null : val;
    setCurrentRating(nextRating);
    try {
      const ok =
        nextRating === null
          ? await removeSimklRating(target)
          : await addSimklRating(target, nextRating);
      if (seq !== reqSeqRef.current) return;
      if (!ok) {
        setCurrentRating(prevRating);
        emitAppFeedback({ kind: "error", text: t("Could not save rating. Try again."), durationMs: 3200 });
      }
    } catch {
      if (seq !== reqSeqRef.current) return;
      setCurrentRating(prevRating);
      emitAppFeedback({ kind: "error", text: t("Could not save rating. Try again."), durationMs: 3200 });
    }
  };

  const activeRating = hoverRating || currentRating || 0;

  return (
    <div className="flex items-center gap-3">
      <div className="flex items-center gap-1.5" role="group" aria-label={t("SIMKL rating picker")}>
        {[1, 2, 3, 4, 5].map((n) => {
          const isFilled = 2 * n <= activeRating;
          const isHalf = 2 * n - 1 === activeRating;

          return (
            <div key={n} className="relative h-5 w-5 text-ink-subtle">
              <Star size={20} className="text-ink-muted/30" />

              {isHalf && (
                <div className="absolute inset-0 w-[50%] overflow-hidden pointer-events-none">
                  <Star size={20} className="fill-accent text-accent" />
                </div>
              )}

              {isFilled && (
                <div className="absolute inset-0 pointer-events-none">
                  <Star size={20} className="fill-accent text-accent" />
                </div>
              )}

              {[2 * n - 1, 2 * n].map((value) => (
                <button
                  key={value}
                  type="button"
                  aria-label={t("Rate {n}/10", { n: value })}
                  aria-pressed={currentRating === value}
                  className={`absolute top-0 h-full w-1/2 cursor-pointer ${value % 2 ? "left-0" : "right-0"}`}
                  onMouseEnter={() => setHoverRating(value)}
                  onMouseLeave={() => setHoverRating(0)}
                  onFocus={() => setHoverRating(value)}
                  onBlur={() => setHoverRating(0)}
                  onClick={() => void handleRatingClick(value)}
                />
              ))}
            </div>
          );
        })}
      </div>
      <div className="flex items-center gap-1 text-[13px] font-semibold text-ink-muted">
        {currentRating !== null ? (
          <span className="font-bold text-accent">{currentRating}/10</span>
        ) : (
          <span className="text-ink-subtle">{t("Rate on SIMKL")}</span>
        )}
      </div>
    </div>
  );
}
