import { ChevronRight, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { HarborLoader } from "@/components/harbor-loader";
import type { Meta } from "@/lib/cinemeta";
import { useDebridClients } from "@/lib/debrid/registry";
import type { PanelCorner } from "@/lib/player-chrome";
import { useSettings } from "@/lib/settings";
import { spoilerMaskFor } from "@/lib/spoilers";
import { hasNativeStreamProxy, registerStreamProxy } from "@/lib/stream-proxy";
import { preflightCheck } from "@/lib/streams/preflight";
import { resolveStream } from "@/lib/streams/resolve";
import type { ScoredStream } from "@/lib/streams/types";
import { useView, type PlayEpisode } from "@/lib/view";
import { downloadSnapshot } from "@/lib/download/downloads-store";
import { completedDownloadFor, validatedDownloadSource } from "@/lib/download/offline-playback";
import { playLocalAware } from "@/lib/local-library/playback";
import { localPlayerSrc } from "@/lib/local-library/player-src";
import { formatPlayerTitleInfo } from "@/lib/player/episode-display";
import { useT } from "@/lib/i18n";
import { EpisodeRow } from "./episode-row";
import { SeasonPicker } from "./season-picker";
import { StreamsView } from "./streams-view";
import { useSeasonBrowser } from "./use-season-browser";

function sameEpisode(a: PlayEpisode, b: PlayEpisode): boolean {
  if (a.kitsuStreamId && b.kitsuStreamId) return a.kitsuStreamId === b.kitsuStreamId;
  return (
    (a.imdbSeason ?? a.season) === (b.imdbSeason ?? b.season) &&
    (a.imdbEpisode ?? a.episode) === (b.imdbEpisode ?? b.episode)
  );
}

export function EpisodePanel({
  open,
  onClose,
  meta,
  currentEpisode,
  corner = "top-right",
  roomGuest = false,
  onHostAdvance,
  watchedFor,
  nextEp,
  onRestart,
}: {
  open: boolean;
  onClose: () => void;
  meta: Meta;
  currentEpisode: PlayEpisode | undefined;
  corner?: PanelCorner;
  roomGuest?: boolean;
  onHostAdvance?: (ep: PlayEpisode) => void;
  watchedFor?: (ep: PlayEpisode) => boolean;
  nextEp?: PlayEpisode | null;
  onRestart?: () => void;
}) {
  const t = useT();
  const { settings, update } = useSettings();
  const { openPicker, replacePlayerSrc } = useView();
  const debrids = useDebridClients();
  const { seasons, season, setSeason, episodes, loading } = useSeasonBrowser(
    meta,
    currentEpisode,
    open,
  );
  const nextSeason = seasons.find((n) => n > season);
  const listRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    listRef.current?.scrollTo({ top: 0 });
  }, [season]);
  const [expandedEp, setExpandedEp] = useState<string | null>(null);
  const [pickingFor, setPickingFor] = useState<PlayEpisode | null>(null);
  const [resolvingFor, setResolvingFor] = useState<PlayEpisode | null>(null);
  useEffect(() => {
    if (!open) {
      setExpandedEp(null);
      setPickingFor(null);
      setResolvingFor(null);
      return;
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.isComposing) return;
      e.preventDefault();
      e.stopPropagation();
      onClose();
    };
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, [open, onClose]);
  const manualMode = !settings.instantPlay;
  const handlePlay = (ep: PlayEpisode) => {
    if (roomGuest) return;
    const streamFlow = () => {
      if (manualMode) {
        setPickingFor(ep);
      } else {
        onClose();
        openPicker(meta, ep, { autoPlay: true });
      }
    };
    const runLocalAware = () => {
      playLocalAware({
        meta,
        episode: ep,
        mode: settings.localPlaybackMode,
        source: "manual",
        playLocal: (e, o) => {
          onClose();
          replacePlayerSrc({ ...localPlayerSrc(e), startFromZero: o?.fromStart });
        },
        playStream: streamFlow,
        setMode: (m) => update({ localPlaybackMode: m }),
      });
    };
    const dl = completedDownloadFor(downloadSnapshot(), meta.id, ep);
    if (dl) {
      void validatedDownloadSource(dl, meta, ep)
        .then((nextSrc) => {
          if (nextSrc) {
            onClose();
            replacePlayerSrc(nextSrc);
          } else {
            runLocalAware();
          }
        })
        .catch(() => {
          runLocalAware();
        });
      return;
    }
    runLocalAware();
  };
  const handlePickStream = async (stream: ScoredStream) => {
    if (!pickingFor || roomGuest) return;
    if (!stream.url && stream.externalUrl) return;
    const ep = pickingFor;
    setResolvingFor(ep);
    try {
      const hint = {
        season: ep.season ?? null,
        episode: ep.episode ?? null,
        absolute: ep.absoluteEpisode ?? null,
      };
      const r = await resolveStream(stream, debrids, new AbortController().signal, true, false, hint);
      if (!r.ok) {
        setResolvingFor(null);
        return;
      }
      let playUrl = r.data.url;
      if (
        hasNativeStreamProxy() &&
        r.data.headers &&
        Object.keys(r.data.headers).length > 0
      ) {
        try {
          const proxied = await registerStreamProxy(r.data.url, r.data.headers);
          playUrl = proxied.url;
        } catch {
          setResolvingFor(null);
          return;
        }
      }
      const skipPreflight = r.via === "p2p" || r.via === "direct";
      const preflight = skipPreflight
        ? ({ ok: true } as const)
        : await preflightCheck(playUrl).catch(() => ({ ok: true } as const));
      if (!preflight.ok && preflight.reason === "stub") {
        setResolvingFor(null);
        return;
      }
      onHostAdvance?.(ep);
      replacePlayerSrc({
        meta,
        episode: ep,
        url: playUrl,
        ...formatPlayerTitleInfo(meta.name, undefined, ep),
        notWebReady: r.data.notWebReady ?? (!stream.url && !!stream.infoHash),
        subtitles: r.data.subtitles ?? [],
        headers: r.data.headers,
        streamRef: {
          infoHash: stream.infoHash ?? null,
          fileIdx: r.data.fileIdx ?? stream.fileIdx ?? null,
          addonId: stream.addonId ?? null,
          title: stream.title ?? null,
          parsedTitle: stream.parsedTitle ?? null,
          resolution: stream.resolution ?? null,
          source: stream.source ?? null,
          size: r.data.filesize ?? stream.size ?? null,
        },
      });
      onClose();
    } catch {
      setResolvingFor(null);
    }
  };
  return (
    <div
      aria-hidden={!open}
      className={`${open ? "pointer-events-auto" : "pointer-events-none"} absolute inset-0 z-30 overflow-hidden`}
    >
      {resolvingFor && (
        <div className="pointer-events-auto absolute inset-0 z-50 flex flex-col items-center justify-center gap-4 bg-black/82 backdrop-blur-md animate-in fade-in duration-150">
          <HarborLoader size="md" caption={t("Connecting")} />
          <p className="text-[13px] text-white/75">
            {t("Loading {label}", {
              label: `S${resolvingFor.imdbSeason ?? resolvingFor.season} · E${String(resolvingFor.imdbEpisode ?? resolvingFor.episode).padStart(2, "0")}${
                resolvingFor.name ? ` · ${resolvingFor.name}` : ""
              }`,
            })}
          </p>
        </div>
      )}
      <button
        aria-label={t("Dismiss episode panel")}
        onClick={onClose}
        tabIndex={open ? 0 : -1}
        className={`absolute inset-0 cursor-default bg-black/35 transition-opacity duration-300 ${
          open ? "opacity-100" : "opacity-0"
        }`}
      />
      <aside
        role="dialog"
        aria-label={t("Up next")}
        className={`absolute top-0 flex h-full w-full max-w-[440px] flex-col bg-[var(--cinema-drawer-tint,linear-gradient(180deg,rgba(24,43,62,0.94)_0%,rgba(21,38,54,0.95)_24%,rgba(17,31,44,0.96)_54%,rgba(14,24,35,0.97)_78%,rgba(12,20,27,0.98)_100%))] text-white backdrop-blur-2xl transition-[transform,opacity,visibility] duration-300 ease-out ${
          corner === "top-left" || corner === "bottom-left" ? "left-0" : "right-0"
        } ${
          open
            ? "visible opacity-100 translate-x-0"
            : corner === "top-left" || corner === "bottom-left"
              ? "invisible opacity-0 pointer-events-none -translate-x-full"
              : "invisible opacity-0 pointer-events-none translate-x-full"
        }`}
      >
        <span
          aria-hidden="true"
          data-episode-drawer-feather=""
          className={`pointer-events-none absolute inset-y-0 w-16 transition-opacity duration-200 ${
            open ? "opacity-100" : "opacity-0"
          } ${
            corner === "top-left" || corner === "bottom-left"
              ? "left-full bg-gradient-to-r from-[#111f2c]/78 via-[#111f2c]/32 to-transparent"
              : "right-full bg-gradient-to-l from-[#111f2c]/78 via-[#111f2c]/32 to-transparent"
          }`}
        />
        {pickingFor ? (
          <StreamsView
            meta={meta}
            episode={pickingFor}
            onBack={() => setPickingFor(null)}
            onClose={onClose}
            onPick={handlePickStream}
          />
        ) : (
          <>
            <header className="flex items-center justify-between gap-3 px-6 pb-4 pt-7">
              <div>
                <p className="text-[10.5px] font-semibold uppercase tracking-[0.32em] text-white/55">
                  {t("Up Next")}
                </p>
                <h2 className="mt-1 font-display text-[22px] font-semibold leading-tight text-white">
                  {meta.name}
                </h2>
              </div>
              <button
                aria-label={t("Close")}
                onClick={onClose}
                className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-white/[0.08] text-white/75 transition-colors hover:bg-white/[0.14] hover:text-white"
              >
                <X size={18} strokeWidth={2.2} />
              </button>
            </header>
            <div className="flex items-center justify-between gap-3 px-6 pb-3">
              {currentEpisode ? (
                <p className="min-w-0 truncate text-[12.5px] text-white/55">
                  {t("Now playing: {label}", {
                    label: `S${currentEpisode.imdbSeason ?? currentEpisode.season} · E${String(currentEpisode.imdbEpisode ?? currentEpisode.episode).padStart(2, "0")}${
                      currentEpisode.name ? ` · ${currentEpisode.name}` : ""
                    }`,
                  })}
                </p>
              ) : (
                <span />
              )}
              {seasons.length > 1 && (
                <SeasonPicker seasons={seasons} active={season} onChange={setSeason} />
              )}
            </div>
            <div ref={listRef} className="flex-1 overflow-y-auto px-4 pb-8 pt-2">
              {loading && episodes.length === 0 && (
                <div className="flex items-center justify-center py-16">
                  <HarborLoader size="sm" />
                </div>
              )}
              {!loading && episodes.length === 0 && (
                <p className="px-2 py-10 text-center text-[13.5px] text-white/65">
                  {t("No episodes found for this season.")}
                </p>
              )}
              {episodes.length > 0 && (
                <div className="flex flex-col gap-3">
                  {episodes.map((ep) => {
                    const key = `${ep.season}:${ep.episode}`;
                    const isCurrent = !!currentEpisode && sameEpisode(ep, currentEpisode);
                    const isNextUp = !!nextEp && sameEpisode(ep, nextEp);
                    return (
                      <EpisodeRow
                        key={key}
                        episode={ep}
                        expanded={expandedEp === key}
                        onToggle={() => setExpandedEp((cur) => (cur === key ? null : key))}
                        onPlay={() => {
                          if (isCurrent) {
                            if (roomGuest) return;
                            onRestart?.();
                            onClose();
                          } else {
                            handlePlay(ep);
                          }
                        }}
                        isCurrent={isCurrent}
                        watched={watchedFor?.(ep) ?? false}
                        spoiler={spoilerMaskFor(settings, {
                          watched: isCurrent || (watchedFor?.(ep) ?? false),
                          isNextUp,
                        })}
                      />
                    );
                  })}
                </div>
              )}
              {!loading && nextSeason !== undefined && (
                <button
                  onClick={() => setSeason(nextSeason)}
                  className="mt-3 flex w-full items-center justify-center gap-1.5 rounded-2xl bg-white/[0.08] px-4 py-3.5 text-[13.5px] font-semibold text-white ring-1 ring-white/12 transition-colors hover:bg-white/[0.14]"
                >
                  {t("Season {n}", { n: nextSeason })}
                  <ChevronRight size={16} strokeWidth={2.4} />
                </button>
              )}
            </div>
            <footer className="bg-gradient-to-t from-[#080f16]/95 via-[#080f16]/65 to-transparent px-6 py-4 text-[12px] text-white/55">
              {manualMode
                ? t("Manual mode: clicking Play opens the source picker here.")
                : t("Instant Play: clicking Play queues the next stream automatically.")}
            </footer>
          </>
        )}
      </aside>
    </div>
  );
}
