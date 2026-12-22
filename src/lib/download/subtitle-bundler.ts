import { invoke } from "@tauri-apps/api/core";
import { safeFetch } from "@/lib/safe-fetch";
import type { DownloadSubtitleRef } from "./downloads-store";

const MAX_BUNDLED_SUBS = 3;
const EXPIRED_LINK_RE =
  /\b(?:401|403|410)\b|expired|token\s+invalid|unauthorized|forbidden|signature\s+mismatch|link\s+has\s+expired/i;

export function isExpiredLinkError(error: unknown): boolean {
  const msg = error instanceof Error ? error.message : typeof error === "string" ? error : "";
  return EXPIRED_LINK_RE.test(msg);
}

function inferSubtitleExt(url: string, content: string): "srt" | "vtt" | "ass" {
  const cleanUrl = url.split("?")[0].toLowerCase();
  if (cleanUrl.endsWith(".vtt") || content.trimStart().startsWith("WEBVTT")) return "vtt";
  if (cleanUrl.endsWith(".ass") || cleanUrl.endsWith(".ssa") || content.includes("[Script Info]")) {
    return "ass";
  }
  return "srt";
}

/**
 * Fetches up to 3 external subtitle tracks and writes them as local sidecars
 * alongside the downloaded video so offline/airplane-mode playback keeps
 * subtitles without any network request.
 */
export async function bundleDownloadSubtitles(
  videoPath: string,
  subtitles: readonly DownloadSubtitleRef[],
  fetcher: (url: string) => Promise<{ ok: boolean; text: () => Promise<string> }> = (u) =>
    safeFetch(u),
): Promise<DownloadSubtitleRef[]> {
  if (!videoPath || subtitles.length === 0) return [...subtitles];

  const out: DownloadSubtitleRef[] = [];
  let bundledCount = 0;
  const usedLangs = new Map<string, number>();

  for (const sub of subtitles) {
    if (sub.localPath || !sub.url || !/^https?:\/\//i.test(sub.url) || bundledCount >= MAX_BUNDLED_SUBS) {
      out.push(sub);
      continue;
    }
    try {
      const res = await fetcher(sub.url);
      if (!res.ok) {
        out.push(sub);
        continue;
      }
      const content = await res.text();
      if (!content || content.trim().length < 8) {
        out.push(sub);
        continue;
      }
      const baseLang = (sub.lang || "sub").toLowerCase().replace(/[^a-z0-9_-]/g, "").slice(0, 8) || "sub";
      const dup = usedLangs.get(baseLang) ?? 0;
      usedLangs.set(baseLang, dup + 1);
      const langTag = dup === 0 ? baseLang : `${baseLang}-${dup + 1}`;
      const ext = inferSubtitleExt(sub.url, content);
      const localPath = await invoke<string>("download_write_subtitle_sidecar", {
        videoPath,
        lang: langTag,
        ext,
        content,
      });
      bundledCount += 1;
      out.push({ ...sub, localPath });
    } catch {
      out.push(sub);
    }
  }

  return out;
}
