import { memo } from "react";
import { awardSourceMeta, findTopAward, parseAwardYear } from "@/lib/anime-awards";
import type { Meta } from "@/lib/cinemeta";
import { useContextMenu } from "@/lib/context-menu";
import {
  hoverPreviewBlur,
  hoverPreviewEnter,
  hoverPreviewFocus,
  hoverPreviewLeave,
} from "@/lib/hover-preview/store";
import { useSettings } from "@/lib/settings";
import { useView } from "@/lib/view";
import { Poster, usePosterChain } from "./poster";

function AwardDot({ name, year }: { name: string; year?: number }) {
  const win = findTopAward(name, year);
  if (!win) return null;
  const src = awardSourceMeta(win.source);
  return (
    <span
      className="pointer-events-none absolute start-1.5 top-1.5 flex h-6 items-center gap-1 rounded-md bg-black/75 px-1.5 text-[9px] font-bold uppercase tracking-[0.14em] text-white ring-1 ring-white/15 backdrop-blur-sm"
      title={`${src.name} · ${win.categoryName} (${win.year})`}
    >
      <img
        src={src.iconSmall}
        alt=""
        width={10}
        height={10}
        className={`h-2.5 w-2.5 shrink-0 object-contain ${win.source === "animation_kobe" ? "brightness-0 invert" : ""}`}
        draggable={false}
      />
      <span className="whitespace-nowrap">{win.year}</span>
    </span>
  );
}

export const TopRankCard = memo(function TopRankCard({ meta, rank }: { meta: Meta; rank: number }) {
  const { openMeta } = useView();
  const { open: openContextMenu } = useContextMenu();
  const { settings } = useSettings();
  const poster = usePosterChain(
    settings.rpdbKey,
    meta.id,
    meta.poster,
    meta.type === "series" ? "series" : "movie",
  );
  return (
    <button
      onClick={() => openMeta(meta)}
      onContextMenu={(e) => openContextMenu(e, { kind: "meta", meta })}
      onFocus={(e) => hoverPreviewFocus(meta, e.currentTarget)}
      onBlur={(e) => hoverPreviewBlur(e.currentTarget)}
      className="group relative w-full min-w-0 rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60"
      style={{ aspectRatio: "260 / 292", containerType: "inline-size" }}
    >
      <span
        aria-hidden
        className="pointer-events-none absolute -start-[2%] bottom-[22px] select-none font-bold leading-[0.82] transition-colors duration-300"
        style={{
          fontFamily: "var(--font-display)",
          fontSize: rank >= 10 ? "calc(100cqw * 0.86)" : "calc(100cqw * 1.06)",
          letterSpacing: rank >= 10 ? "-0.08em" : "-0.05em",
          color: "color-mix(in srgb, var(--color-ink) 7%, transparent)",
          WebkitTextStroke: "2.6px color-mix(in srgb, var(--color-ink) 54%, transparent)",
        }}
      >
        {rank}
      </span>
      <div
        data-preview-anchor
        onPointerEnter={(e) => hoverPreviewEnter(meta, e.currentTarget, e.buttons)}
        onPointerLeave={(e) => hoverPreviewLeave(e.currentTarget)}
        className="absolute end-0 top-0 z-10 w-[63%] transition-transform duration-300 ease-[cubic-bezier(0.32,0.72,0.24,1)] group-hover:-translate-y-2"
      >
        <Poster
          src={poster.src}
          onError={poster.onError}
          seed={meta.id}
          ratio="portrait"
          className="harbor-card-ring rounded-2xl shadow-[0_14px_34px_-14px_rgba(4,10,18,0.72)] transition-shadow duration-300 group-hover:shadow-[0_26px_48px_-14px_rgba(4,10,18,0.88)]"
        />
        <AwardDot name={meta.name} year={parseAwardYear(meta.releaseInfo)} />
      </div>
      <p className="absolute bottom-0 end-0 w-[63%] truncate text-[13px] font-medium text-ink-muted transition-colors group-hover:text-ink">
        {meta.name}
      </p>
    </button>
  );
});

export const AnimeRankCard = memo(function AnimeRankCard({ meta, rank }: { meta: Meta; rank: number }) {
  const { openMeta } = useView();
  const { open: openContextMenu } = useContextMenu();
  const { settings } = useSettings();
  const poster = usePosterChain(
    settings.rpdbKey,
    meta.id,
    meta.poster,
    meta.type === "series" ? "series" : "movie",
  );
  return (
    <button
      onClick={() => openMeta(meta)}
      onContextMenu={(e) => openContextMenu(e, { kind: "meta", meta })}
      onFocus={(e) => hoverPreviewFocus(meta, e.currentTarget)}
      onBlur={(e) => hoverPreviewBlur(e.currentTarget)}
      className="group relative w-full min-w-0 rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60"
      style={{ aspectRatio: "260 / 292", containerType: "inline-size" }}
    >
      <span
        aria-hidden
        className="font-anime pointer-events-none absolute -start-[2%] bottom-[22px] select-none font-bold leading-[0.82] transition-colors duration-300"
        style={{
          fontSize: rank >= 10 ? "calc(100cqw * 0.86)" : "calc(100cqw * 1.06)",
          letterSpacing: rank >= 10 ? "-0.08em" : "-0.02em",
          color: "color-mix(in srgb, var(--color-ink) 7%, transparent)",
          WebkitTextStroke: "2.6px color-mix(in srgb, var(--color-ink) 54%, transparent)",
        }}
      >
        {rank}
      </span>
      <div
        data-preview-anchor
        onPointerEnter={(e) => hoverPreviewEnter(meta, e.currentTarget, e.buttons)}
        onPointerLeave={(e) => hoverPreviewLeave(e.currentTarget)}
        className="absolute end-0 top-0 z-10 w-[63%] transition-transform duration-300 ease-[cubic-bezier(0.32,0.72,0.24,1)] group-hover:-translate-y-2"
      >
        <Poster
          src={poster.src}
          onError={poster.onError}
          seed={meta.id}
          ratio="portrait"
          className="harbor-card-ring rounded-2xl shadow-[0_14px_34px_-14px_rgba(4,10,18,0.72)] transition-shadow duration-300 group-hover:shadow-[0_26px_48px_-14px_rgba(4,10,18,0.88)]"
        />
        <AwardDot name={meta.name} year={parseAwardYear(meta.releaseInfo)} />
      </div>
      <p className="absolute bottom-0 end-0 w-[63%] truncate text-[13px] font-medium text-ink-muted transition-colors group-hover:text-ink">
        {meta.name}
      </p>
    </button>
  );
});
