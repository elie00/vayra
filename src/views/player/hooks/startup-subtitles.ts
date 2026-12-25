import { categoryForMeta, resolveEffectivePrefs } from "@/lib/player-prefs";
import type { Settings } from "@/lib/settings";
import { isLocalEngineUrl } from "@/lib/stremio-server";
import { normalizeLang } from "@/lib/subtitles/language";
import type { PlayerSrc } from "@/lib/view";

// A subtitle enabled after opening an MKV can make mpv fetch an earlier range.
// Hint only the first language. The normal track picker still applies filters,
// overrides, and external subtitle selection when the track list is available.
export function startupSubtitleLanguage(src: PlayerSrc, url: string, settings: Settings): string | undefined {
  if (!isLocalEngineUrl(url) || src.subtitlePreselect || settings.forcedSubsWhenNativeAudio) return;
  const category = categoryForMeta(src.meta);
  const prefs = resolveEffectivePrefs({
    metaId: src.meta.id, category, season: src.episode?.season, episode: src.episode?.episode,
    edition: src.streamRef?.edition,
  });
  if (prefs.subsOff ?? settings.subtitlesOffByDefault) return;
  const code = normalizeLang(prefs.subLang || settings.preferredSubLangs?.[0] || settings.preferredLanguages?.[0]);
  if (code === "ja" && category !== "anime" && !prefs.subLang) return;
  return /^[a-z]{2}$/.test(code) ? code : undefined;
}
