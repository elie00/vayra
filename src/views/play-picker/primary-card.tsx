import { Check, Download, ExternalLink, Loader2, Play, Zap } from "lucide-react";
import { Flag } from "@/components/flag";
import { DubSubPill, streamDubSub } from "@/components/dub-sub-pill";
import { CopyLinkButton, resolveStreamLink } from "@/components/player/copy-link-button";
import { FormatBadge, streamBadges } from "@/components/format-badge";
import { HostMatchChip } from "@/components/host-match-chip";
import type { Meta } from "@/lib/cinemeta";
import { useDebridClients } from "@/lib/debrid/registry";
import { useT } from "@/lib/i18n";
import { useSettings } from "@/lib/settings";
import type { ScoredStream } from "@/lib/streams/types";
import { directStreamAvailable } from "@/lib/torrent/stremio-stream";
import type { PlayEpisode } from "@/lib/view";
import { EditionChip } from "./edition-chip";
import { anyStreamCached, confirmationLabel, displayTitle, hasUncachedMarker, streamSummaryParts, torrentFilename } from "./picker-utils";
import { PlayProvenance } from "./play-provenance";
import { hasNativeDesktopUx } from "@/lib/platform";

export function PrimaryCard({
  meta,
  episode,
  stream,
  debrids,
  addonLogo,
  onPlay,
  onCache,
  resolving,
  queued,
  inSession,
  isPreviouslyPlayed = false,
  match = null,
}: {
  meta: Meta;
  episode?: PlayEpisode;
  stream: ScoredStream;
  debrids: ReturnType<typeof useDebridClients>;
  addonLogo: string | null;
  onPlay: () => void;
  onCache: () => void;
  resolving: boolean;
  queued: boolean;
  inSession: boolean;
  isPreviouslyPlayed?: boolean;
  match?: "same" | "close" | null;
}) {
  const t = useT();
  const { settings } = useSettings();
  const cachedDebrids = debrids.filter((d) => stream.cached[d.slug]);
  const libraryDebrids = debrids.filter((d) => stream.inLibrary[d.slug]);
  const cachedDebrid = cachedDebrids[0] ?? null;
  const externalOnly = !stream.url && !stream.infoHash && !!(stream.externalUrl || stream.ytId);
  const link = resolveStreamLink(stream);
  const addonCached = anyStreamCached(stream);
  const isCached =
    (stream.url != null && !stream.infoHash && !hasUncachedMarker(stream)) ||
    cachedDebrid != null ||
    addonCached ||
    isPreviouslyPlayed;
  const queueTarget = debrids.find((d) => d.queueCache);
  const canStream = !isCached && directStreamAvailable(stream);
  const summary = streamSummaryParts(stream);
  const title = displayTitle(stream, meta.name, episode);
  const fname = settings.pickerShowFilename ? torrentFilename(stream) : "";
  const badges = settings.showQualityBadge ? streamBadges(stream) : [];
  const knownLanguages = stream.audioLanguages.filter((l) => l && l.toLowerCase() !== "unknown");
  const titleConfirmation = !episode ? confirmationLabel(meta, stream) : null;
  const landscapeImage = episode?.still || meta.background || null;
  const heroImage = landscapeImage || meta.poster || meta.background || null;
  const isLandscape = Boolean(landscapeImage);

  return (
    <section className="vayra-stage border-[var(--cinema-rule,var(--color-edge-soft))] bg-surface/90 backdrop-blur-xl">
      <div className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-white/10 to-transparent" />

      <div className={`grid gap-7 p-6 sm:p-7 ${isLandscape ? "md:grid-cols-[308px_1fr] items-center" : "sm:grid-cols-[208px_1fr]"}`}>
        <div
          className={`relative overflow-hidden rounded-2xl bg-[#0c141b] shadow-[0_18px_44px_-16px_rgba(0,0,0,0.75)] ring-1 ring-white/12 ${
            isLandscape ? "aspect-video self-center" : "aspect-[2/3]"
          }`}
        >
          {heroImage ? (
            <img
              src={heroImage}
              alt=""
              decoding="async"
              fetchPriority="high"
              className="h-full w-full object-cover"
              draggable={false}
            />
          ) : (
            <div className="h-full w-full bg-gradient-to-br from-canvas to-elevated" />
          )}
          {isLandscape && meta.logo && (
            <>
              <div
                aria-hidden
                className="pointer-events-none absolute inset-x-0 bottom-0 h-1/2 bg-gradient-to-t from-[#0c141b]/82 via-[#0c141b]/35 to-transparent"
              />
              <img
                src={meta.logo}
                alt={meta.name}
                decoding="async"
                className="pointer-events-none absolute bottom-3 start-3.5 max-h-[26%] max-w-[58%] object-contain opacity-70 drop-shadow-[0_4px_18px_rgba(0,0,0,0.7)]"
                draggable={false}
              />
            </>
          )}
          {badges.length > 0 && (
            <>
              <div
                aria-hidden
                className="pointer-events-none absolute inset-x-0 top-0 h-1/3 bg-gradient-to-b from-black/65 via-black/20 to-transparent"
              />
              <div className="absolute end-2 top-2 flex flex-col items-end gap-1 drop-shadow-[0_4px_10px_rgba(0,0,0,0.55)]">
                {badges.map((k) => (
                  <FormatBadge key={k} kind={k} size="sm" />
                ))}
              </div>
            </>
          )}
        </div>

        <div className="flex min-w-0 flex-col justify-between gap-6">
          <div className="flex flex-col gap-4">
            {knownLanguages.length > 0 ? (
              <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                {knownLanguages.slice(0, 6).map((lang) => (
                  <Flag key={lang} language={lang} size="lg" />
                ))}
                {settings.showDubBadge &&
                  (() => {
                    const d = streamDubSub(
                      stream.audioLanguages,
                      /^(kitsu|mal|anilist|anidb|simkl):/.test(meta.id),
                    );
                    return d ? <DubSubPill kind={d} size="md" /> : null;
                  })()}
                {knownLanguages.length > 6 && (
                  <span className="text-[13px] font-semibold tracking-[0.04em] text-ink-subtle">
                    {t("+{count} more", { count: knownLanguages.length - 6 })}
                  </span>
                )}
              </div>
            ) : (
              <span className="inline-flex w-fit items-center gap-1.5 rounded-full border border-edge-soft/70 bg-canvas/60 px-2.5 py-1 text-[11px] font-semibold uppercase tracking-[0.18em] text-ink-subtle">
                {t("Audio not labeled")}
              </span>
            )}
            {titleConfirmation && (
              <p className="text-[12px] font-bold uppercase tracking-[0.28em] text-ink-subtle">
                {titleConfirmation}
              </p>
            )}
            <HostMatchChip match={match} long />
            {hasNativeDesktopUx() && <p className="text-[17px] font-semibold text-ink">{meta.name}<span className="mt-1 block text-[13px] font-normal text-ink-muted">{[stream.resolution, isCached ? t("Available now") : t("Availability to check")].filter(Boolean).join(" · ")}</span></p>}
            <details open={!hasNativeDesktopUx()} className="text-ink-muted">
              <summary className="cursor-pointer py-1.5 text-[12.5px] font-medium text-ink-subtle transition-colors hover:text-ink">
                {t("Technical details")}
              </summary>
              <p className="mt-1.5 break-all rounded-xl border border-edge-soft/65 bg-canvas/55 px-3.5 py-2.5 font-mono text-[12px] leading-relaxed text-ink-muted">
                {title}
              </p>
            </details>
            {!hasNativeDesktopUx() && fname && fname !== title && (
              <p className="break-all font-mono text-[12.5px] leading-relaxed text-ink-subtle/80">
                {fname}
              </p>
            )}

            {summary.length > 0 && (
              <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-[13px] font-semibold uppercase tracking-[0.16em] text-ink-muted">
                {summary.map((part, i) => (
                  <span key={`${part}-${i}`} className="flex items-center gap-3">
                    {i > 0 && <span aria-hidden className="h-1 w-1 rounded-full bg-ink-subtle/40" />}
                    <span>{part}</span>
                  </span>
                ))}
              </div>
            )}

            {(cachedDebrid || addonCached || queued || (debrids.length > 0 && !stream.url) || stream.remux || stream.releaseGroupNormalized || stream.edition) && (
              <div className="flex flex-wrap items-center gap-2.5 pt-0.5">
                {libraryDebrids.length > 0 ? (
                  <span className="inline-flex items-center gap-1.5 text-[12.5px] font-semibold tracking-[0.04em] text-accent">
                    <Zap size={13} fill="currentColor" strokeWidth={0} />
                    {t("In your {debrids} library", { debrids: libraryDebrids.map((d) => d.name).join(" + ") })}
                  </span>
                ) : cachedDebrids.length > 0 ? (
                  <span className="inline-flex items-center gap-1.5 text-[12.5px] font-semibold tracking-[0.04em] text-ink-muted">
                    <Zap size={13} fill="currentColor" strokeWidth={0} />
                    {t("Cached on {debrids}", { debrids: cachedDebrids.map((d) => d.name).join(" + ") })}
                  </span>
                ) : addonCached ? (
                  <span className="inline-flex items-center gap-1.5 text-[12.5px] font-semibold tracking-[0.04em] text-ink-muted">
                    <Zap size={13} fill="currentColor" strokeWidth={0} />
                    {t("Cached")}
                  </span>
                ) : queued ? (
                  <span className="inline-flex items-center gap-1.5 text-[12.5px] font-semibold tracking-[0.04em] text-success">
                    <Check size={13} strokeWidth={2.5} />
                    {t("Queued on {name}", { name: queueTarget?.name ?? t("debrid") })}
                  </span>
                ) : debrids.length > 0 && !stream.url ? (
                  <span className="inline-flex items-center gap-1.5 text-[12.5px] font-medium tracking-[0.04em] text-ink-subtle">
                    <Download size={12} strokeWidth={2.2} />
                    {t("Not cached yet")}
                  </span>
                ) : null}
                {stream.remux && (
                  <span className="inline-flex h-[26px] items-center rounded-full bg-canvas/95 px-2.5 text-[11px] font-extrabold uppercase tracking-[0.2em] text-ink ring-1 ring-edge">
                    REMUX
                  </span>
                )}
                {stream.releaseGroupNormalized && (
                  <span className="inline-flex h-[26px] items-center rounded-full bg-canvas/45 px-2.5 text-[11px] font-bold uppercase tracking-[0.18em] text-ink-muted ring-1 ring-edge-soft">
                    {stream.releaseGroupNormalized}
                  </span>
                )}
                <EditionChip stream={stream} />
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-4">
            {externalOnly ? (
              <button
                type="button"
                onClick={onPlay}
                className="group inline-flex h-11 items-center gap-2.5 rounded-xl border border-edge-soft/85 bg-surface/85 px-6 text-[14px] font-semibold tracking-[-0.01em] text-ink transition-[color,background-color,border-color,transform] duration-150 hover:border-edge hover:bg-elevated active:scale-[0.98]"
              >
                <ExternalLink size={16} strokeWidth={2.1} />
                {t("Open in browser")}
              </button>
            ) : isCached ? (
              <button
                type="button"
                onClick={onPlay}
                disabled={resolving}
                className="group inline-flex h-11 items-center gap-2.5 rounded-full bg-ink px-7 text-[14.5px] font-semibold tracking-[-0.01em] text-canvas shadow-[0_14px_34px_-12px_rgba(0,0,0,0.65)] transition-[opacity,transform] duration-150 hover:opacity-92 focus-visible:ring-2 focus-visible:ring-accent/60 active:scale-[0.98] disabled:cursor-wait disabled:opacity-60"
              >
                {resolving ? (
                  <Loader2 size={18} className="animate-spin" />
                ) : (
                  <Play
                    size={17}
                    fill="currentColor"
                    strokeWidth={0}
                  />
                )}
                {resolving ? t("Connecting") : inSession ? t("Play Together") : t("Play")}
              </button>
            ) : queued ? (
              <button
                type="button"
                disabled
                className="inline-flex h-11 items-center gap-2.5 rounded-xl bg-success/15 px-6 text-[13.5px] font-semibold text-success ring-1 ring-success/35"
              >
                <Check size={16} strokeWidth={2.4} />
                {t("Queued on {name}", { name: queueTarget?.name ?? t("debrid") })}
              </button>
            ) : queueTarget ? (
              <button
                type="button"
                onClick={onCache}
                disabled={resolving}
                className="group inline-flex h-11 items-center gap-2.5 rounded-full border border-accent/55 bg-accent/14 px-6 text-[14px] font-semibold text-ink transition-[background-color,border-color,transform,opacity] duration-150 hover:border-accent/70 hover:bg-accent/20 focus-visible:ring-2 focus-visible:ring-accent/60 active:scale-[0.98] disabled:cursor-wait disabled:opacity-60"
              >
                {resolving ? (
                  <Loader2 size={16} className="animate-spin text-accent" />
                ) : (
                  <Download size={16} strokeWidth={2.2} className="text-accent" />
                )}
                {resolving ? t("Sending to TorBox") : t("Cache on {name}", { name: queueTarget.name })}
              </button>
            ) : canStream ? (
              <button
                type="button"
                onClick={onPlay}
                disabled={resolving}
                className="group inline-flex h-11 items-center gap-2.5 rounded-full bg-ink px-7 text-[14.5px] font-semibold tracking-[-0.01em] text-canvas shadow-[0_14px_34px_-12px_rgba(0,0,0,0.65)] transition-[opacity,transform] duration-150 hover:opacity-92 focus-visible:ring-2 focus-visible:ring-accent/60 active:scale-[0.98] disabled:cursor-wait disabled:opacity-60"
              >
                {resolving ? (
                  <Loader2 size={18} className="animate-spin" />
                ) : (
                  <Play
                    size={17}
                    fill="currentColor"
                    strokeWidth={0}
                  />
                )}
                {resolving ? t("Connecting") : inSession ? t("Stream Together") : t("Stream")}
              </button>
            ) : (
              <button
                type="button"
                disabled
                className="inline-flex h-11 items-center gap-2.5 rounded-full border border-edge-soft/75 bg-canvas/60 px-6 text-[13.5px] font-semibold text-ink-subtle"
              >
                {t("Not cached")}
              </button>
            )}
            <PlayProvenance stream={stream} debrids={debrids} isCached={isCached} addonLogo={addonLogo} />
            {link && (
              <CopyLinkButton
                url={link}
                size={15}
                className="h-9 w-9 rounded-xl border border-edge-soft/75 bg-surface/80"
              />
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
