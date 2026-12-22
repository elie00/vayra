import { useFocusTrap } from "@/lib/use-focus-trap";
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowUp, Download, Loader2, RefreshCw, X } from "lucide-react";
import { useT } from "@/lib/i18n";
import { resolveAddonLogo } from "@/components/addon-logo";
import { torrentEngineStatus } from "@/lib/torrent/local-engine";
import { useAuth } from "@/lib/auth";
import type { Meta } from "@/lib/cinemeta";
import { useDebridClients } from "@/lib/debrid/registry";
import { useTogether } from "@/lib/together/provider";
import { buildMatchScores, matchBadge, MATCH_CLOSE } from "@/lib/together/source-match";
import { HostSourceBanner } from "@/components/host-source-banner";
import { consumeRecentStubEvent } from "@/lib/dead-streams";
import { peekCachedLogo, resolveLogo } from "@/lib/logo";
import { readPlayback, readLastSeriesPlayback, streamMatchesEntry, streamMatchesSource } from "@/lib/playback-history";
import { readSeasonLock } from "@/lib/season-lock";
import { useSettings } from "@/lib/settings";
import type { ScoredStream, Tier } from "@/lib/streams/types";
import { isAddonRanked } from "@/lib/streams/addon-detect";

import { useScrollMemory, useView, type PickerIntent, type PlayEpisode, type PlayerSrc } from "@/lib/view";
import { prefetchSegments } from "@/lib/skip-intro";

import { useWindowFullscreen } from "@/lib/use-window-fullscreen";
import { AutoPlayTransition } from "./play-picker/auto-play-transition";
import { BackdropLayer } from "./play-picker/backdrop-layer";
import { CinematicLoader } from "./play-picker/cinematic-loader";
import { CachedFilterPill, LanguageFilterPill } from "./play-picker/filter-pills";
import { PickerEmptyLadder } from "./play-picker/picker-empty-ladder";
import {
  hasCachedMarker,
  hasUncachedMarker,
  isEngineWarmingError,
  normalizeLangCode,
  orderByAddonNative,
  streamMatchesLangs,
} from "./play-picker/picker-utils";
import { PrimaryCard } from "./play-picker/primary-card";
import { SourceDiagnostic } from "./play-picker/source-diagnostic";
import { CachedTip } from "./play-picker/cached-tip";
import { TierStrip } from "./play-picker/tier-strip";
import { usePickHandler } from "./play-picker/use-pick-handler";
import { useActiveKid } from "@/lib/profiles";
import { useAutoCandidates } from "./play-picker/use-auto-candidates";
import { useAutoFire } from "./play-picker/use-auto-fire";
import { useRoomInvite } from "./play-picker/use-room-invite";
import { useAddons } from "./play-picker/use-addons";
import { useImdbId } from "./play-picker/use-imdb-id";
import { usePipelineResult } from "./play-picker/use-pipeline-result";
import { useStreamIds } from "./play-picker/use-stream-ids";
import { findLocalEpisodeByIds, findLocalMovie } from "@/lib/local-library";
import { localPlayerSrc } from "@/lib/local-library/player-src";
import { isMacDesktop, isMobileTauri, isWeb } from "@/lib/platform";
import { currentPlatformCapabilities } from "@/lib/platform-capabilities";
import { useDownloads } from "@/lib/download/downloads-store";
import { completedDownloadFor, playableDownload } from "@/lib/download/offline-playback";
import { LocalStreamCard } from "./play-picker/local-stream-card";
import type { SeasonDownloadProgress } from "@/lib/download/season-download";
import { shouldRevealLiteSourceFallback } from "@/lib/lite/runtime-settings";

const AutoExhaustedModal = lazy(() =>
  import("./play-picker/auto-exhausted-modal").then((m) => ({ default: m.AutoExhaustedModal })),
);
const DebridDownModal = lazy(() =>
  import("./play-picker/debrid-down-modal").then((m) => ({ default: m.DebridDownModal })),
);
const P2pConfirmModal = lazy(() =>
  import("./play-picker/p2p-confirm-modal").then((m) => ({ default: m.P2pConfirmModal })),
);
const NoSourcesConfiguredModal = lazy(() =>
  import("./play-picker/no-sources-modal").then((m) => ({ default: m.NoSourcesConfiguredModal })),
);
const StremioLayout = lazy(() =>
  import("./play-picker/stremio-layout").then((m) => ({ default: m.StremioLayout })),
);
const SourceDrawer = lazy(() =>
  import("./play-picker/source-drawer").then((m) => ({ default: m.SourceDrawer })),
);
const SubtitleSelectStep = lazy(() =>
  import("./play-picker/subtitle-select-step").then((m) => ({ default: m.SubtitleSelectStep })),
);
const SeasonDownloadOverlay = lazy(() =>
  import("./play-picker/season-download-overlay").then((m) => ({ default: m.SeasonDownloadOverlay })),
);
const MobilePlayPicker = lazy(() =>
  import("@/mobile/play-picker").then((m) => ({ default: m.MobilePlayPicker })),
);

const TIER_ORDER: Tier[] = ["4K_DV", "4K_HDR", "4K", "1080p_HDR", "1080p", "720p", "SD", "ROUGH"];

export function PlayPicker({
  meta,
  episode,
  autoPlay,
  attempt,
  intent,
  resume,
  handoffSec,
  seasonEpisodes,
}: {
  meta: Meta;
  episode?: PlayEpisode;
  autoPlay?: boolean;
  attempt?: number;
  intent?: PickerIntent;
  resume?: boolean;
  handoffSec?: number;
  seasonEpisodes?: PlayEpisode[];
}) {
  const t = useT();
  const isSeasonDownload = intent === "download-season";
  const isDownload = intent === "download" || isSeasonDownload;
  const { openPlayer, openSettings, exitPickerToDetail, openDownloads, stackKinds } = useView();
  const detailBehind = stackKinds.length >= 2 && stackKinds[stackKinds.length - 2] === "meta";
  const backToDetail = () => {
    exitPickerToDetail(meta);
  };
  const { settings, update } = useSettings();
  const fs = useWindowFullscreen();
  const { authKey } = useAuth();
  const debrids = useDebridClients();
  const { snapshot: roomSnapshot, sendInvite, claimHost, wasInvitedTo, clientId, hostSource, roomGuestPick, lastInviteProto } = useTogether();
  const inSession = roomSnapshot.state === "joined";
  const downloads = useDownloads();
  const completedDownload = completedDownloadFor(downloads, meta.id, episode);
  const [offlineState, setOfflineState] = useState<"checking" | "stream" | "opened">(() =>
    currentPlatformCapabilities().nativeDownloads &&
    (autoPlay || (typeof navigator !== "undefined" && navigator.onLine === false)) &&
    !isDownload &&
    !inSession &&
    !attempt &&
    completedDownload
      ? "checking"
      : "stream",
  );
  const [isOnline, setIsOnline] = useState(() =>
    typeof navigator === "undefined" ? true : navigator.onLine !== false,
  );
  useEffect(() => {
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    return () => {
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
    };
  }, []);
  const [idRetry, setIdRetry] = useState(0);
  const resolvedImdb = useImdbId(meta, settings.tmdbKey, idRetry);
  useEffect(() => {
    prefetchSegments(meta, episode);
  }, [meta, episode]);
  const imdbId = resolvedImdb.id;
  const streamIds = useStreamIds(meta, episode, imdbId, resolvedImdb.kitsuId);
  const localMatch = useMemo(() => {
    const m = meta.id.match(/^tmdb:(?:movie|tv):(\d+)$/);
    const tmdbId = m ? parseInt(m[1], 10) : null;
    if (tmdbId == null && !imdbId) return null;
    return episode
      ? findLocalEpisodeByIds(episode.season, episode.episode, tmdbId, imdbId)
      : findLocalMovie(tmdbId, imdbId);
  }, [meta.id, imdbId, episode]);
  const { addons } = useAddons(authKey, settings);
  const [seasonLogo, setSeasonLogo] = useState<string | undefined>(() =>
    peekCachedLogo(settings.tmdbKey, meta, { preferOwn: true }),
  );
  useEffect(() => {
    if (!/^(kitsu|mal|anilist|anidb):/.test(meta.id)) return;
    const seed = peekCachedLogo(settings.tmdbKey, meta, { preferOwn: true });
    if (seed) setSeasonLogo(seed);
    let cancelled = false;
    resolveLogo(settings.tmdbKey, meta, { preferOwn: true })
      .then((u) => {
        if (!cancelled && u) setSeasonLogo(u);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [meta, settings.tmdbKey]);
  const metaForDisplay = useMemo(
    () => (seasonLogo ? { ...meta, logo: seasonLogo } : meta),
    [meta, seasonLogo],
  );
  const [resolving, setResolving] = useState<{ stream: ScoredStream } | null>(null);
  // Each source that failed in this picker, with the reason to show on its row.
  const [failedStreams, setFailedStreams] = useState<Map<ScoredStream, string>>(new Map());
  const [selectedTier, setSelectedTier] = useState<Tier | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [strictMode, setStrictMode] = useState(settings.streamFilterLevel === "strict");
  const [forceShowAll, setForceShowAll] = useState(false);
  const filterDisabled = settings.streamFilterLevel === "off" || forceShowAll || isDownload;
  const {
    result,
    loading,
    pipelineDone,
    firstResultAt,
    autoSettleReady,
    resolveError,
    addonProgress,
    refresh: refreshPipeline,
    setAutoSettleReady,
    setResolveError,
  } = usePipelineResult({
    meta,
    episode,
    imdbId,
    streamIds,
    idsSettled: resolvedImdb.settled,
    addons,
    debrids,
    settings,
    strictMode,
    filterDisabled,
  });
  const refresh = useCallback(() => {
    if (!streamIds?.length) setIdRetry((n) => n + 1);
    refreshPipeline();
  }, [streamIds, refreshPipeline]);
  const baseLangs = useMemo(() => settings.preferredLanguages ?? [], [settings.preferredLanguages]);
  const isAnimeMetaId = /^(kitsu|mal|anilist|anidb):/.test(meta.id);
  const isAnimeRequest = useMemo(
    () => isAnimeMetaId || (streamIds ?? []).some((id) => /^(kitsu|mal|anilist|anidb):/.test(id)),
    [isAnimeMetaId, streamIds],
  );
  const preferredLangs = useMemo(() => {
    const codes = settings.preferredAudioLangs ?? [];
    const animeAdd = isAnimeRequest ? ["Japanese"] : [];
    const all = [...baseLangs, ...codes, ...animeAdd];
    const seen = new Set<string>();
    const out: string[] = [];
    for (const lang of all) {
      const code = normalizeLangCode(lang);
      if (!isAnimeRequest && code === "ja") continue;
      if (seen.has(code)) continue;
      seen.add(code);
      out.push(lang);
    }
    return out;
  }, [baseLangs, settings.preferredAudioLangs, isAnimeRequest]);
  const [langFilter, setLangFilter] = useState(
    settings.requirePreferredLanguage === true && baseLangs.length > 0,
  );
  const [cachedOnly, setCachedOnly] = useState(false);
  const sourceDialog = useRef<HTMLElement | null>(null);

  const { inviteKey, canInvite, inviteSentRef, hostSourceForMedia, expectHostSource } = useRoomInvite({
    meta,
    episode,
    inSession,
    roomSnapshot,
    clientId,
    hostSource,
    lastInviteProto,
    wasInvitedTo,
    claimHost,
    sendInvite,
  });

  useEffect(() => {
    setStrictMode(settings.streamFilterLevel === "strict");
    setForceShowAll(false);
  }, [meta.id, episode?.season, episode?.episode, settings.streamFilterLevel]);

  const hostMatch = useMemo(
    () => (hostSourceForMedia && result ? buildMatchScores(result.picker.all, hostSourceForMedia) : null),
    [result, hostSourceForMedia],
  );
  const matchFor = useCallback(
    (s: ScoredStream) => (hostMatch ? matchBadge(hostMatch.get(s)) : null),
    [hostMatch],
  );

  const isCached = useCallback(
    (s: ScoredStream) =>
      (s.url != null && !s.infoHash && !hasUncachedMarker(s)) ||
      debrids.some((d) => s.cached[d.slug] === true || s.inLibrary[d.slug] === true) ||
      hasCachedMarker(s),
    [debrids],
  );
  const hasStrongAddon = useMemo(
    () => (addons ?? []).some((a) => /mediafusion|comet/i.test(a.manifest?.name ?? "")),
    [addons],
  );
  const isTorrentioStream = useCallback(
    (s: ScoredStream) => /torrentio/i.test(s.addonName ?? ""),
    [],
  );

  const filteredPicker = useMemo(() => {
    if (!result) return null;
    let all = result.picker.all;
    if (langFilter && preferredLangs.length > 0) {
      const langFiltered = all.filter((s) => streamMatchesLangs(s, preferredLangs));
      if (langFiltered.length > 0) all = langFiltered;
    }
    if (cachedOnly && debrids.length > 0) {
      const cached = all.filter(isCached);
      if (cached.length > 0) all = cached;
    }
    const cachedFirst = all.slice().sort((a, b) => (isCached(b) ? 1 : 0) - (isCached(a) ? 1 : 0));
    const ranked = hostMatch
      ? cachedFirst.slice().sort((a, b) => (hostMatch.get(b) ?? 0) - (hostMatch.get(a) ?? 0))
      : cachedFirst;
    const byTier: Partial<Record<Tier, ScoredStream>> = {};
    for (const s of ranked) if (!byTier[s.tier]) byTier[s.tier] = s;
    const hostBest =
      hostMatch && ranked.length > 0 && (hostMatch.get(ranked[0]) ?? 0) >= MATCH_CLOSE
        ? ranked[0]
        : null;
    const primaryCandidates = [hostBest, result.picker.primary, ...ranked].filter(
      (s): s is ScoredStream => s != null && all.includes(s),
    );
    const primary = primaryCandidates[0] ?? null;
    return { primary, byTier, all };
  }, [result, langFilter, preferredLangs, cachedOnly, debrids.length, isCached, hostMatch]);

  const anyAddonRanked = useMemo(
    () => (addons ?? []).some((a) => isAddonRanked(a)),
    [addons],
  );
  const addonOrderMode = settings.streamSort === "addon" || anyAddonRanked;
  const displayStreams = useMemo(() => {
    const all = filteredPicker?.all ?? [];
    const base = addonOrderMode && result ? orderByAddonNative(all, result.raw.addon, addons) : all;
    const ranked = hostMatch
      ? base.slice().sort((a, b) => (hostMatch.get(b) ?? 0) - (hostMatch.get(a) ?? 0))
      : base;
    // A season download re-targets one torrent per episode, so only multi-episode
    // torrents qualify: a single-file release has nothing else to pull from.
    if (!isSeasonDownload) return ranked;
    return ranked.filter((s) => s.seasonPack && !!s.infoHash);
  }, [filteredPicker, addonOrderMode, result, addons, hostMatch, isSeasonDownload]);

  const langHiddenCount = useMemo(() => {
    if (!result || preferredLangs.length === 0) return 0;
    return result.picker.all.filter((s) => !streamMatchesLangs(s, preferredLangs)).length;
  }, [result, preferredLangs]);

  const uncachedHiddenCount = useMemo(() => {
    if (!result || debrids.length === 0) return 0;
    return result.picker.all.filter((s) => !isCached(s)).length;
  }, [result, debrids.length, isCached]);

  const populatedTiers = useMemo(
    () => TIER_ORDER.filter((t) => filteredPicker?.byTier[t]),
    [filteredPicker],
  );

  useEffect(() => {
    if (!filteredPicker?.primary) return;
    setSelectedTier((s) => s ?? filteredPicker.primary!.tier);
  }, [filteredPicker]);

  const previousPlayback = useMemo(
  () =>
    settings.rememberLastStream
      ? readPlayback(meta.id, episode?.season, episode?.episode)
      : null,
  [meta.id, episode?.season, episode?.episode, settings.rememberLastStream],
  );

  const seasonLock = settings.seasonSourceLock && meta.type === "series" && !isAnimeMetaId;
  const seasonLockEntry = useMemo(
    () => (seasonLock ? readSeasonLock(meta.id, episode?.season ?? null) : null),
    [seasonLock, meta.id, episode?.season],
  );
  const lastSeriesSource = useMemo(
    () =>
      seasonLockEntry ??
      (settings.keepSourceNextEpisode && !!autoPlay && meta.type === "series"
        ? readLastSeriesPlayback(meta.id)
        : null),
    [seasonLockEntry, meta.id, meta.type, settings.keepSourceNextEpisode, autoPlay],
  );

  const kidProfile = useActiveKid();
  const p2pAutoConsent = settings.p2pAutoConsent || !!kidProfile;
  const autoCandidates = useAutoCandidates({
    filteredPicker,
    previousPlayback,
    sourceEntry: lastSeriesSource,
    isCached,
    addons,
    hasStrongAddon,
    isTorrentioStream,
    preferredLangs,
    hostSource: hostSourceForMedia,
    prefer1080: !!kidProfile,
    preferPacks: seasonLock,
    season: !isAnimeMetaId ? episode?.season ?? null : null,
    episode: !isAnimeMetaId ? episode?.episode ?? null : null,
    p2pAutoConsent,
  });

  const autoFiredRef = useRef(false);
  const mainRef = useRef<HTMLDivElement>(null);
  const [autoAttemptIdx, setAutoAttemptIdx] = useState(0);
  const [autoExhausted, setAutoExhausted] = useState(false);
  const [autoCancelled, setAutoCancelled] = useState(false);
  const isLiveLikeContent =
    !!meta.type && !["movie", "series", "anime"].includes(String(meta.type).toLowerCase());
  const autoActive =
    offlineState === "stream" &&
    !!((autoPlay && !isLiveLikeContent) || wasInvitedTo(inviteKey)) &&
    !autoCancelled &&
    !autoExhausted &&
    !isDownload &&
    !roomGuestPick;
  useEffect(() => {
    if (!autoActive) return;
    const timer = window.setTimeout(() => setAutoCancelled(true), 45_000);
    return () => window.clearTimeout(timer);
  }, [autoActive]);

  const previousMatch: ScoredStream | null = useMemo(() => {
    if (!filteredPicker || !previousPlayback) return null;
    const m = filteredPicker.all.find((s) => streamMatchesEntry(s, previousPlayback)) ?? null;
    if (!m || isAnimeMetaId || !episode) return m;
    if (m.episode != null && m.episode !== episode.episode) return null;
    if (m.episode != null && m.season != null && episode.season != null && m.season !== episode.season) return null;
    return m;
  }, [filteredPicker, previousPlayback, episode, isAnimeMetaId]);

  const sameSourceMatch: ScoredStream | null = useMemo(() => {
    if (!filteredPicker || !lastSeriesSource || previousMatch) return null;
    return filteredPicker.all.find((s) => streamMatchesSource(s, lastSeriesSource)) ?? null;
  }, [filteredPicker, lastSeriesSource, previousMatch]);

  const currentPick: ScoredStream | null = useMemo(() => {
    if (!filteredPicker) return null;
    if (selectedTier && filteredPicker.byTier[selectedTier]) {
    return filteredPicker.byTier[selectedTier]!;
  }
    if (previousMatch) return previousMatch;
    if (sameSourceMatch) return sameSourceMatch;   
    return filteredPicker.primary;
  }, [filteredPicker, selectedTier, previousMatch, sameSourceMatch]);

  const [pendingPreselect, setPendingPreselect] = useState<PlayerSrc | null>(null);
  const openPlayerGated = useCallback(
    (source: PlayerSrc) => {
      const s = handoffSec == null ? source : { ...source, handoffSec };
      const applicable =
        settings.subtitlePreselect &&
        !isDownload &&
        !inSession &&
        !s.autoFired &&
        !s.isLive &&
        !s.meta.id?.startsWith("iptv:") &&
        (s.meta.type === "movie" || s.meta.type === "series" || s.meta.type === "anime");
      if (!applicable) {
        openPlayer(s);
        return;
      }
      setResolving(null);
      setPendingPreselect(s);
    },
    [settings.subtitlePreselect, isDownload, inSession, openPlayer, handoffSec],
  );

  const [seasonProgress, setSeasonProgress] = useState<SeasonDownloadProgress | null>(null);
  useEffect(() => {
    if (offlineState !== "checking") return;
    if (!completedDownload) { setOfflineState("stream"); return; }
    let alive = true;
    const timeout = window.setTimeout(() => { if (alive) { alive = false; setOfflineState("stream"); } }, 5000);
    void playableDownload(downloads, meta, episode).then((src) => {
      if (!alive) return;
      window.clearTimeout(timeout);
      setOfflineState(src ? "opened" : "stream");
      if (src) openPlayerGated(src);
    });
    return () => { alive = false; window.clearTimeout(timeout); };
  }, [offlineState, completedDownload, downloads, meta, episode, openPlayerGated]);

  const { onPlay, onCache, queuedHash, debridDown, resetDebridDown, abortResolve, p2pConfirm, confirmP2p, cancelP2p } = usePickHandler({
    meta: metaForDisplay,
    imdbId,
    imdbIdVerified: resolvedImdb.verified,
    episode,
    attempt,
    resume,
    debrids,
    isCached,
    seasonLock,
    p2pAutoConsent,
    inSession,
    canInvite,
    inviteSentRef,
    sendInvite,
    claimHost,
    openPlayer: openPlayerGated,
    intent,
    onDownloadStarted: openDownloads,
    seasonEpisodes,
    onSeasonProgress: setSeasonProgress,
    autoActive,
    autoAttemptIdx,
    autoCandidatesLength: autoCandidates.length,
    autoCandidates,
    autoFiredRef,
    setAutoAttemptIdx,
    setAutoExhausted,
    setFailedStreams,
    setResolveError,
    setResolving,
  });

  const playManually = useCallback(
    (s: ScoredStream) => {
      setAutoCancelled(true);
      onPlay(s);
    },
    [onPlay],
  );

  const rememberedInstant =
    !!previousMatch && (isCached(previousMatch) || !!previousMatch.url || p2pAutoConsent);
  const rememberedFiredRef = useRef(false);
  const rememberedHandledFirst =
    offlineState === "stream" &&
    !!previousMatch &&
    settings.rememberLastStream &&
    !!resume &&
    !wasInvitedTo(inviteKey) &&
    !isDownload &&
    !roomGuestPick &&
    !inSession &&
    rememberedInstant &&
    (attempt ?? 0) === 0;
  useEffect(() => {
    if (rememberedFiredRef.current || !rememberedHandledFirst || !previousMatch) return;
    rememberedFiredRef.current = true;
    onPlay(previousMatch, true, false, true);
  }, [rememberedHandledFirst, previousMatch, onPlay]);

  useAutoFire({
    autoActive,
    rememberedHandledFirst: rememberedHandledFirst && autoAttemptIdx === 0,
    attempt,
    autoCandidates,
    resolving,
    autoAttemptIdx,
    autoSettleReady,
    pipelineDone,
    firstResultAt,
    isCached,
    p2pAutoConsent,
    preferredLangs,
    hasStrongAddon,
    isTorrentioStream,
    expectHostSource,
    hostSource: hostSourceForMedia,
    season: !isAnimeMetaId ? episode?.season ?? null : null,
    episode: !isAnimeMetaId ? episode?.episode ?? null : null,
    autoFiredRef,
    setAutoSettleReady,
    setAutoCancelled,
    onPlay,
  });

  const allCount = filteredPicker?.all.length ?? 0;
  const rawCount =
    (result?.raw.addon.length ?? 0) +
    (result?.raw.library.length ?? 0);
  const addonCount = useMemo(() => {
    if (!filteredPicker) return 0;
    return new Set(filteredPicker.all.map((s) => s.addonId)).size;
  }, [filteredPicker]);
  const addonLogoMap = useMemo(() => {
    const m = new Map<string, string | null>();
    for (const a of addons ?? []) m.set(a.manifest.id, resolveAddonLogo(a.manifest.logo, a.transportUrl));
    return m;
  }, [addons]);
  const lookupLogo = (id: string): string | null => addonLogoMap.get(id) ?? null;
  const usedAddons = useMemo(() => {
    if (!filteredPicker) return [];
    const seen = new Map<string, { id: string; name: string; logo: string | null }>();
    for (const s of filteredPicker.all) {
      if (seen.has(s.addonId)) continue;
      seen.set(s.addonId, { id: s.addonId, name: s.addonName, logo: addonLogoMap.get(s.addonId) ?? null });
    }
    return [...seen.values()];
  }, [filteredPicker, addonLogoMap]);
  const backdropSrc = episode?.still || meta.background || meta.poster;

  const [maxWaitElapsed, setMaxWaitElapsed] = useState(false);
  useEffect(() => {
    setMaxWaitElapsed(false);
    const timer = window.setTimeout(() => setMaxWaitElapsed(true), 30_000);
    return () => window.clearTimeout(timer);
  }, [streamIds]);
  // Stream-capable addons that haven't returned yet: discovery is genuinely ongoing.
  const stillDiscovering = useMemo(() => {
    if (pipelineDone || !addons || addons.length === 0) return false;
    const returned = new Set(filteredPicker?.all.map((s) => s.addonId) ?? []);
    return addons.some((a) => {
      const id = a.manifest?.id;
      if (!id || returned.has(id)) return false;
      return (a.manifest?.resources ?? []).some((r) =>
        typeof r === "string" ? r === "stream" : r.name === "stream",
      );
    });
  }, [pipelineDone, addons, filteredPicker]);
  // The 30s cutoff stops the blocking spinner, but must NOT freeze out late addons:
  // while discovery is still ongoing, keep accepting/appending late results instead of
  // declaring a terminal state. Late streams re-derive into filteredPicker and rank in.
  const noUsableStreamIds =
    resolvedImdb.settled && (!streamIds || streamIds.length === 0) && addons !== null;
  const addonsSettled =
    (resolvedImdb.settled && (pipelineDone || noUsableStreamIds)) ||
    (maxWaitElapsed && !stillDiscovering);

  const [stubBanner, setStubBanner] = useState<string | null>(null);
  useEffect(() => {
    const ev = consumeRecentStubEvent(8000);
    if (!ev) return;
    setStubBanner(
      "Last source wasn't actually cached on your debrid yet. Pick another from the list.",
    );
    const timer = window.setTimeout(() => setStubBanner(null), 6000);
    return () => window.clearTimeout(timer);
  }, [streamIds]);
  useEffect(() => {
    if (!autoPlay || !resolvedImdb.settled || autoExhausted || autoCancelled) return;
    if (noUsableStreamIds) {
      setAutoCancelled(true);
      return;
    }
    if (pipelineDone && autoCandidates.length === 0) {
      if (shouldRevealLiteSourceFallback(isWeb(), allCount, autoCandidates.length)) {
        setAutoCancelled(true);
      } else {
        setAutoExhausted(true);
      }
    }
  }, [
    autoPlay,
    resolvedImdb.settled,
    noUsableStreamIds,
    pipelineDone,
    autoCandidates.length,
    autoExhausted,
    autoCancelled,
    allCount,
  ]);

  const engineWarming = isEngineWarmingError(resolveError);
  useEffect(() => {
    if (!engineWarming) return;
    let alive = true;
    const clear = () => {
      if (alive) setResolveError(null);
    };
    const poll = async () => {
      const status = await torrentEngineStatus();
      if (status?.ready) clear();
    };
    void poll();
    const id = window.setInterval(() => void poll(), 1500);
    const cap = window.setTimeout(clear, 20000);
    return () => {
      alive = false;
      window.clearInterval(id);
      window.clearTimeout(cap);
    };
  }, [engineWarming, setResolveError]);

  const showAutoTransition =
    !resolveError &&
    !isDownload &&
    ((autoActive &&
      (!resolvedImdb.settled || streamIds === null || loading || !pipelineDone || autoCandidates.length > 0)) ||
      resolving != null);

  const pickerScrollKey = useMemo(() => {
    const attemptKey = typeof attempt === "number" ? `:a${attempt}` : "";
    return episode
      ? `picker:${meta.id}:${episode.season}:${episode.episode}${attemptKey}`
      : `picker:${meta.id}${attemptKey}`;
  }, [attempt, episode, meta.id]);

  const noSourcesConfigured =
    addons !== null && addons.length === 0 && debrids.length === 0;
  const drawerVisible = !isMobileTauri() && offlineState === "stream" &&
    !pendingPreselect && !p2pConfirm && !seasonProgress && !debridDown && !autoExhausted &&
    !showAutoTransition && (!noSourcesConfigured || Boolean(completedDownload));
  useScrollMemory(pickerScrollKey, mainRef, drawerVisible);
  useFocusTrap(sourceDialog, drawerVisible);

  useEffect(() => {
    if (isMobileTauri()) return;
    if (pendingPreselect || p2pConfirm || seasonProgress || debridDown || autoExhausted || noSourcesConfigured) {
      return;
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "SELECT" || target.isContentEditable)) {
        return;
      }
      if (e.key === "Escape") {
        e.preventDefault();
        if (showAutoTransition) {
          abortResolve();
          setResolving(null);
          setAutoCancelled(true);
        } else if (drawerOpen) {
          setDrawerOpen(false);
        } else {
          exitPickerToDetail(meta);
        }
        return;
      }
      if (showAutoTransition || loading || resolving) return;
      if (e.key === "r" || e.key === "R") {
        e.preventDefault();
        refresh();
        return;
      }
      if (
        e.key === "Enter" &&
        !isDownload &&
        settings.pickerLayout !== "stremio" &&
        currentPick &&
        (!target || (target.tagName !== "BUTTON" && target.tagName !== "A" && target.getAttribute("role") !== "button"))
      ) {
        e.preventDefault();
        playManually(currentPick);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [
    abortResolve,
    autoExhausted,
    currentPick,
    debridDown,
    drawerOpen,
    exitPickerToDetail,
    isDownload,
    loading,
    meta,
    noSourcesConfigured,
    p2pConfirm,
    pendingPreselect,
    playManually,
    refresh,
    resolving,
    seasonProgress,
    settings.pickerLayout,
    showAutoTransition,
  ]);

  if (pendingPreselect) {
    return (
      <Suspense fallback={null}>
        <SubtitleSelectStep
          src={pendingPreselect}
          onStart={(finalSrc) => {
            setPendingPreselect(null);
            openPlayer(finalSrc);
          }}
          onCancel={() => { setPendingPreselect(null); setOfflineState("stream"); setAutoCancelled(true); }}
        />
      </Suspense>
    );
  }

  if (offlineState === "checking" || (offlineState === "opened" && !pendingPreselect)) {
    return <main className="flex h-full items-center justify-center bg-canvas"><div className="flex flex-col items-center gap-5 text-ink"><p role="status">{t("Checking your downloaded copy…")}</p><button className="mac-secondary-button" onClick={() => setOfflineState("stream")}>{t("Choose another source")}</button></div></main>;
  }

  if (noSourcesConfigured && !completedDownload) {
    return (
      <Suspense fallback={null}>
        <NoSourcesConfiguredModal meta={meta} />
      </Suspense>
    );
  }

  if (p2pConfirm) {
    return (
      <Suspense fallback={null}>
        <P2pConfirmModal
          meta={meta}
          stream={p2pConfirm.stream}
          onConfirm={(remember) => {
            if (remember) update({ p2pAutoConsent: true });
            confirmP2p();
          }}
          onCancel={cancelP2p}
        />
      </Suspense>
    );
  }

  if (seasonProgress) {
    return (
      <Suspense fallback={null}>
        <SeasonDownloadOverlay
          meta={metaForDisplay}
          progress={seasonProgress}
          onCancel={() => {
            abortResolve();
            setSeasonProgress(null);
          }}
        />
      </Suspense>
    );
  }

  if (showAutoTransition) {
    return (
      <AutoPlayTransition
        meta={metaForDisplay}
        episode={episode}
        resolving={resolving != null}
        attemptIdx={autoAttemptIdx}
        progress={addonProgress}
        download={isDownload}
        onCancel={() => {
          abortResolve();
          setResolving(null);
          setAutoCancelled(true);
        }}
      />
    );
  }

  if (debridDown) {
    return (
      <Suspense fallback={null}>
        <DebridDownModal
          meta={meta}
          onTryAgain={resetDebridDown}
          onBack={() => backToDetail()}
        />
      </Suspense>
    );
  }

  if (autoExhausted) {
    return (
      <Suspense fallback={null}>
        <AutoExhaustedModal
          meta={meta}
          episode={episode}
          triedCount={Math.max(autoCandidates.length, failedStreams.size)}
          otherLanguageCount={hostSourceForMedia ? 0 : langHiddenCount}
          onBrowseManually={() => {
            setAutoCancelled(true);
            setAutoExhausted(false);
          }}
        />
      </Suspense>
    );
  }

  const emptyLadder = (
    <PickerEmptyLadder
      meta={meta}
      result={result}
      addonsSettled={addonsSettled}
      pipelineDone={pipelineDone}
      streamIds={streamIds}
      debridCount={debrids.length}
      addonCount={addons?.length ?? 0}
      allCount={allCount}
      rawCount={rawCount}
      strictMode={strictMode}
      forceShowAll={forceShowAll}
      onOpenLibrarySettings={() => openSettings("library")}
      onOpenStreamingSettings={() => openSettings("streaming")}
      onShowAll={() => setForceShowAll(true)}
      onSearchWider={() => {
        if (strictMode) setStrictMode(false);
        else setForceShowAll(true);
      }}
    />
  );

  if (isMobileTauri()) {
    const listed = filteredPicker && filteredPicker.all.length > 0 ? displayStreams : [];
    return (
      <Suspense fallback={null}>
        <MobilePlayPicker
          meta={metaForDisplay}
          episode={episode}
          onBack={backToDetail}
          onRefresh={refresh}
          refreshing={loading}
          backdropSrc={backdropSrc}
          best={listed.length > 0 ? (currentPick && listed.includes(currentPick) ? currentPick : listed[0]) : null}
          streams={listed}
          searching={!pipelineDone && !maxWaitElapsed && listed.length === 0}
          stillSearching={stillDiscovering ? Math.max(0, (addons?.length ?? 0) - addonCount) : 0}
          failedStreams={failedStreams}
          resolving={resolving?.stream ?? null}
          onPlay={playManually}
          isDownload={isDownload}
          notices={
            <>
              {!isDownload && localMatch && (
                <LocalStreamCard entry={localMatch} onPlay={() => openPlayerGated(localPlayerSrc(localMatch))} />
              )}
              {!isDownload && completedDownload && (
                <section className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-elevated p-4 text-ink ring-1 ring-edge-soft/60">
                  <div className="min-w-0 flex-1">
                    <h2 className="type-callout font-semibold">{t("Available offline")}</h2>
                    <p className="mt-0.5 type-footnote text-ink-muted">
                      {t("Your downloaded copy is checked before playback.")}
                    </p>
                  </div>
                  <button
                    type="button"
                    className="flex h-11 shrink-0 items-center justify-center rounded-full bg-ink px-4 type-footnote font-semibold text-canvas transition-transform active:scale-95"
                    onClick={() => {
                      void playableDownload(downloads, meta, episode).then((src) => {
                        if (src) {
                          setAutoCancelled(true);
                          openPlayerGated(src);
                        } else {
                          setResolveError(t("This file is missing or incomplete. Download it again from the title page."));
                        }
                      });
                    }}
                  >
                    {t("Watch offline")}
                  </button>
                </section>
              )}
              {hostSourceForMedia && <HostSourceBanner source={hostSourceForMedia} />}
              {isDownload && !isSeasonDownload && (
                <p className="rounded-2xl bg-elevated px-4 py-3 type-footnote text-ink-muted">
                  {t("Choose a source to save offline. You can track progress on the Downloads page.")}
                </p>
              )}
              {isSeasonDownload && (
                <p className="rounded-2xl bg-elevated px-4 py-3 type-footnote text-ink-muted">
                  {t("Only multi-episode torrents are listed: every episode of this season is pulled from the one source you pick.")}
                </p>
              )}
              {isSeasonDownload && addonsSettled && allCount > 0 && displayStreams.length === 0 && (
                <p className="rounded-2xl bg-info/10 px-4 py-3 type-footnote text-info">
                  {t("No season pack found for this season. Download episodes one by one instead.")}
                </p>
              )}
              {stubBanner && <p className="rounded-2xl bg-info/10 px-4 py-3 type-footnote text-info">{stubBanner}</p>}
              {!isOnline && (
                <p
                  role="status"
                  className="rounded-2xl border border-amber-500/35 bg-amber-500/12 px-4 py-3 type-footnote text-ink"
                >
                  {t("You are offline. Showing only locally available files.")}
                </p>
              )}
            </>
          }
          empty={emptyLadder}
          resolveError={resolveError}
          engineWarming={engineWarming}
          filters={{
            cachedOnly,
            onToggleCached: uncachedHiddenCount > 0 || cachedOnly ? () => setCachedOnly((v) => !v) : undefined,
            langOn: langFilter,
            onToggleLang: preferredLangs.length > 0 && (langHiddenCount > 0 || langFilter) ? () => setLangFilter((v) => !v) : undefined,
          }}
        />
      </Suspense>
    );
  }

  const drawerTitle = episode
    ? episode.name || t("Episode {n}", { n: episode.episode })
    : metaForDisplay.name;
  const drawerEyebrow = episode
    ? `${metaForDisplay.name} · S${String(episode.imdbSeason ?? episode.season).padStart(2, "0")}E${String(episode.imdbEpisode ?? episode.episode).padStart(2, "0")}`
    : [metaForDisplay.releaseInfo, ...(metaForDisplay.genres?.slice(0, 2) ?? [])].filter(Boolean).join(" · ");

  return (
    <div className="fixed inset-0 z-50 flex justify-end">
      {!detailBehind && (
        <div className="pointer-events-none absolute inset-0 overflow-hidden bg-canvas">
          <BackdropLayer src={backdropSrc} />
          <div className="absolute inset-x-12 bottom-12 z-10 hidden max-w-[40%] flex-col gap-2 lg:flex">
            {drawerEyebrow && (
              <p className="text-[11.5px] font-semibold uppercase tracking-[0.16em] text-ink-muted">
                {drawerEyebrow}
              </p>
            )}
            <h2 className="font-display text-4xl font-semibold leading-tight tracking-[-0.02em] text-ink/90 drop-shadow">
              {metaForDisplay.name}
            </h2>
          </div>
        </div>
      )}

      <button
        type="button"
        tabIndex={-1}
        aria-label={t("Close")}
        onClick={backToDetail}
        className="absolute inset-0 cursor-default bg-[#0c141b]/64 backdrop-blur-[3px] transition-opacity animate-in fade-in duration-200"
      />

      <div
        aria-hidden
        data-tauri-drag-region={fs ? "false" : "true"}
        className="pointer-events-none absolute inset-x-0 top-0 z-10 h-14"
      />

      <aside
        ref={sourceDialog}
        data-source-picker
        role="dialog"
        aria-modal="true"
        aria-label={isDownload ? t("Download") : t("Choose a source")}
        className="relative z-10 flex h-full w-full max-w-[510px] sm:w-[440px] lg:w-[500px] flex-col bg-surface/94 backdrop-blur-2xl animate-in fade-in slide-in-from-right-4 duration-200"
      >
        <header
          className={`flex shrink-0 items-start justify-between gap-3 px-5 pb-3.5 ${
            !fs && !isMacDesktop() ? "pt-12" : "pt-5"
          }`}
        >
          <div className="min-w-0 flex-1">
            {drawerEyebrow && (
              <p className="truncate text-[11px] font-semibold uppercase tracking-[0.14em] text-ink-subtle">
                {drawerEyebrow}
              </p>
            )}
            <div className="mt-0.5 flex items-center gap-2">
              <h1 className="truncate font-display text-[20px] font-semibold leading-tight tracking-[-0.02em] text-ink" dir="auto">
                {drawerTitle}
              </h1>
              {isDownload && (
                <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-elevated px-2 py-0.5 text-[10.5px] font-semibold text-ink-muted ring-1 ring-edge-soft">
                  <Download size={10} strokeWidth={2.2} />
                  {t("Download")}
                </span>
              )}
            </div>
          </div>
          <div data-tauri-drag-region="false" className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              onClick={refresh}
              disabled={loading}
              title={t("Refresh sources")}
              aria-label={t("Refresh sources")}
              className="flex h-9 w-9 items-center justify-center rounded-full bg-elevated/80 text-ink-muted ring-1 ring-[var(--cinema-rule,var(--color-edge-soft))] transition-colors hover:bg-raised hover:text-ink focus-visible:ring-2 focus-visible:ring-accent/60 disabled:cursor-not-allowed disabled:opacity-55"
            >
              <RefreshCw size={14} strokeWidth={2.1} className={loading ? "animate-spin" : ""} />
            </button>
            <button
              type="button"
              onClick={backToDetail}
              title={t("Close")}
              aria-label={t("Close")}
              className="flex h-9 w-9 items-center justify-center rounded-full bg-elevated/80 text-ink-muted ring-1 ring-[var(--cinema-rule,var(--color-edge-soft))] transition-colors hover:bg-raised hover:text-ink focus-visible:ring-2 focus-visible:ring-accent/60"
            >
              <X size={15} strokeWidth={2.2} />
            </button>
          </div>
        </header>

        <div
          ref={mainRef}
          className="min-h-0 flex-1 overflow-y-auto px-5 py-4 [&::-webkit-scrollbar]:w-2.5 [&::-webkit-scrollbar-track]:bg-transparent [&::-webkit-scrollbar-thumb]:rounded-full [&::-webkit-scrollbar-thumb]:bg-ink/15 hover:[&::-webkit-scrollbar-thumb]:bg-ink/30"
        >
          <div className="flex flex-col gap-5 pb-4">
            {!isDownload && localMatch && (
              <LocalStreamCard entry={localMatch} onPlay={() => openPlayerGated(localPlayerSrc(localMatch))} />
            )}
            {!isDownload && completedDownload && <section className="vayra-surface flex flex-wrap items-center justify-between gap-4 p-4 text-ink"><div><h2 className="text-[15px] font-semibold">{t("Available offline")}</h2><p className="mt-1 text-[12.5px] text-ink-muted">{t("Your downloaded copy is checked before playback.")}</p></div><button type="button" className="mac-primary-button" onClick={() => { void playableDownload(downloads, meta, episode).then((src) => { if (src) { setAutoCancelled(true); openPlayerGated(src); } else setResolveError(t("This file is missing or incomplete. Download it again from the title page.")); }); }}>{t("Watch offline")}</button></section>}

            {hostSourceForMedia && <HostSourceBanner source={hostSourceForMedia} compact />}

            {isDownload && !isSeasonDownload && (
              <div className="vayra-surface px-4 py-3 text-[12.5px] text-ink-muted">
                {t("Choose a source to save offline. You can track progress on the Downloads page.")}
              </div>
            )}

            {isSeasonDownload && (
              <div className="vayra-surface px-4 py-3 text-[12.5px] text-ink-muted">
                {t("Only multi-episode torrents are listed: every episode of this season is pulled from the one source you pick.")}
              </div>
            )}

            {isSeasonDownload && addonsSettled && allCount > 0 && displayStreams.length === 0 && (
              <div className="rounded-2xl border border-info/30 bg-info/10 px-4 py-3.5 text-[12.5px] text-info">
                {t("No season pack found for this season. Download episodes one by one instead.")}
              </div>
            )}

            {stubBanner && (
              <div className="rounded-2xl border border-info/30 bg-info/10 px-4 py-3.5 text-[12.5px] text-info">
                {stubBanner}
              </div>
            )}

            {!isOnline && (
              <div
                role="status"
                className="rounded-2xl border border-amber-500/35 bg-amber-500/12 px-4 py-3 text-[12.5px] text-ink"
              >
                {t("You are offline. Showing only locally available files.")}
              </div>
            )}

            {!pipelineDone && !maxWaitElapsed && (!filteredPicker || filteredPicker.all.length === 0) && (
              <CinematicLoader meta={metaForDisplay} progress={addonProgress} />
            )}

            {/* 30s cutoff reached with nothing yet, but slow addons are still incoming:
                drop the blocking loader for a subtle "still searching" tail. */}
            {maxWaitElapsed && stillDiscovering && (!filteredPicker || filteredPicker.all.length === 0) && (
              <div className="flex items-center justify-center gap-2.5 rounded-2xl bg-elevated/40 px-4 py-3.5 text-[12.5px] text-ink-muted ring-1 ring-edge-soft">
                <span className="relative inline-block h-3 w-3">
                  <span className="absolute inset-0 rounded-full border-[1.5px] border-edge" />
                  <span className="absolute inset-0 animate-spin rounded-full border-[1.5px] border-transparent border-t-accent" />
                </span>
                {t("Still searching slower sources…")}
              </div>
            )}

            {emptyLadder}

            {debrids.length > 0 && filteredPicker && filteredPicker.all.length > 0 && <CachedTip />}

            {(settings.pickerLayout === "stremio" || isDownload) && filteredPicker && filteredPicker.all.length > 0 ? (
              <Suspense fallback={null}>
                <StremioLayout
                  streams={displayStreams}
                  addons={addons}
                  debrids={debrids}
                  episodeHint={episode ? { season: episode.season, episode: episode.episode } : undefined}
                  pipelineDone={pipelineDone}
                  loadingAddonCount={Math.max(0, (addons?.length ?? 0) - addonCount)}
                  failedStreams={failedStreams}
                  preserveOrder={addonOrderMode || !!hostMatch}
                  matchFor={hostMatch ? matchFor : undefined}
                  onPlay={playManually}
                  download={isDownload}
                  isAnime={isAnimeMetaId}
                />
              </Suspense>
            ) : (
              <>
                {!loading && result && (
                  <SourceDiagnostic result={result} debrids={debrids} />
                )}

                {!loading && currentPick && (
                  <PrimaryCard
                    meta={metaForDisplay}
                    episode={episode}
                    stream={currentPick}
                    debrids={debrids}
                    addonLogo={lookupLogo(currentPick.addonId)}
                    onPlay={() => playManually(currentPick)}
                    onCache={() => onCache(currentPick)}
                    resolving={resolving?.stream === currentPick}
                    queued={
                      currentPick.infoHash != null && queuedHash === currentPick.infoHash
                    }
                    inSession={inSession}
                    isPreviouslyPlayed={previousMatch === currentPick}
                    match={matchFor(currentPick)}
                  />
                )}

                {!loading && populatedTiers.length > 1 && filteredPicker && (
                  <TierStrip
                    tiers={populatedTiers}
                    selected={selectedTier}
                    onSelect={setSelectedTier}
                    byTier={filteredPicker.byTier}
                    debrids={debrids}
                    langFilterSlot={
                      <div className="ml-auto flex items-center gap-2">
                        {uncachedHiddenCount > 0 && (
                          <CachedFilterPill
                            on={cachedOnly}
                            hiddenCount={uncachedHiddenCount}
                            onToggle={() => setCachedOnly((v) => !v)}
                          />
                        )}
                        {preferredLangs.length > 0 && langHiddenCount > 0 && (
                          <LanguageFilterPill
                            languages={preferredLangs}
                            on={langFilter}
                            hiddenCount={langHiddenCount}
                            onToggle={() => setLangFilter((v) => !v)}
                            isAnime={isAnimeRequest}
                          />
                        )}
                      </div>
                    }
                  />
                )}

                {!loading && allCount > 0 && filteredPicker && (
                  <Suspense fallback={null}>
                    <SourceDrawer
                      open={drawerOpen}
                      onToggle={() => setDrawerOpen((o) => !o)}
                      count={allCount}
                      addonCount={addonCount}
                      usedAddons={usedAddons}
                      streams={displayStreams}
                      debrids={debrids}
                      getAddonLogo={lookupLogo}
                      matchFor={hostMatch ? matchFor : undefined}
                      onPlay={playManually}
                      resolvingId={resolving?.stream.infoHash ?? null}
                      showName={meta.name}
                      episode={episode}
                    />
                  </Suspense>
                )}
              </>
            )}

            {resolveError && engineWarming && (
              <div className="flex items-center gap-3 rounded-2xl border border-edge-soft/60 bg-elevated/40 px-4 py-3.5 text-[13px] text-ink-muted">
                <Loader2 size={16} className="shrink-0 animate-spin text-ink-subtle" />
                <span>{resolveError}</span>
              </div>
            )}
            {resolveError && !engineWarming && (
              <div className="rounded-2xl border border-danger/30 bg-danger/15 px-4 py-3.5 text-[13px] text-ink">
                {resolveError}
              </div>
            )}
          </div>
        </div>

        {(settings.pickerLayout === "stremio" || isDownload) && filteredPicker && filteredPicker.all.length > 0 && (
          <PickerScrollTop scrollRef={mainRef} />
        )}

        <footer className="flex shrink-0 items-center justify-between gap-4 px-5 py-2.5 text-[11.5px] text-ink-subtle">
          <span className="font-medium tabular-nums">
            {loading ? t("Looking for sources…") : t("{n} sources", { n: allCount })}
          </span>
          <span className="flex items-center gap-1.5">
            <kbd className="inline-flex h-[18px] items-center justify-center rounded-[5px] border border-[var(--cinema-rule,var(--color-edge))] bg-elevated px-1.5 font-sans text-[10px] font-semibold tracking-normal text-ink-muted">
              Esc
            </kbd>
            {t("to close")}
          </span>
        </footer>
      </aside>
    </div>
  );
}

function PickerScrollTop({ scrollRef }: { scrollRef: React.RefObject<HTMLElement | null> }) {
  const t = useT();
  const [show, setShow] = useState(false);
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const onScroll = () => setShow(el.scrollTop > 600);
    el.addEventListener("scroll", onScroll, { passive: true });
    onScroll();
    return () => el.removeEventListener("scroll", onScroll);
  }, [scrollRef]);
  if (!show) return null;
  return (
    <button
      type="button"
      onClick={() => scrollRef.current?.scrollTo({ top: 0, behavior: "smooth" })}
      aria-label={t("Scroll to top")}
      className="vayra-chrome-pill animate-in fade-in slide-in-from-bottom-3 fixed bottom-14 end-5 z-[60] h-10 gap-2 px-4 text-ink"
    >
      <ArrowUp size={16} strokeWidth={2.2} />
      <span className="text-[13px] font-semibold">{t("Top")}</span>
    </button>
  );
}
