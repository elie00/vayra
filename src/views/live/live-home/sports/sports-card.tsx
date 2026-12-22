import { useEffect, useState } from "react";
import { Eye, EyeOff } from "lucide-react";
import { useT, useUiLanguage } from "@/lib/i18n";
import { useSettings } from "@/lib/settings";
import type { SportsGame, SportsSide } from "@/lib/sports/espn";
import { fmtClock } from "../now-format";

function startLabel(
  ms: number,
  locale: string,
  t: (key: string, vars?: Record<string, string | number>) => string,
): string {
  if (!ms || isNaN(ms)) return t("TBD");
  const d = new Date(ms);
  const now = new Date();
  const time = fmtClock(ms);
  if (d.toDateString() === now.toDateString()) return time;
  const dateStr = d.toLocaleDateString(locale, { month: "short", day: "numeric" });
  return `${dateStr} ${time}`;
}

import { SportsHoverPreview } from "./sports-hover-preview";

export function SportsCard({
  game,
  onSelect,
  hideScores: hideScoresOverride,
}: {
  game: SportsGame;
  onSelect: (g: SportsGame) => void;
  hideScores?: boolean;
}) {
  const t = useT();
  const { settings } = useSettings();
  const hideSetting = hideScoresOverride ?? settings.hideSportsScores;
  const [revealed, setRevealed] = useState(false);
  useEffect(() => {
    setRevealed(false);
  }, [game.id, hideSetting]);
  const finalGame = game.state === "post";
  const live = game.state === "in";
  const scoresMasked = hideSetting && !revealed && (live || finalGame);
  const hasScores = (game.home.score && game.home.score !== "0") || (game.away.score && game.away.score !== "0");
  const showWinIndicator = !scoresMasked && finalGame && !hasScores && (game.home.winner || game.away.winner);

  return (
    <SportsHoverPreview game={game} hideScores={scoresMasked} onSelect={() => onSelect(game)}>
      <div className="relative">
        <button
          type="button"
          className="flex h-24 w-[260px] shrink-0 flex-col justify-between rounded-xl border border-edge/70 bg-surface/90 p-3 text-start transition-colors duration-150 hover:border-accent/45 hover:bg-elevated focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60"
        >
          <div className={`flex items-center justify-between ${hideSetting && (live || finalGame) ? "pe-7" : ""}`}>
            <Status game={game} />
            <span className="text-[10px] font-semibold uppercase tracking-[0.08em] text-ink-subtle">
              {game.league}
            </span>
          </div>
          <SideRow
            side={game.away}
            active={live || finalGame}
            dim={!scoresMasked && finalGame && !game.away.winner}
            showWinner={showWinIndicator}
            masked={scoresMasked}
          />
          <SideRow
            side={game.home}
            active={live || finalGame}
            dim={!scoresMasked && finalGame && !game.home.winner}
            showWinner={showWinIndicator}
            masked={scoresMasked}
          />
        </button>
        {hideSetting && (live || finalGame) && (
          <button
            type="button"
            aria-label={revealed ? t("Hide scores") : t("Reveal score")}
            title={revealed ? t("Hide scores") : t("Reveal score")}
            onClick={(e) => {
              e.stopPropagation();
              setRevealed((r) => !r);
            }}
            className="absolute end-2 top-2 z-10 flex h-6 w-6 items-center justify-center rounded-md border border-edge/70 bg-surface/90 text-ink-muted transition-colors hover:bg-elevated hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60"
          >
            {revealed ? <EyeOff size={12} /> : <Eye size={12} />}
          </button>
        )}
      </div>
    </SportsHoverPreview>
  );
}

function SideRow({
  side,
  active,
  dim,
  showWinner,
  masked = false,
}: {
  side: SportsSide;
  active: boolean;
  dim: boolean;
  showWinner?: boolean;
  masked?: boolean;
}) {
  const t = useT();
  const [err, setErr] = useState(false);
  const hasScore = side.score && side.score !== "" && side.score !== "0";
  const isPositionScore = hasScore && /^\d+(st|nd|rd|th)$/.test(side.score);

  return (
    <div className="flex items-center gap-2">
      {side.logo && !err ? (
        <img
          src={side.logo}
          alt=""
          draggable={false}
          loading="lazy"
          onError={() => setErr(true)}
          className="h-5 w-5 shrink-0 object-contain"
        />
      ) : (
        <span className="h-5 w-5 shrink-0 rounded-full bg-elevated" />
      )}
      <span className={`flex-1 truncate text-[13px] font-bold uppercase tracking-[0.02em] ${dim ? "text-ink-subtle" : "text-ink"}`}>
        {side.abbr || side.name}
      </span>
      {masked ? (
        <span
          data-score-masked="true"
          aria-label={t("Score hidden")}
          className="w-9 shrink-0 text-end text-[14px] font-bold tracking-widest text-ink-subtle select-none"
        >
          ••
        </span>
      ) : showWinner && side.winner && !hasScore ? (
        <span className="flex h-5 items-center rounded bg-success/20 px-2 text-[10px] font-bold uppercase tracking-wider text-success">
          {t("WIN")}
        </span>
      ) : (
        <span
          className={`${isPositionScore ? "w-auto px-1" : "w-9"} shrink-0 text-end text-[${isPositionScore ? "13" : "20"}px] font-bold ${isPositionScore ? "tracking-tight" : "tabular-nums"} ${
            active ? (dim ? "text-ink-muted" : "text-ink") : "text-ink-subtle"
          }`}
        >
          {side.score}
        </span>
      )}
    </div>
  );
}

function Status({ game }: { game: SportsGame }) {
  const t = useT();
  const lang = useUiLanguage();
  // The interface language sets the date and clock format (17:30 in French).
  const locale = lang === "ar" ? "ar-SA" : lang;

  if (game.state === "in") {
    return (
      <span className="flex h-[18px] items-center gap-1 rounded bg-danger px-1.5 text-[10.5px] font-bold uppercase tracking-[0.06em] text-white">
        <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-white" />
        {game.detail || t("Live")}
      </span>
    );
  }

  if (game.state === "post") {
    return (
      <span className="text-[11px] font-semibold uppercase tracking-[0.06em] text-ink-muted">
        {game.detail || t("Final")}
      </span>
    );
  }

  const label = game.startMs ? startLabel(game.startMs, locale, t) : (game.detail || t("Upcoming"));

  return (
    <span className="flex h-[18px] items-center gap-1.5 rounded border border-edge/70 px-1.5 text-[10.5px] font-semibold uppercase tracking-[0.06em] text-ink-subtle">
      <span className="h-1.5 w-1.5 rounded-full bg-ink-subtle/60" />
      {label}
    </span>
  );
}
