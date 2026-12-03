import { invoke } from "@tauri-apps/api/core";
import type { DebridStore } from "@/lib/debrid/types";
import { resolveStream } from "@/lib/streams/resolve";
import type { ScoredStream } from "@/lib/streams/types";

export type ProbedTrack = {
  index: number;
  codec: string;
  language: string | null;
  title: string | null;
  channels: number | null;
  forced: boolean;
  defaultTrack: boolean;
};

export type ProbedMediaTracks = {
  audio: ProbedTrack[];
  subtitles: ProbedTrack[];
};

export type ProbeResult =
  | { ok: true; tracks: ProbedMediaTracks }
  | { ok: false; reason: "desktop-only" | "p2p-unprobed" | "failed"; detail?: string };

const probeCache = new Map<string, ProbedMediaTracks>();
const isTauri = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

export function streamProbeKey(stream: ScoredStream): string {
  return (
    stream.infoHash?.toLowerCase() ||
    stream.url ||
    `${stream.addonId}:${stream.parsedTitle}:${stream.size ?? 0}`
  );
}

export function getCachedProbedTracks(stream: ScoredStream): ProbedMediaTracks | null {
  return probeCache.get(streamProbeKey(stream)) ?? null;
}

const LANG_DISPLAY: Record<string, string> = {
  fr: "Français",
  fre: "Français",
  fra: "Français",
  en: "Anglais",
  eng: "Anglais",
  ja: "Japonais",
  jpn: "Japonais",
  es: "Espagnol",
  spa: "Espagnol",
  de: "Allemand",
  ger: "Allemand",
  deu: "Allemand",
  it: "Italien",
  ita: "Italien",
  pt: "Portugais",
  por: "Portugais",
  ru: "Russe",
  rus: "Russe",
  ko: "Coréen",
  kor: "Coréen",
  zh: "Chinois",
  chi: "Chinois",
  zho: "Chinois",
  ar: "Arabe",
  ara: "Arabe",
  und: "Inconnu",
};

function formatLangLabel(code: string | null): string {
  if (!code) return "Piste";
  const norm = code.trim().toLowerCase().split(/[-_]/)[0];
  return LANG_DISPLAY[norm] ?? code.toUpperCase();
}

function formatChannels(channels: number | null): string | null {
  if (!channels || channels <= 0) return null;
  if (channels >= 8) return "7.1";
  if (channels >= 6) return "5.1";
  if (channels === 2) return "2.0";
  if (channels === 1) return "1.0";
  return `${channels}ch`;
}

export function formatAudioTrack(track: ProbedTrack): string {
  const lang = formatLangLabel(track.language);
  const parts = [track.codec.toUpperCase(), formatChannels(track.channels)].filter(Boolean).join(" ");
  const title = track.title && !track.title.toLowerCase().includes(lang.toLowerCase()) ? ` (${track.title})` : "";
  return `${lang}${parts ? ` · ${parts}` : ""}${title}`;
}

export function formatSubtitleTrack(track: ProbedTrack): string {
  const lang = formatLangLabel(track.language);
  const flags: string[] = [];
  if (track.forced) flags.push("Forcés");
  if (track.title && !/forced|forcé/i.test(track.title)) flags.push(track.title);
  return flags.length > 0 ? `${lang} (${flags.join(" · ")})` : lang;
}

export async function probeStreamTracks(
  stream: ScoredStream,
  debrids: DebridStore[],
  hint?: { season?: number | null; episode?: number | null; absolute?: number | null },
  directUrlOverride?: string,
): Promise<ProbeResult> {
  const key = streamProbeKey(stream);
  const cached = probeCache.get(key);
  if (cached) return { ok: true, tracks: cached };
  if (!isTauri) return { ok: false, reason: "desktop-only" };

  let url = directUrlOverride?.trim() || "";
  let headers: Record<string, string> | undefined =
    stream.behaviorHints?.proxyHeaders?.request ?? stream.behaviorHints?.headers;

  if (!url) {
    if (stream.url && /^https?:\/\//i.test(stream.url)) {
      url = stream.url;
    } else if (debrids.length > 0) {
      const cachedMap = stream.cached ?? {};
      const libMap = stream.inLibrary ?? {};
      const anyCached = debrids.some((d) => cachedMap[d.slug] || libMap[d.slug]);
      if (!anyCached) {
        return { ok: false, reason: "p2p-unprobed" };
      }
      const ac = new AbortController();
      const timer = window.setTimeout(() => ac.abort(), 6000);
      const resolveHint = hint
        ? {
            season: hint.season ?? null,
            episode: hint.episode ?? null,
            absolute: hint.absolute ?? null,
          }
        : undefined;
      try {
        const res = await resolveStream(stream, debrids, ac.signal, false, false, resolveHint);
        if (!res.ok) return { ok: false, reason: "failed", detail: res.code };
        url = res.data.url;
        headers = res.data.headers ?? headers;
      } finally {
        window.clearTimeout(timer);
      }
    } else {
      return { ok: false, reason: "p2p-unprobed" };
    }
  }

  try {
    const tracks = await invoke<ProbedMediaTracks>("probe_media_tracks", {
      url,
      headers: headers && Object.keys(headers).length > 0 ? headers : null,
    });
    probeCache.set(key, tracks);
    return { ok: true, tracks };
  } catch (e) {
    return { ok: false, reason: "failed", detail: e instanceof Error ? e.message : String(e) };
  }
}
