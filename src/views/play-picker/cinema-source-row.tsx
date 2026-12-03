import {
  ArrowDownToLine,
  ArrowLeftRight,
  AudioLines,
  Captions,
  Check,
  Headphones,
  Loader2,
  Play,
  Sparkles,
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
import { ScoreBreakdown, ScoreInfoButton } from "./stream-badges-line";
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

function formatFormatLine(stream: ScoredStream): string {
  const parts: string[] = [];
  if (stream.remux) parts.push("REMUX");
  else if (stream.source && stream.source !== "Other") parts.push(stream.source);
  if (stream.audio?.codec && stream.audio.codec !== "Other") parts.push(stream.audio.codec);
  if (stream.codec && stream.codec !== "Other" && stream.codec === "AV1") parts.push("AV1");
  return parts.join(" · ");
}

function resolutionLabel(stream: ScoredStream): string {
  if (isRoughSource(stream)) return stream.source;
  const hdr =
    stream.hdrFormat === "DV+HDR10"
      ? "DV"
      : stream.hdrFormat ?? "";
  return hdr ? `${stream.resolution} ${hdr}` : stream.resolution;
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
  const [whyOpen, setWhyOpen] = useState(false);

  const meta = extractReleaseMeta(stream);
  const tracks = extractTrackSummary(stream, settings.preferredLanguages);
  const formatLine = formatFormatLine(stream);
  const resText = resolutionLabel(stream);
  const link = resolveStreamLink(stream);
  const why = explainScore(stream.reasons ?? []);
  const rawDescription = stream.title?.trim() || stream.description?.trim() || "";

  const toggleInspect = async () => {
    const next = !inspectOpen;
    setInspectOpen(next);
    if (!next || probeResult || probing) return;
    setProbing(true);
    const res = await probeStreamTracks(stream, debrids, episodeHint, currentUrlOverride);
    setProbeResult(res);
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

  const surfaceClass =
    failure != null
      ? "border-danger/45 bg-danger/5"
      : isCurrent
        ? "border-ink/45 bg-elevated/90 shadow-[0_6px_24px_-12px_rgba(0,0,0,0.65)]"
        : featured
          ? "border-edge bg-elevated/80 shadow-[0_8px_28px_-14px_rgba(0,0,0,0.65)] hover:bg-elevated"
          : "border-edge-soft/60 bg-elevated/35 hover:border-edge-soft hover:bg-elevated/65";

  return (
    <div className={`group rounded-xl border transition-colors ${surfaceClass}`}>
      {(featured || isCurrent || match || stream.edition) && (
        <div className="flex flex-wrap items-center justify-between gap-2 px-3 pt-2.5">
          <div className="flex flex-wrap items-center gap-2">
            {isCurrent ? (
              <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.14em] text-success">
                <span className="h-1.5 w-1.5 rounded-full bg-success" aria-hidden />
                {t("Current source")}
              </span>
            ) : featured ? (
              <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.14em] text-ink">
                <Sparkles size={11} strokeWidth={2.2} className="text-ink-muted" aria-hidden />
                {t("Best choice")}
              </span>
            ) : null}
            <HostMatchChip match={match} />
            <EditionChip stream={stream} />
          </div>
          {why.length > 0 && (
            <ScoreInfoButton open={whyOpen} onToggle={() => setWhyOpen((v) => !v)} />
          )}
        </div>
      )}

      <div className={`flex items-center gap-2 px-3 ${featured || isCurrent ? "pb-3 pt-2" : "py-2.5"}`}>
        {/* First button inside the row triggers primary pick */}
        <button
          type="button"
          disabled={resolving}
          onClick={onPick}
          className="flex min-w-0 flex-1 flex-col gap-1 rounded-lg text-start focus-visible:outline-none disabled:opacity-65"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-baseline gap-1.5">
              {settings.showQualityBadge && (
                <span
                  className={`shrink-0 text-[13.5px] font-bold tracking-[-0.01em] tabular-nums ${
                    isRoughSource(stream) ? "text-danger" : "text-ink"
                  }`}
                >
                  {resText}
                </span>
              )}
              {formatLine && (
                <span className="truncate text-[12px] text-ink-muted">
                  {formatLine}
                </span>
              )}
            </div>

            <div className="flex shrink-0 items-center gap-1.5 text-[11px] font-medium tabular-nums">
              <span className={`h-1.5 w-1.5 rounded-full ${seederDotClass(meta)}`} aria-hidden />
              {meta.isCached ? (
                <span className="text-success">
                  {t("Instant")}
                  {meta.seeders != null ? ` · ${meta.seeders}` : ""}
                </span>
              ) : meta.seeders != null ? (
                <span className="text-ink-muted">P2P · {meta.seeders}</span>
              ) : (
                <span className="text-ink-subtle">{t("Direct")}</span>
              )}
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
            {meta.sourceLabel && (
              <span className="max-w-[130px] truncate text-ink-subtle">{meta.sourceLabel}</span>
            )}
          </div>
        </button>

        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={() => void toggleInspect()}
            aria-expanded={inspectOpen}
            aria-label={t("Inspect tracks")}
            title={t("Inspect tracks")}
            className={`flex h-8 w-8 items-center justify-center rounded-lg transition-colors ${
              inspectOpen
                ? "bg-ink/15 text-ink ring-1 ring-edge"
                : "text-ink-subtle hover:bg-raised hover:text-ink"
            }`}
          >
            {probing ? (
              <Loader2 size={14} className="animate-spin" aria-hidden />
            ) : (
              <AudioLines size={14} strokeWidth={2.1} aria-hidden />
            )}
          </button>

          {!featured && !isCurrent && why.length > 0 && (
            <ScoreInfoButton open={whyOpen} onToggle={() => setWhyOpen((v) => !v)} />
          )}

          {featured ? (
            <button
              type="button"
              disabled={resolving}
              onClick={onPick}
              className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg bg-ink px-3 text-[12px] font-semibold text-canvas transition-[opacity,transform] hover:opacity-90 active:scale-[0.98] disabled:opacity-60"
            >
              {actionIcon}
              <span>{primaryCtaLabel}</span>
            </button>
          ) : (
            <button
              type="button"
              disabled={resolving}
              onClick={onPick}
              aria-label={primaryCtaLabel}
              title={primaryCtaLabel}
              className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full transition-colors disabled:opacity-60 ${
                isCurrent
                  ? "bg-success/20 text-success ring-1 ring-success/40"
                  : "bg-raised/85 text-ink group-hover:bg-ink group-hover:text-canvas"
              }`}
            >
              {actionIcon}
            </button>
          )}
        </div>
      </div>

      {inspectOpen && (
        <div className="mx-3 mb-3 space-y-1.5 rounded-lg border border-edge-soft/60 bg-canvas/60 px-3 py-2.5 text-[11.5px]">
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

          {meta.releaseName && (
            <p className="break-all font-mono text-[10.5px] leading-relaxed text-ink-subtle">
              {meta.releaseName}
            </p>
          )}
        </div>
      )}

      {settings.fullStreamDescription && rawDescription && (
        <div className="px-3 pb-2.5">
          <p className="whitespace-pre-line rounded-lg bg-canvas/55 px-2.5 py-2 font-mono text-[11px] leading-relaxed text-ink-muted ring-1 ring-edge-soft/50">
            {rawDescription}
          </p>
        </div>
      )}

      {whyOpen && why.length > 0 && (
        <div className="border-t border-edge-soft/40 px-3 pb-2.5 pt-1.5">
          <ScoreBreakdown why={why} />
        </div>
      )}

      {failure != null && (
        <p className="px-3 pb-2.5 text-[12px] font-medium text-danger">
          {failure || t("Unavailable, try another.")}
        </p>
      )}
    </div>
  );
}
