import {
  AlertTriangle,
  ArrowDownToLine,
  ArrowLeftRight,
  AudioLines,
  Captions,
  Check,
  Headphones,
  Loader2,
  Play,
  Zap,
} from "lucide-react";
import { useState } from "react";
import { HostMatchChip } from "@/components/host-match-chip";
import { CopyLinkButton, resolveStreamLink } from "@/components/player/copy-link-button";
import type { DebridStore } from "@/lib/debrid/types";
import { useT } from "@/lib/i18n";
import { useSettings } from "@/lib/settings";
import {
  formatAudioTrack,
  formatSubtitleTrack,
  getCachedProbedTracks,
  probeStreamTracks,
  type ProbeResult,
} from "@/lib/streams/probe-tracks";
import { explainScore } from "@/lib/streams/score-reasons";
import type { ScoredStream } from "@/lib/streams/types";
import { EditionChip } from "./edition-chip";
import { isRoughSource } from "./picker-utils";
import { deriveSpeedTier } from "./smart-picks";
import { ScoreBreakdown } from "./stream-badges-line";
import {
  extractReleaseMeta,
  extractTrackSummary,
  type ReleaseMeta,
} from "./stream-presentation";

function seederDotClass(meta: ReleaseMeta): string {
  if (meta.isCached) return "bg-success";
  if (meta.seederHealth === "good") return "bg-success";
  if (meta.seederHealth === "ok") return "bg-amber-400";
  return "bg-danger";
}

const PREMIUM_AUDIO_CODECS = new Set(["Atmos", "TrueHD", "DTS-HD", "DTS:X"]);

function premiumTags(stream: ScoredStream): string[] {
  const tags: string[] = [];
  if (stream.remux) tags.push("REMUX");
  if (stream.audio?.codec && PREMIUM_AUDIO_CODECS.has(stream.audio.codec)) {
    tags.push(stream.audio.codec);
  }
  return tags;
}

function resolutionParts(stream: ScoredStream): { main: string; hdr: string | null } {
  if (isRoughSource(stream)) return { main: stream.source, hdr: null };
  const hdr =
    stream.hdrFormat === "DV+HDR10"
      ? "DV"
      : stream.hdrFormat || null;
  return { main: stream.resolution || stream.source || "", hdr };
}

export function CinemaSourceRow({
  stream,
  mode = "play",
  featured = false,
  isCurrent = false,
  resolving = false,
  failure = null,
  match = null,
  debrids = [],
  episodeHint,
  currentUrlOverride,
  intentLabel,
  backups,
  onPick,
}: {
  stream: ScoredStream;
  mode?: "play" | "download" | "switch";
  featured?: boolean;
  isCurrent?: boolean;
  resolving?: boolean;
  failure?: string | null;
  match?: "same" | "close" | null;
  debrids?: DebridStore[];
  episodeHint?: { season?: number | null; episode?: number | null; absolute?: number | null };
  currentUrlOverride?: string;
  intentLabel?: string;
  backups?: ScoredStream[];
  onPick: () => void;
}) {
  const t = useT();
  const { settings } = useSettings();
  const [inspectOpen, setInspectOpen] = useState(false);
  const [probing, setProbing] = useState(false);
  const [probeResult, setProbeResult] = useState<ProbeResult | null>(() => {
    const cached = getCachedProbedTracks(stream);
    return cached ? { ok: true, tracks: cached } : null;
  });

  const meta = extractReleaseMeta(stream);
  const speedTier = deriveSpeedTier(meta);
  const speedBadge = (() => {
    const title = meta.seeders != null ? t("{n} seeders", { n: meta.seeders }) : undefined;
    if (speedTier === "instant") {
      return (
        <span
          title={title}
          className={
            featured
              ? "inline-flex items-center gap-1 rounded-full bg-success/12 px-2 py-0.5 font-semibold text-success ring-1 ring-success/25"
              : "inline-flex items-center gap-1.5 text-success"
          }
        >
          {featured ? (
            <Zap size={10} fill="currentColor" strokeWidth={0} aria-hidden />
          ) : (
            <span className="h-1.5 w-1.5 rounded-full bg-success" aria-hidden />
          )}
          <span>{t("Instant")}</span>
        </span>
      );
    }
    if (speedTier === "fast" || speedTier === "steady" || speedTier === "slow") {
      const label =
        speedTier === "fast"
          ? t("Fast speed")
          : speedTier === "steady"
            ? t("Steady speed")
            : t("Slow speed");
      return (
        <span title={title} className="inline-flex items-center gap-1.5 text-ink-muted">
          <span className={`h-1.5 w-1.5 rounded-full ${seederDotClass(meta)}`} aria-hidden />
          <span>{label}</span>
        </span>
      );
    }
    return <span className="text-ink-subtle">{t("Direct")}</span>;
  })();
  const tracks = extractTrackSummary(
    stream,
    settings.preferredLanguages,
    settings.uiLanguage,
  );
  const tags = premiumTags(stream);
  const res = resolutionParts(stream);
  const resText = res.hdr ? `${res.main} ${res.hdr}` : res.main;
  const link = resolveStreamLink(stream);
  const why = explainScore(stream.reasons ?? []);
  const rawDescription = stream.title?.trim() || stream.description?.trim() || "";

  const toggleInspect = async () => {
    const next = !inspectOpen;
    setInspectOpen(next);
    if (!next || probeResult || probing) return;
    setProbing(true);
    const resProbe = await probeStreamTracks(stream, debrids, episodeHint, currentUrlOverride);
    setProbeResult(resProbe);
    setProbing(false);
  };

  const actionIcon = resolving ? (
    <Loader2 size={14} className="animate-spin" aria-hidden />
  ) : isCurrent ? (
    <Check size={14} strokeWidth={2.5} aria-hidden />
  ) : mode === "download" ? (
    <ArrowDownToLine size={14} strokeWidth={2.3} aria-hidden />
  ) : mode === "switch" ? (
    <ArrowLeftRight size={13} strokeWidth={2.2} aria-hidden />
  ) : (
    <Play size={12} fill="currentColor" strokeWidth={0} className="ml-0.5" aria-hidden />
  );

  const primaryCtaLabel = isCurrent
    ? t("Playing")
    : mode === "download"
      ? t("Download")
      : mode === "switch"
        ? t("Switch")
        : t("Play");

  const inspectButton = (hero: boolean) => (
    <button
      type="button"
      onClick={() => void toggleInspect()}
      aria-expanded={inspectOpen}
      aria-label={t("Inspect tracks")}
      title={t("Inspect tracks")}
      className={`flex shrink-0 items-center justify-center transition-colors ${
        hero ? "h-10 w-10 rounded-xl border" : "h-8 w-8 rounded-lg"
      } ${
        inspectOpen
          ? hero
            ? "border-accent/50 bg-accent/16 text-ink"
            : "bg-accent/16 text-ink ring-1 ring-accent/35"
          : hero
            ? "border-[var(--cinema-rule,var(--color-edge-soft))] bg-surface/65 text-ink-muted hover:border-edge hover:bg-elevated hover:text-ink"
            : "text-ink-subtle hover:bg-raised hover:text-ink"
      }`}
    >
      {probing ? (
        <Loader2 size={14} className="animate-spin" aria-hidden />
      ) : (
        <AudioLines size={14} strokeWidth={2.1} aria-hidden />
      )}
    </button>
  );

  const detailsPanel = inspectOpen && (
    <div
      className={`space-y-2 rounded-lg border border-[var(--cinema-rule,var(--color-edge-soft))] bg-canvas/60 px-3 py-2.5 text-[11.5px] ${
        featured ? "mt-3" : "mx-3 mb-3"
      }`}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="font-semibold text-ink">{t("Track inspector")}</span>
        {link && <CopyLinkButton url={link} size={13} />}
      </div>

      {probing ? (
        <div className="flex items-center gap-2 text-ink-muted">
          <Loader2 size={12} className="animate-spin" aria-hidden />
          <span>{t("Analyzing audio & subtitle tracks…")}</span>
        </div>
      ) : probeResult?.ok ? (
        <div className="space-y-1 text-ink-muted">
          <div>
            <span className="font-medium text-ink">{t("Audio")}: </span>
            {probeResult.tracks.audio.length > 0
              ? probeResult.tracks.audio.map(formatAudioTrack).join(" · ")
              : t("None detected")}
          </div>
          <div>
            <span className="font-medium text-ink">{t("Subtitles")}: </span>
            {probeResult.tracks.subtitles.length > 0
              ? probeResult.tracks.subtitles.slice(0, 6).map(formatSubtitleTrack).join(" · ") +
                (probeResult.tracks.subtitles.length > 6
                  ? ` (+${probeResult.tracks.subtitles.length - 6})`
                  : "")
              : t("None embedded (OpenSubtitles available)")}
          </div>
        </div>
      ) : (
        <p className="text-ink-muted">
          {probeResult?.reason === "p2p-unprobed"
            ? t("Exact tracks load on Debrid cache or playback start.")
            : probeResult?.detail || t("Could not inspect tracks before playback.")}
        </p>
      )}

      {why.length > 0 && (
        <div className="border-t border-edge-soft/45 pt-2">
          <ScoreBreakdown why={why} />
        </div>
      )}

      {meta.sourceLabel && (
        <p className="text-[11px] text-ink-subtle">{meta.sourceLabel}</p>
      )}

      {meta.seeders != null && (
        <p className="text-[11px] text-ink-muted">{t("{n} seeders", { n: meta.seeders })}</p>
      )}

      {backups && backups.length > 0 && (
        <p className="text-[11px] text-ink-muted">
          {t("{n} backup mirrors available", { n: backups.length })}
        </p>
      )}

      {meta.releaseName && (
        <p className="break-all font-mono text-[10.5px] leading-relaxed text-ink-subtle">
          {meta.releaseName}
        </p>
      )}

      {settings.fullStreamDescription && rawDescription && (
        <p className="whitespace-pre-line rounded-lg bg-canvas/70 px-2.5 py-2 font-mono text-[10.5px] leading-relaxed text-ink-muted ring-1 ring-edge-soft/50">
          {rawDescription}
        </p>
      )}
    </div>
  );

  if (featured) {
    const heroBadges = [...(res.hdr ? [res.hdr] : []), ...tags];
    return (
      <div
        className={`group rounded-2xl border p-4 transition-colors ${
          failure != null
            ? "border-danger/45 bg-danger/5"
            : isCurrent
              ? "border-success/45 bg-elevated/90 shadow-[0_14px_34px_-18px_rgba(0,0,0,0.85)]"
              : "border-accent/60 bg-accent/10 shadow-[0_18px_42px_-20px_rgba(0,0,0,0.45)] ring-1 ring-inset ring-accent/25"
        }`}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            {isCurrent ? (
              <span className="inline-flex items-center gap-1.5 rounded-full bg-success/12 px-2.5 py-0.5 text-[10.5px] font-semibold uppercase tracking-[0.14em] text-success ring-1 ring-success/25">
                <span className="h-1.5 w-1.5 rounded-full bg-success" aria-hidden />
                {t("Current source")}
              </span>
            ) : (
              <span className="inline-flex items-center rounded-full bg-accent px-2.5 py-0.5 text-[10.5px] font-bold uppercase tracking-[0.14em] text-canvas">
                {t("Best choice")}
              </span>
            )}
            {intentLabel && (
              <span className="inline-flex items-center rounded-full bg-canvas/55 px-2 py-0.5 text-[10.5px] font-semibold text-ink-muted ring-1 ring-edge-soft/65">
                {intentLabel}
              </span>
            )}
            <HostMatchChip match={match} />
            <EditionChip stream={stream} />
            {isRoughSource(stream) && (
              <span className="inline-flex items-center gap-1 rounded-full border border-danger/35 bg-danger/12 px-2 py-0.5 text-[10.5px] font-semibold text-danger">
                <AlertTriangle size={10} strokeWidth={2.3} aria-hidden />
                {t("Unverified source")}
              </span>
            )}
          </div>

          <div className="flex shrink-0 items-center text-[11px] font-medium tabular-nums">
            {speedBadge}
          </div>
        </div>

        {/* First button inside the row triggers primary pick */}
        <button
          type="button"
          disabled={resolving}
          onClick={onPick}
          className="mt-3 flex w-full flex-col gap-2 rounded-lg text-start focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60 disabled:opacity-65"
        >
          <div className="flex flex-wrap items-baseline gap-2">
            <span
              className={`font-display text-[22px] font-semibold leading-none tracking-[-0.02em] tabular-nums ${
                isRoughSource(stream) ? "text-danger" : "text-ink"
              }`}
            >
              {res.main}
            </span>
            {heroBadges.map((badge) => (
              <span
                key={badge}
                className="inline-flex items-center rounded-md bg-canvas/55 px-1.5 py-0.5 text-[11px] font-semibold tracking-[0.02em] text-ink ring-1 ring-edge-soft/75"
              >
                {badge}
              </span>
            ))}
          </div>

          {(tracks.audioDisplay || tracks.subtitleDisplay || meta.sizeLabel) && (
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[12.5px] text-ink-muted">
              {tracks.audioDisplay && (
                <span
                  className={`inline-flex items-center gap-1.5 ${
                    tracks.matchesPreferred ? "font-medium text-ink" : "text-ink-muted"
                  }`}
                >
                  <Headphones size={12} strokeWidth={2.2} className="shrink-0 text-ink-subtle" aria-hidden />
                  <span>{tracks.audioDisplay}</span>
                </span>
              )}
              {tracks.subtitleDisplay && (
                <span className="inline-flex items-center gap-1 text-ink-muted">
                  <Captions size={12} strokeWidth={2.2} className="shrink-0 text-ink-subtle" aria-hidden />
                  <span>{tracks.subtitleDisplay}</span>
                </span>
              )}
              {meta.sizeLabel && (
                <span className="tabular-nums text-ink-muted">{meta.sizeLabel}</span>
              )}
            </div>
          )}
        </button>

        <div className="mt-3.5 flex items-center gap-2">
          <button
            type="button"
            disabled={resolving}
            onClick={onPick}
            className="inline-flex h-10 flex-1 items-center justify-center gap-2 rounded-xl bg-ink px-4 text-[13px] font-semibold text-canvas shadow-[0_8px_22px_-12px_rgba(0,0,0,0.75)] transition-[opacity,transform] duration-150 hover:opacity-92 focus-visible:ring-2 focus-visible:ring-accent/60 active:scale-[0.98] disabled:opacity-60"
          >
            {actionIcon}
            <span>{primaryCtaLabel}</span>
          </button>
          {inspectButton(true)}
        </div>

        {detailsPanel}

        {failure != null && (
          <p className="mt-2.5 text-[12px] font-medium text-danger">
            {failure || t("Unavailable, try another.")}
          </p>
        )}
      </div>
    );
  }

  const rough = isRoughSource(stream);
  const hasTopBadge = Boolean(isCurrent || match || stream.edition || rough || intentLabel);
  const surfaceClass =
    failure != null
      ? "border-danger/45 bg-danger/5"
      : rough
        ? "border-danger/35 bg-danger/[0.03] hover:border-danger/50 hover:bg-danger/[0.06]"
        : isCurrent
          ? "border-accent/60 bg-accent/10 shadow-[0_6px_24px_-12px_rgba(0,0,0,0.45)]"
          : "border-[var(--cinema-rule,var(--color-edge-soft))] bg-elevated/30 hover:border-edge-soft hover:bg-elevated/60";

  return (
    <div className={`group rounded-xl border transition-colors ${surfaceClass}`}>
      {hasTopBadge && (
        <div className="flex flex-wrap items-center gap-2 px-3 pt-2">
          {intentLabel && (
            <span className="inline-flex items-center rounded-full bg-accent/14 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-[0.1em] text-accent">
              {intentLabel}
            </span>
          )}
          {isCurrent && (
            <span className="inline-flex items-center gap-1.5 text-[10.5px] font-semibold uppercase tracking-[0.14em] text-success">
              <span className="h-1.5 w-1.5 rounded-full bg-success" aria-hidden />
              {t("Current source")}
            </span>
          )}
          <HostMatchChip match={match} />
          <EditionChip stream={stream} />
          {rough && (
            <span className="inline-flex items-center gap-1 rounded-full border border-danger/35 bg-danger/10 px-2 py-0.5 text-[10px] font-semibold text-danger">
              <AlertTriangle size={10} strokeWidth={2.3} aria-hidden />
              {t("Unverified source")}
            </span>
          )}
        </div>
      )}

      <div className={`flex items-center gap-2 px-3 ${hasTopBadge ? "pb-2.5 pt-1.5" : "py-2.5"}`}>
        {/* First button inside the row triggers primary pick */}
        <button
          type="button"
          disabled={resolving}
          onClick={onPick}
          className="flex min-w-0 flex-1 flex-col gap-0.5 rounded-lg text-start focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60 disabled:opacity-65"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-baseline gap-1.5">
              <span
                className={`shrink-0 text-[13px] font-semibold tracking-[-0.01em] tabular-nums ${
                  isRoughSource(stream) ? "text-danger" : "text-ink"
                }`}
              >
                {resText}
              </span>
              {tags.length > 0 && (
                <span className="truncate text-[11px] font-medium text-ink-muted">
                  {tags.join(" · ")}
                </span>
              )}
            </div>

            <div className="flex shrink-0 items-center text-[11px] font-medium tabular-nums">
              {speedBadge}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[11.5px] text-ink-muted">
            {tracks.audioDisplay && (
              <span
                className={`inline-flex items-center gap-1 ${
                  tracks.matchesPreferred ? "font-medium text-ink" : "text-ink-muted"
                }`}
              >
                <Headphones size={11} strokeWidth={2.2} className="shrink-0 text-ink-subtle" aria-hidden />
                <span>{tracks.audioDisplay}</span>
              </span>
            )}
            {tracks.subtitleDisplay && (
              <span className="inline-flex items-center gap-1 text-ink-muted">
                <Captions size={11} strokeWidth={2.2} className="shrink-0 text-ink-subtle" aria-hidden />
                <span>{tracks.subtitleDisplay}</span>
              </span>
            )}
            {meta.sizeLabel && (
              <span className="tabular-nums text-ink">{meta.sizeLabel}</span>
            )}
          </div>
        </button>

        <div className="flex shrink-0 items-center gap-1">
          {inspectButton(false)}

          <button
            type="button"
            disabled={resolving}
            onClick={onPick}
            aria-label={primaryCtaLabel}
            title={primaryCtaLabel}
            className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full transition-colors focus-visible:ring-2 focus-visible:ring-accent/60 disabled:opacity-60 ${
              isCurrent
                ? "bg-success/20 text-success ring-1 ring-success/40"
                : "bg-raised/85 text-ink group-hover:bg-accent group-hover:text-canvas"
            }`}
          >
            {actionIcon}
          </button>
        </div>
      </div>

      {detailsPanel}

      {failure != null && (
        <p className="px-3 pb-2.5 text-[12px] font-medium text-danger">
          {failure || t("Unavailable, try another.")}
        </p>
      )}
    </div>
  );
}
