import { Play } from "lucide-react";
import type { Meta } from "@/lib/cinemeta";
import { Poster } from "@/components/poster";
import { useT } from "@/lib/i18n";
import { SPOILER_TEXT_CLASS, SPOILER_THUMB_CLASS, type SpoilerMask } from "@/lib/spoilers";

type Video = NonNullable<Meta["videos"]>[number];

export function EpisodeResultRow({
  video,
  onPlay,
  index,
  spoiler,
}: {
  video: Video;
  onPlay: () => void;
  index?: number;
  spoiler?: SpoilerMask;
}) {
  const t = useT();
  const staggered = index != null;
  const maskThumb = Boolean(spoiler?.thumb);
  const maskTitle = Boolean(spoiler?.title);
  const fallbackTitle = t("Episode {n}", { n: video.episode ?? 0 });
  return (
    <button
      type="button"
      onClick={onPlay}
      style={staggered ? { animationDelay: `${Math.min(index, 8) * 55}ms` } : undefined}
      className={`group flex items-center gap-3.5 rounded-xl p-2 text-start transition-colors hover:bg-elevated ${
        staggered ? "animate-ai-reveal" : ""
      }`}
    >
      <div className="relative w-40 shrink-0 overflow-hidden rounded-lg">
        <div className={maskThumb ? SPOILER_THUMB_CLASS : undefined}>
          <Poster
            src={maskThumb ? undefined : video.thumbnail || undefined}
            seed={String(video.id ?? video.episode)}
            ratio="landscape"
            lazy
          />
        </div>
        <div className="absolute inset-0 flex items-center justify-center bg-black/40 opacity-0 transition-opacity group-hover:opacity-100">
          <span className="flex h-9 w-9 items-center justify-center rounded-full bg-white text-[#0c141b] shadow-[0_8px_20px_rgba(0,0,0,0.45)]">
            <Play size={14} fill="currentColor" />
          </span>
        </div>
      </div>
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="truncate text-[14.5px] font-semibold text-ink">
          {maskTitle ? (
            <span data-spoiler-masked="title" aria-label={fallbackTitle}>
              <span aria-hidden="true" className={SPOILER_TEXT_CLASS}>
                {fallbackTitle}
              </span>
            </span>
          ) : (
            video.name || fallbackTitle
          )}
        </span>
        <span className="text-[12.5px] font-medium text-accent">
          {t("Season {s}", { s: video.season ?? 0 })} · {t("Episode {n}", { n: video.episode ?? 0 })}
        </span>
      </div>
    </button>
  );
}
