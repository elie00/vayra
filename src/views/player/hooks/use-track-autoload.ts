import { useEffect, useRef, useState, type RefObject } from "react";
import { isLocalEngineUrl } from "@/lib/stremio-server";
import { invoke } from "@tauri-apps/api/core";
import type { PlayerBridge, PlayerSnapshot } from "@/lib/player/bridge";
import { isForcedTrack, isHearingImpairedTrack, langScore, pickBestTrack } from "@/lib/subtitles/language";
import { searchSubtitles } from "@/lib/subtitles/search";
import {
  categoryForMeta,
  episodePrefsKey,
  resolveEffectivePrefs,
  type ResolvedPlayerPrefs,
} from "@/lib/player-prefs";
import { isTemporarySubtitleTrack } from "./use-contextual-subs";
import { tmdbImdbId } from "@/lib/providers/tmdb";
import type { Addon } from "@/lib/addons";
import { gatherSubtitleAddons } from "@/lib/subtitles/addon-source";
import type { PlayerSrc } from "@/lib/view";
import type { Settings } from "@/lib/settings";

export function useTrackAutoload(params: {
  bridgeRef: RefObject<PlayerBridge | null>;
  src: PlayerSrc;
  snap: PlayerSnapshot;
  engine: "html5" | "mpv" | "exo";
  settings: Settings;
  authKey: string | null;
}) {
  const { bridgeRef, src, snap, engine, settings, authKey } = params;
  const snapRef = useRef(snap);
  snapRef.current = snap;

  const [resolvedImdbId, setResolvedImdbId] = useState<string | null>(null);
  const [resolvedImdbVerified, setResolvedImdbVerified] = useState(false);
  const [resolutionSettled, setResolutionSettled] = useState(false);
  useEffect(() => {
    setResolvedImdbId(null);
    setResolvedImdbVerified(false);
    setResolutionSettled(false);
    if (src.imdbId) {
      setResolvedImdbId(src.imdbId);
      setResolvedImdbVerified(src.imdbIdVerified === true);
      setResolutionSettled(true);
      return;
    }
    const raw = src.meta.id ?? "";
    if (raw.startsWith("tt")) {
      setResolvedImdbId(raw);
      setResolvedImdbVerified(true);
      setResolutionSettled(true);
      return;
    }
    if (!settings.tmdbKey) {
      setResolutionSettled(true);
      return;
    }
    let cancelled = false;
    tmdbImdbId(settings.tmdbKey, raw)
      .then((id) => {
        if (cancelled) return;
        setResolvedImdbId(id);
        setResolvedImdbVerified(!!id);
        setResolutionSettled(true);
      })
      .catch(() => {
        if (!cancelled) setResolutionSettled(true);
      });
    return () => {
      cancelled = true;
    };
  }, [src.imdbId, src.imdbIdVerified, src.meta.id, settings.tmdbKey]);

  const userAddonsRef = useRef<Addon[] | null>(null);
  useEffect(() => {
    let cancelled = false;
    gatherSubtitleAddons(authKey)
      .then((a) => {
        if (!cancelled) userAddonsRef.current = a;
      })
      .catch(() => {
        if (!cancelled) userAddonsRef.current = [];
      });
    return () => {
      cancelled = true;
    };
  }, [authKey]);

  const autoSubLoadKeyRef = useRef<string | null>(null);
  const autoSubGeneration = useRef(0);
  useEffect(() => () => {
    autoSubGeneration.current++;
    autoSubLoadKeyRef.current = null;
  }, [src.url, src.meta.id, src.episode?.season, src.episode?.episode, engine, authKey]);
  useEffect(() => {
    if (!resolvedImdbId) return;
    if (snap.audioTracks.length === 0 && snap.durationSec === 0) return;
    const key = `${resolvedImdbId}|${src.episode?.season ?? ""}|${src.episode?.episode ?? ""}|${src.url}`;
    if (autoSubLoadKeyRef.current === key) return;
    const subIsAnime =
      !!src.meta.id?.startsWith("kitsu:") ||
      !!src.meta.id?.startsWith("mal:") ||
      (src.meta.genres ?? []).some((g) => g.toLowerCase() === "anime");
    const rawLangs = resolveLangPreference(
      settings.preferredSubLangs,
      settings.preferredLanguages,
    );
    const langs = subIsAnime ? rawLangs : rawLangs.filter((l) => !isJapanese(l));
    autoSubLoadKeyRef.current = key;
    const generation = ++autoSubGeneration.current;
    const current = () => generation === autoSubGeneration.current;
    const enabled = settings.subProvidersEnabled ?? {};
    void (async () => {
      // Do not log content identifiers (imdbId/season/episode) or the moviehash
      // fingerprint — DoD privacy gate forbids watched-content ids in logs.
      console.info("[subs/autoload] starting", { langs });
      const { videoHash, videoSize } = settings.subtitleAutoSync
        ? await resolveVideoHash(src)
        : {};
      if (!current()) return;
      if (videoHash) console.info(`[subs/autoload] moviehash resolved`);
      const results = await searchSubtitles(
        {
          imdbId: resolvedImdbId,
          stremioId: src.meta.id,
          type: src.meta.type === "series" ? "series" : "movie",
          season: src.episode?.season,
          episode: src.episode?.episode,
          langs,
          videoHash,
          videoSize,
          filename: src.streamRef?.parsedTitle ?? src.streamRef?.title ?? undefined,
        },
        {
          providers: {
            wyzie: enabled.wyzie ?? true,
            addons: enabled.addons ?? true,
            opensubtitles: enabled.opensubtitles ?? true,
          },
          addons: userAddonsRef.current ?? [],
          preferredLangs: langs,
          streamHints: {
            release: src.streamRef?.title ?? src.streamRef?.parsedTitle ?? null,
            source: src.streamRef?.source ?? null,
            resolution: src.streamRef?.resolution ?? null,
          },
        },
      );
      console.info(`[subs/autoload] search returned ${results.length} subs`);
      if (!current()) return;
      const b = bridgeRef.current;
      if (!b) {
        console.warn("[subs/autoload] no bridge ready, skipping");
        return;
      }
      const matches = results.filter((r) => langScore(r.lang ?? "", langs) >= 0);
      console.info(`[subs/autoload] ${matches.length} match preferred langs`);
      const perLang = new Map<string, number>();
      const maxForLang = (lang: string) => (langScore(lang, langs) > 0 ? 25 : 6);
      let attempted = 0;
      let added = 0;
      for (const r of matches) {
        const k = (r.lang ?? "und").toLowerCase();
        const n = perLang.get(k) ?? 0;
        if (n >= maxForLang(r.lang ?? "")) continue;
        perLang.set(k, n + 1);
        attempted++;
        if (!current() || bridgeRef.current !== b) return;
        const ok = await b.addSubtitle(r.url, r.lang, labelForTrack(r), false);
        if (ok) added++;
      }
      console.info(
        `[subs/autoload] ${added}/${attempted} subs added (selection handled by priority effect)`,
      );
    })().catch(() => { if (current()) console.warn("[subs/autoload] search unavailable"); });
  }, [engine, resolvedImdbId, src.episode?.season, src.episode?.episode, src.url, snap.audioTracks.length, snap.durationSec, snap.subtitleTracks, settings, src.meta.id, src.meta.genres, src.meta.type, src.streamRef?.title, src.streamRef?.parsedTitle, src.streamRef?.source, src.streamRef?.resolution, bridgeRef, src]);

  const autoTrackKeyRef = useRef<string | null>(null);
  const prefsAppliedRef = useRef<string | null>(null);
  const autoSubIdRef = useRef<string | null>(null);
  useEffect(() => {
    autoSubIdRef.current = null;
    autoTrackKeyRef.current = null;
    prefsAppliedRef.current = null;
  }, [src.url, src.meta.id, src.episode?.season, src.episode?.episode]);

  const preselectAppliedRef = useRef<string | null>(null);
  useEffect(() => {
    const choice = src.subtitlePreselect;
    if (!choice) return;
    if (snap.audioTracks.length === 0 && snap.subtitleTracks.length === 0 && snap.durationSec === 0) return;
    if (preselectAppliedRef.current === src.url) return;
    preselectAppliedRef.current = src.url;
    if (choice.off) {
      if (snap.subtitleTracks.some((t) => t.selected)) bridgeRef.current?.setSubtitleTrack(null);
      return;
    }
    if (choice.url) {
      void bridgeRef.current?.addSubtitle(choice.url, choice.lang, choice.title, true);
    }
  }, [src.url, src.subtitlePreselect, snap.audioTracks.length, snap.subtitleTracks, snap.durationSec, bridgeRef]);
  useEffect(() => {
    if (engine !== "mpv") return;
    bridgeRef.current?.setAudioDevice?.(settings.audioDevice);
  }, [engine, settings.audioDevice, bridgeRef]);
  useEffect(() => {
    // Enabling an embedded subtitle during the initial Matroska seek makes
    // mpv reopen an earlier byte range. Let the P2P decoder reach its target
    // first. The signature must change even if the track list stays identical.
    const deferSubs = engine === "mpv" && snap.rendered === false && isLocalEngineUrl(src.url);
    const subIdSig = deferSubs ? "pending" : snap.subtitleTracks.map((t) => [t.id, t.lang].join(":")).join(",");
    const audioIdSig = snap.audioTracks.map((t) => [t.id, t.lang].join(":")).join(",");
    const key = `${src.url}|${audioIdSig}|${subIdSig}`;
    if (autoTrackKeyRef.current === key) return;
    if (snap.audioTracks.length === 0 && snap.subtitleTracks.length === 0) return;
    autoTrackKeyRef.current = key;
    bridgeRef.current?.setAudioNormalize(settings.audioNormalize);
    bridgeRef.current?.setAudioProfile?.(settings.audioProfile);
    bridgeRef.current?.setAudioDevice?.(settings.audioDevice);

    const category = categoryForMeta(src.meta);
    const delayScope = {
      season: src.episode?.season,
      episode: src.episode?.episode,
      edition: src.streamRef?.edition,
    };
    const prefsTargetKey = `${episodePrefsKey(src.meta.id, delayScope)}|${src.url}`;
    const prefs = resolveEffectivePrefs({
      metaId: src.meta.id,
      category,
      ...delayScope,
    });
    const isAnime = category === "anime";
    const stripJaForNonAnime = (langs: string[]) =>
      isAnime ? langs : langs.filter((l) => !isJapanese(l));
    const baseAudio = stripJaForNonAnime(
      resolveLangPreference(settings.preferredAudioLangs, settings.preferredLanguages),
    );
    const baseSub = stripJaForNonAnime(
      resolveLangPreference(settings.preferredSubLangs, settings.preferredLanguages),
    );
    const audioLangs = prefs?.audioLang
      ? [prefs.audioLang, ...baseAudio.filter((l) => l !== prefs.audioLang)]
      : baseAudio;
    const subLangs = prefs?.subLang
      ? [prefs.subLang, ...baseSub.filter((l) => l !== prefs.subLang)]
      : baseSub;

    const allow = <T extends { title?: string; label?: string }>(tracks: T[]): T[] => {
      const words = blockWords(settings);
      if (words.length === 0) return tracks;
      const kept = tracks.filter((t) => !trackMatchesWords(t, words));
      return kept.length > 0 ? kept : tracks;
    };

    let effAudio: (typeof snap.audioTracks)[number] | null = null;
    if (snap.audioTracks.length > 0) {
      const want = pickBestTrack(allow(snap.audioTracks), audioLangs);
      const cur = snap.audioTracks.find((t) => t.selected) ?? null;
      effAudio = want ?? cur;
      if (want && (!cur || cur.id !== want.id)) bridgeRef.current?.setAudioTrack(want.id);
    }
    const subsOff = subsOffFor(prefs, settings);
    if (subsOff) {
      if (snap.subtitleTracks.some((t) => t.selected)) bridgeRef.current?.setSubtitleTrack(null);
    } else if (!deferSubs && !src.subtitlePreselect && snap.subtitleTracks.length > 0 && subLangs.length > 0) {
      const current = snap.subtitleTracks.find((t) => t.selected) ?? null;
      const userPicked =
        current != null && autoSubIdRef.current != null && current.id !== autoSubIdRef.current;
      const lockedToAuto =
        current != null && autoSubIdRef.current != null && !settings.subtitleAutoUpgrade;
      if (!userPicked && !lockedToAuto) {
        const nativeAudio =
          settings.forcedSubsWhenNativeAudio &&
          effAudio != null &&
          langScore(effAudio.lang ?? "", subLangs) >= 0;
        const want = nativeAudio
          ? (snap.subtitleTracks
            .filter(isForcedTrack)
            .sort(
              (a, b) => langScore(b.lang ?? "", subLangs) - langScore(a.lang ?? "", subLangs),
            )[0] ?? null)
          : pickDesiredSub(allow(snap.subtitleTracks), subLangs, settings.preferEmbeddedSubs);
        if (want) {
          if (want.id !== current?.id) bridgeRef.current?.setSubtitleTrack(want.id);
          autoSubIdRef.current = want.id;
        }
      }
    }

    if (prefsAppliedRef.current !== prefsTargetKey) {
      prefsAppliedRef.current = prefsTargetKey;
      if (typeof prefs.rate === "number" && prefs.rate !== snap.rate) {
        bridgeRef.current?.setRate(prefs.rate);
      }
      const targetSubDelay = typeof prefs.subDelaySec === "number" ? prefs.subDelaySec : 0;
      if (targetSubDelay !== snap.subDelaySec) {
        bridgeRef.current?.setSubDelay(targetSubDelay);
      }
      if (engine === "mpv") {
        const targetAudioDelay = typeof prefs.audioDelaySec === "number" ? prefs.audioDelaySec : 0;
        if (targetAudioDelay !== snap.audioDelaySec) {
          bridgeRef.current?.setAudioDelay(targetAudioDelay);
        }
      }
    }
  }, [engine, src.url, src.meta, src.episode?.season, src.episode?.episode, src.streamRef?.edition, snap.audioTracks, snap.subtitleTracks, snap.rate, snap.subDelaySec, snap.audioDelaySec, settings, snap, bridgeRef, src.subtitlePreselect]);

  useEffect(() => {
    const eff = resolveEffectivePrefs({
      metaId: src.meta.id,
      category: categoryForMeta(src.meta),
      season: src.episode?.season,
      episode: src.episode?.episode,
      edition: src.streamRef?.edition,
    });
    if (!subsOffFor(eff, settings)) return;
    const selected = snap.subtitleTracks.find((t) => t.selected);
    if (selected && !isTemporarySubtitleTrack(selected.id)) {
      bridgeRef.current?.setSubtitleTrack(null);
    }
  }, [src.meta, src.episode?.season, src.episode?.episode, src.streamRef?.edition, snap.subtitleTracks, settings, bridgeRef]);

  return { resolvedImdbId, resolvedImdbVerified, resolutionSettled };
}

function blockWords(s: Settings): string[] {
  return (s.trackBlockWords ?? []).map((w) => w.trim().toLowerCase()).filter(Boolean);
}

function trackMatchesWords(t: { title?: string; label?: string }, words: string[]): boolean {
  const hay = `${t.title ?? ""} ${t.label ?? ""}`.toLowerCase();
  return words.some((w) => hay.includes(w));
}

function subsOffFor(prefs: ResolvedPlayerPrefs | null, s: Settings): boolean {
  if (prefs?.subsOff != null) return prefs.subsOff;
  if (s.subtitlesOffByDefault) return true;
  if (prefs?.subLang) return false;
  return false;
}

function sourceRank(t: { external?: boolean; title?: string; label?: string }, preferEmbedded: boolean): number {
  if (!t.external) return preferEmbedded ? 3 : 0;
  const text = `${t.title ?? ""} ${t.label ?? ""}`.toLowerCase();
  if (text.includes("opensubtitles")) return 1;
  return 2;
}

function pickDesiredSub<
  T extends {
    id: string;
    lang?: string;
    default?: boolean;
    forced?: boolean;
    hearingImpaired?: boolean;
    external?: boolean;
    title?: string;
    label?: string;
  },
>(tracks: T[], subLangs: string[], preferEmbedded: boolean): T | null {
  const matching = tracks.filter((t) => !isForcedTrack(t) && langScore(t.lang ?? "", subLangs) >= 0);
  if (matching.length > 0) {
    matching.sort((a, b) => {
      const la = langScore(a.lang ?? "", subLangs);
      const lb = langScore(b.lang ?? "", subLangs);
      if (la !== lb) return lb - la;
      const hiA = isHearingImpairedTrack(a) ? 1 : 0;
      const hiB = isHearingImpairedTrack(b) ? 1 : 0;
      if (hiA !== hiB) return hiA - hiB;
      const ra = sourceRank(a, preferEmbedded);
      const rb = sourceRank(b, preferEmbedded);
      if (ra !== rb) return rb - ra;
      return (b.default ? 1 : 0) - (a.default ? 1 : 0);
    });
    return matching[0];
  }
  if (preferEmbedded) {
    const embedded = tracks.filter(
      (t) => !t.external && !isForcedTrack(t) && !isNonPreferredLang(t.lang, subLangs),
    );
    return embedded.find((t) => t.default) ?? embedded[0] ?? null;
  }
  return null;
}

function isNonPreferredLang(lang: string | undefined, subLangs: string[]): boolean {
  const l = (lang ?? "").trim().toLowerCase();
  if (l === "" || l === "und" || l === "unknown" || l === "undetermined") return false;
  return langScore(lang ?? "", subLangs) < 0;
}

function resolveLangPreference(
  primary: string[] | undefined,
  fallback: string[] | undefined,
): string[] {
  if (primary && primary.length > 0) return primary;
  if (fallback && fallback.length > 0) return fallback;
  return ["English"];
}

function isJapanese(lang: string): boolean {
  const l = lang.trim().toLowerCase();
  return l === "ja" || l === "jpn" || l === "jp" || l === "japanese";
}

function isLoopback(url: string): boolean {
  return /^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])[:/]/i.test(url);
}

function raceTimeout<T>(p: Promise<T>, ms: number): Promise<T | null> {
  return Promise.race([
    p,
    new Promise<null>((resolve) => setTimeout(() => resolve(null), ms)),
  ]);
}

async function resolveVideoHash(
  src: PlayerSrc,
): Promise<{ videoHash?: string; videoSize?: number }> {
  if (isLoopback(src.url)) return {};
  if (!src.url || src.url.startsWith("blob:")) return {};
  try {
    const mh = await raceTimeout(
      invoke<{ hash: string; size: number }>("compute_moviehash", {
        url: src.url,
        headers: src.headers,
        size: src.streamRef?.size ?? undefined,
      }),
      1800,
    );
    if (mh?.hash) return { videoHash: mh.hash, videoSize: mh.size };
  } catch {
    return {};
  }
  return {};
}

function labelForTrack(r: { title?: string; source: string; release?: string | null }): string {
  const sourceLabel =
    r.source === "opensubtitles"
      ? "OpenSubtitles"
      : r.source === "wyzie"
        ? "Wyzie"
        : r.source === "addon"
          ? r.title || "Addon"
          : r.source;
  const release = r.release?.trim();
  if (release && release !== r.title) {
    return `${sourceLabel} · ${release}`;
  }
  if (r.title && r.title !== sourceLabel && r.source !== "addon") {
    return `${sourceLabel} · ${r.title}`;
  }
  return sourceLabel;
}
