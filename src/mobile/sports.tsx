import { useEffect, useState, type ReactNode } from "react";
import { Eye, EyeOff, Settings2 } from "lucide-react";
import { useT, useUiLanguage } from "@/lib/i18n";
import {
  getLeagueLabel,
  liveCount,
  LEAGUES,
  type SportsGame,
  type SportsSide,
} from "@/lib/sports/espn";
import { fmtClock } from "@/views/live/live-home/now-format";
import { SportsCustomizeModal } from "@/views/live/live-home/sports/sports-customize-modal";
import { haptic } from "./haptics";

// Mobile-first Sports room (Apple Sports card model). Rendered from `SportsHome`
// in src/views/sports.tsx when isMobileTauri(); useSports keeps polling (12s +
// visibilitychange) in the original component and its already-computed values
// arrive as props — the branch happens at render, so the hook is untouched.
//
// Single column: scrollable league chips ("All" + the user's pinned leagues,
// each with its logo) + a customize gear that reuses SportsCustomizeModal, then
// match cards grouped by state (Live → Upcoming → Finals). Tapping a card calls
// onSelect(game) → openMatchDetail, exactly like the desktop SportsCard.
//
// Usage (inside SportsHome, right before the desktop return):
//   if (isMobileTauri())
//     return (
//       <MobileSports
//         games={games}
//         selected={sportsLeague}
//         onLeague={pickLeague}
//         selectedLeagues={userSportsLeagues}
//         onLeaguesChange={saveSportsLeagues}
//         onSelect={openMatchDetail}
//       />
//     );
export function MobileSports({
  games,
  selected,
  onLeague,
  selectedLeagues,
  onLeaguesChange,
  onSelect,
  hideScores = false,
  onToggleHideScores,
}: {
  games: SportsGame[];
  selected: string;
  onLeague: (key: string) => void;
  selectedLeagues: string[];
  onLeaguesChange: (keys: string[]) => void;
  onSelect: (g: SportsGame) => void;
  hideScores?: boolean;
  onToggleHideScores?: () => void;
}) {
  const t = useT();
  useUiLanguage();
  const [showCustomize, setShowCustomize] = useState(false);

  const liveGames = games.filter((g) => g.state === "in");
  const upcoming = games
    .filter((g) => g.state === "pre")
    .slice()
    .sort((a, b) => a.startMs - b.startMs);
  const finals = games.filter((g) => g.state === "post");
  const liveN = liveCount(games);

  const chipLeagues = LEAGUES.filter((l) => selectedLeagues.includes(l.key));

  return (
    <main className="flex-1 overflow-y-auto px-4 pt-[calc(5rem+var(--harbor-status-bar,1.75rem))] pb-[calc(5rem+var(--vayra-safe-bottom))]">
      <div className="flex flex-col gap-6 pt-2">
        {/* League chips (horizontal scroll) + customize gear (pinned) */}
        <div className="flex items-center gap-2">
          <div className="flex flex-1 gap-2 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
            <LeagueChip active={selected === "all"} label={t("All")} onClick={() => onLeague("all")} />
            {chipLeagues.map((l) => (
              <LeagueChip
                key={l.key}
                active={selected === l.key}
                label={getLeagueLabel(l)}
                logo={l.logo}
                onClick={() => onLeague(l.key)}
              />
            ))}
          </div>
          {onToggleHideScores && (
            <button
              type="button"
              onClick={() => {
                haptic("tick");
                onToggleHideScores();
              }}
              aria-pressed={hideScores}
              aria-label={hideScores ? t("Show scores") : t("Hide scores")}
              className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-full border transition-colors ${
                hideScores
                  ? "border-accent/45 bg-accent/16 text-ink"
                  : "border-edge-soft/60 bg-elevated text-ink-muted active:text-ink"
              }`}
            >
              {hideScores ? <EyeOff size={16} /> : <Eye size={16} />}
            </button>
          )}
          <button
            type="button"
            onClick={() => setShowCustomize(true)}
            aria-label={t("sports.customize")}
            className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full border border-edge-soft/60 bg-elevated text-ink-muted transition-colors active:text-ink"
          >
            <Settings2 size={16} />
          </button>
        </div>

        {games.length === 0 ? (
          <div className="flex flex-col items-center justify-center gap-1.5 py-24 text-center">
            <p className="type-callout font-semibold text-ink">{t("No games")}</p>
            <p className="type-footnote text-ink-subtle">{t("No live or upcoming games right now.")}</p>
          </div>
        ) : (
          <div className="flex flex-col gap-7">
            {liveGames.length > 0 && (
              <Section
                heading={t("Live")}
                pill={
                  <span className="flex h-[18px] items-center gap-1 rounded bg-danger px-1.5 type-micro font-bold tracking-[0.06em] text-white">
                    <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-white" />
                    {t("{n} LIVE", { n: liveN })}
                  </span>
                }
              >
                {liveGames.map((g) => (
                  <MatchCard key={g.id} game={g} onSelect={onSelect} hideScores={hideScores} />
                ))}
              </Section>
            )}
            {upcoming.length > 0 && (
              <Section heading={t("Upcoming")}>
                {upcoming.map((g) => (
                  <MatchCard key={g.id} game={g} onSelect={onSelect} hideScores={hideScores} />
                ))}
              </Section>
            )}
            {finals.length > 0 && (
              <Section heading={t("Finals")}>
                {finals.map((g) => (
                  <MatchCard key={g.id} game={g} onSelect={onSelect} hideScores={hideScores} />
                ))}
              </Section>
            )}
          </div>
        )}
      </div>

      {showCustomize && (
        <SportsCustomizeModal
          selected={selectedLeagues}
          onSave={onLeaguesChange}
          onClose={() => setShowCustomize(false)}
        />
      )}
    </main>
  );
}

function Section({
  heading,
  pill,
  children,
}: {
  heading: string;
  pill?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="flex flex-col gap-3">
      <div className="flex items-center gap-2.5 ps-1">
        <h2 className="type-caption font-semibold uppercase tracking-[0.18em] text-ink-subtle">
          {heading}
        </h2>
        {pill}
      </div>
      <div className="flex flex-col gap-2.5">{children}</div>
    </section>
  );
}

function MatchCard({
  game,
  onSelect,
  hideScores = false,
}: {
  game: SportsGame;
  onSelect: (g: SportsGame) => void;
  hideScores?: boolean;
}) {
  const t = useT();
  const [revealed, setRevealed] = useState(false);
  useEffect(() => {
    setRevealed(false);
  }, [game.id, hideScores]);
  const live = game.state === "in";
  const post = game.state === "post";
  const pre = game.state === "pre";
  const masked = hideScores && !revealed && !pre;

  const hasScores =
    (!!game.home.score && game.home.score !== "0") || (!!game.away.score && game.away.score !== "0");
  const hasWinner = game.home.winner || game.away.winner;
  const winIndicator = !masked && post && !hasScores && hasWinner;

  return (
    <div className="relative">
      <button
        type="button"
        onClick={() => onSelect(game)}
        className={`relative w-full overflow-hidden rounded-2xl border p-4 text-start transition-transform active:scale-[0.985] ${
          live
            ? "border-danger/30 bg-gradient-to-r from-danger/[0.08] to-transparent"
            : "border-edge-soft/55 bg-elevated/50"
        }`}
      >
        {live && <span className="absolute inset-y-0 start-0 w-1 bg-danger" />}

        <div className={`mb-3 flex items-center justify-between gap-2 ${hideScores && !pre ? "pe-10" : ""}`}>
          <StatusBadge game={game} />
          <span className="shrink-0 type-micro font-semibold uppercase tracking-[0.08em] text-ink-subtle">
            {game.league}
          </span>
        </div>

        {pre ? (
          <div className="flex items-center gap-3">
            <div className="flex min-w-0 flex-1 flex-col gap-2.5">
              <TeamRow side={game.away} post={post} dim={false} showScore={false} winIndicator={false} />
              <TeamRow side={game.home} post={post} dim={false} showScore={false} winIndicator={false} />
            </div>
            <StartTime ms={game.startMs} detail={game.detail} />
          </div>
        ) : (
          <div className="flex flex-col gap-2.5">
            <TeamRow
              side={game.away}
              post={post}
              dim={!masked && post && hasWinner && !game.away.winner}
              showScore
              winIndicator={winIndicator}
              masked={masked}
            />
            <TeamRow
              side={game.home}
              post={post}
              dim={!masked && post && hasWinner && !game.home.winner}
              showScore
              winIndicator={winIndicator}
              masked={masked}
            />
          </div>
        )}
      </button>
      {hideScores && !pre && (
        <button
          type="button"
          aria-label={revealed ? t("Hide scores") : t("Reveal score")}
          onClick={() => {
            haptic("tick");
            setRevealed((r) => !r);
          }}
          className="absolute end-3 top-3 z-10 flex h-8 w-8 items-center justify-center rounded-full border border-edge-soft/60 bg-surface/90 text-ink-muted active:text-ink"
        >
          {revealed ? <EyeOff size={14} /> : <Eye size={14} />}
        </button>
      )}
    </div>
  );
}

function TeamRow({
  side,
  post,
  dim,
  showScore,
  winIndicator,
  masked = false,
}: {
  side: SportsSide;
  post: boolean;
  dim: boolean;
  showScore: boolean;
  winIndicator: boolean;
  masked?: boolean;
}) {
  const t = useT();
  const winner = post && side.winner;
  return (
    <div className="flex items-center gap-3">
      <TeamLogo src={side.logo} />
      <div className="flex min-w-0 flex-1 flex-col leading-tight">
        <span
          className={`truncate type-callout font-bold uppercase tracking-[0.01em] ${
            dim ? "text-ink-subtle" : "text-ink"
          }`}
        >
          {side.abbr || side.name}
        </span>
        {side.name && side.name !== side.abbr && (
          <span className={`truncate type-caption ${dim ? "text-ink-subtle/70" : "text-ink-muted"}`}>
            {side.name}
          </span>
        )}
      </div>
      {showScore &&
        (masked ? (
          <span
            data-score-masked="true"
            aria-label={t("Score hidden")}
            className="shrink-0 text-end type-callout font-bold tracking-widest text-ink-subtle select-none"
          >
            ••
          </span>
        ) : (
          <Score value={side.score} dim={dim} winner={winner} winIndicator={winIndicator} />
        ))}
    </div>
  );
}

function Score({
  value,
  dim,
  winner,
  winIndicator,
}: {
  value: string;
  dim: boolean;
  winner: boolean;
  winIndicator: boolean;
}) {
  const t = useT();
  const hasScore = !!value && value !== "";
  const isPosition = hasScore && /^\d+(st|nd|rd|th)$/.test(value);

  if (winIndicator && winner && !hasScore) {
    return (
      <span className="flex h-6 shrink-0 items-center rounded bg-success/20 px-2 type-micro font-bold uppercase tracking-wider text-success">
        {t("WIN")}
      </span>
    );
  }

  return (
    <span
      className={`shrink-0 text-end tabular-nums ${
        isPosition ? "type-body font-bold" : "type-display leading-none"
      } ${winner ? "font-black" : "font-bold"} ${dim ? "text-ink-subtle" : "text-ink"}`}
    >
      {hasScore ? value : "0"}
    </span>
  );
}

function StartTime({ ms, detail }: { ms: number; detail: string }) {
  const t = useT();
  const lang = useUiLanguage();
  // The interface language sets the date and clock format (17:30 in French).
  const locale = lang === "ar" ? "ar-SA" : lang;

  if (!ms || isNaN(ms)) {
    return (
      <span className="shrink-0 type-footnote font-medium text-ink-subtle">{detail || t("TBD")}</span>
    );
  }

  const d = new Date(ms);
  const now = new Date();
  const today = d.toDateString() === now.toDateString();
  const dateStr = today
    ? t("Today")
    : d.toLocaleDateString(locale, { weekday: "short", month: "short", day: "numeric" });

  return (
    <div className="flex shrink-0 flex-col items-end leading-tight">
      <span className="type-micro font-medium uppercase tracking-wide text-ink-subtle">{dateStr}</span>
      <span className="type-title-2 font-bold tabular-nums text-ink">{fmtClock(ms)}</span>
    </div>
  );
}

function StatusBadge({ game }: { game: SportsGame }) {
  const t = useT();

  if (game.state === "in") {
    return (
      <span className="flex h-[18px] items-center gap-1 rounded bg-danger px-1.5 type-micro font-bold uppercase tracking-[0.06em] text-white">
        <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-white" />
        {game.detail || t("Live")}
      </span>
    );
  }

  if (game.state === "post") {
    return (
      <span className="type-micro font-semibold uppercase tracking-[0.06em] text-ink-muted">
        {game.detail || t("Final")}
      </span>
    );
  }

  return (
    <span className="flex h-[18px] items-center gap-1.5 rounded border border-edge-soft/60 px-1.5 type-micro font-semibold uppercase tracking-[0.06em] text-ink-subtle">
      <span className="h-1.5 w-1.5 rounded-full bg-ink-subtle/60" />
      {t("Upcoming")}
    </span>
  );
}

function TeamLogo({ src }: { src: string }) {
  const [err, setErr] = useState(false);
  if (!src || err) return <span className="h-7 w-7 shrink-0 rounded-full bg-canvas/60" />;
  return (
    <img
      src={src}
      alt=""
      draggable={false}
      loading="lazy"
      onError={() => setErr(true)}
      className="h-7 w-7 shrink-0 object-contain"
    />
  );
}

function LeagueChip({
  active,
  label,
  logo,
  onClick,
}: {
  active: boolean;
  label: string;
  logo?: string;
  onClick: () => void;
}) {
  const [err, setErr] = useState(false);
  return (
    <button
      type="button"
      onClick={() => {
        haptic("tick");
        onClick();
      }}
      aria-pressed={active}
      className={`flex h-11 shrink-0 items-center gap-1.5 rounded-full border ps-2 pe-4 type-footnote font-medium transition-colors active:scale-95 ${
        active
          ? "border-accent/45 bg-accent/16 text-ink ring-1 ring-inset ring-accent/35 font-semibold"
          : "border-edge-soft/60 bg-elevated text-ink-muted"
      }`}
    >
      {logo && !err ? (
        <img
          src={logo}
          alt=""
          draggable={false}
          onError={() => setErr(true)}
          className="h-6 w-6 shrink-0 object-contain"
        />
      ) : (
        <span className="w-1" />
      )}
      <span className="truncate">{label}</span>
    </button>
  );
}
