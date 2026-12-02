import type { IptvChannel } from "./types";

const EXTINF = "#EXTINF:";
const EXTGRP = "#EXTGRP:";
const EXTVLCOPT = "#EXTVLCOPT:";
const KODIPROP = "#KODIPROP:";

const DECORATIVE_RUN_RE = /^[#=─━▓█▀▄░♦◆■▼▲★☆\-_*+~|·•:.\s]+$/;
const HAS_ALNUM_RE = /[\p{L}\p{N}]/u;

export function parseM3u(text: string, baseId: string): IptvChannel[] {
  const out: IptvChannel[] = [];
  let pending: PendingEntry | null = null;
  let stickyGroup: string | null = null;
  let autoIndex = 0;
  const len = text.length;
  let pos = len > 0 && text.charCodeAt(0) === 0xfeff ? 1 : 0;

  while (pos < len) {
    let nl = text.indexOf("\n", pos);
    if (nl < 0) nl = len;
    const raw = text.slice(pos, nl);
    pos = nl + 1;
    const line = raw.trim();
    if (!line) continue;
    if (line.charCodeAt(0) === 35 /* '#' */) {
      if (line.startsWith("#EXTM3U")) continue;
      if (line.startsWith(EXTINF)) {
        pending = parseExtinf(line.slice(EXTINF.length));
        continue;
      }
      if (line.startsWith(EXTGRP)) {
        const g = line.slice(EXTGRP.length).trim();
        stickyGroup = g || null;
        if (pending) pending.attrs["group-title"] = g;
        continue;
      }
      if (line.startsWith(EXTVLCOPT)) {
        if (pending) captureVlcOpt(line.slice(EXTVLCOPT.length), pending.attrs);
        continue;
      }
      if (line.startsWith(KODIPROP)) {
        if (pending) captureKodiProp(line.slice(KODIPROP.length), pending.attrs);
        continue;
      }
      continue;
    }
    const pipe = line.indexOf("|");
    const url = pipe >= 0 ? line.slice(0, pipe) : line;
    if (!pending) {
      pending = {
        durationSec: null,
        title: url,
        attrs: {},
      };
    }
    if (pipe >= 0) capturePipeOpts(line.slice(pipe + 1), pending.attrs);
    const displayName = pending.attrs["tvg-name"] || pending.title || `Channel ${autoIndex}`;
    if (isDecorativeRow(displayName)) {
      pending = null;
      continue;
    }
    const tvgId = pending.attrs["tvg-id"] || pending.attrs["tvg-chno"] || null;
    const id = `${baseId}::${tvgId || pending.attrs["tvg-name"] || pending.title || `ch-${autoIndex}`}::${autoIndex}`;
    autoIndex += 1;
    out.push({
      id,
      tvgId,
      name: displayName,
      logo: pending.attrs["tvg-logo"] || pending.attrs["logo"] || null,
      group: pending.attrs["group-title"] || pending.attrs["group"] || stickyGroup || null,
      url,
      catchupSource: pending.attrs["catchup-source"] || pending.attrs["catchup"] || null,
      durationSec: pending.durationSec,
      attrs: pending.attrs,
    });
    pending = null;
  }
  return out;
}

function isDecorativeRow(name: string): boolean {
  const trimmed = name.trim();
  if (trimmed.length === 0) return true;
  if (DECORATIVE_RUN_RE.test(trimmed)) return true;
  return !HAS_ALNUM_RE.test(trimmed);
}

type PendingEntry = {
  durationSec: number | null;
  title: string;
  attrs: Record<string, string>;
};

function parseExtinf(rest: string): PendingEntry {
  const commaIdx = attrTitleSplit(rest);
  const attrsEnd = commaIdx >= 0 ? commaIdx : rest.length;
  const titlePart = commaIdx >= 0 ? rest.slice(commaIdx + 1).trim() : "";
  let durationSec: number | null = null;
  const attrs: Record<string, string> = {};
  let i = 0;
  let tokenIdx = 0;
  while (i < attrsEnd) {
    while (i < attrsEnd && rest.charCodeAt(i) <= 32) i++;
    if (i >= attrsEnd) break;
    let j = i;
    let inQuote = false;
    while (j < attrsEnd) {
      const c = rest.charCodeAt(j);
      if (c === 34 /* '"' */) {
        inQuote = !inQuote;
      } else if (!inQuote && c <= 32) {
        break;
      }
      j++;
    }
    const eq = rest.indexOf("=", i);
    if (eq < 0 || eq >= j) {
      if (tokenIdx === 0) {
        const n = Number.parseFloat(rest.slice(i, j));
        if (!Number.isNaN(n) && n > 0) durationSec = n;
      }
    } else {
      const key = rest.slice(i, eq).toLowerCase();
      let vStart = eq + 1;
      let vEnd = j;
      if (vStart < vEnd && rest.charCodeAt(vStart) === 34) vStart++;
      if (vEnd > vStart && rest.charCodeAt(vEnd - 1) === 34) vEnd--;
      attrs[key] = rest.slice(vStart, vEnd);
    }
    tokenIdx++;
    i = j + 1;
  }
  return { durationSec, title: titlePart, attrs };
}

function attrTitleSplit(s: string): number {
  let inQuote = false;
  let lastQuoteClose = -1;
  for (let i = 0; i < s.length; i++) {
    if (s[i] !== '"') continue;
    if (inQuote) lastQuoteClose = i;
    inQuote = !inQuote;
  }
  const after = firstUnquotedComma(s, lastQuoteClose >= 0 ? lastQuoteClose + 1 : 0);
  if (after >= 0) return after;
  return firstUnquotedComma(s, 0);
}

function firstUnquotedComma(s: string, start: number): number {
  let inQuote = false;
  for (let i = start; i < s.length; i++) {
    const c = s[i];
    if (c === '"') inQuote = !inQuote;
    else if (c === "," && !inQuote) return i;
  }
  return -1;
}

function captureVlcOpt(rest: string, attrs: Record<string, string>): void {
  const eq = rest.indexOf("=");
  if (eq < 0) return;
  const key = rest.slice(0, eq).trim().toLowerCase();
  const val = rest.slice(eq + 1).trim().replace(/^"|"$/g, "");
  if (!val) return;
  if (key === "http-user-agent") attrs["vlcopt-user-agent"] = val;
  else if (key === "http-referrer") attrs["vlcopt-referrer"] = val;
}

function safeDecode(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

function capturePipeOpts(rest: string, attrs: Record<string, string>): void {
  for (const pair of rest.split("&")) {
    const eq = pair.indexOf("=");
    if (eq < 0) continue;
    const key = pair.slice(0, eq).trim().toLowerCase();
    const val = safeDecode(pair.slice(eq + 1).trim());
    if (!val) continue;
    if (key === "user-agent" && !attrs["vlcopt-user-agent"]) attrs["vlcopt-user-agent"] = val;
    else if ((key === "referer" || key === "referrer") && !attrs["vlcopt-referrer"]) attrs["vlcopt-referrer"] = val;
    else if (key === "cookie" && !attrs["vlcopt-cookie"]) attrs["vlcopt-cookie"] = val;
  }
}

function captureKodiProp(rest: string, attrs: Record<string, string>): void {
  const eq = rest.indexOf("=");
  if (eq < 0) return;
  const key = rest.slice(0, eq).trim().toLowerCase();
  const val = rest.slice(eq + 1).trim();
  if (!val) return;
  if (key === "inputstream.adaptive.license_type") attrs["kodiprop-license-type"] = val;
  else if (key === "inputstream.adaptive.license_key") attrs["kodiprop-license-key"] = val;
}

export function groupChannels(channels: IptvChannel[]): Map<string, IptvChannel[]> {
  const map = new Map<string, IptvChannel[]>();
  for (const ch of channels) {
    const key = ch.group || "Uncategorized";
    const arr = map.get(key);
    if (arr) arr.push(ch);
    else map.set(key, [ch]);
  }
  return map;
}

export function deriveEpgFromGetPhp(playlistUrl: string): string | null {
  const urls = deriveEpgUrls(playlistUrl);
  return urls[0] ?? null;
}

export function deriveEpgUrls(playlistUrl: string): string[] {
  try {
    const u = new URL(playlistUrl);
    const isXtream =
      u.pathname.endsWith("get.php") || u.pathname.endsWith("player_api.php");
    if (!isXtream) return [];
    const username = u.searchParams.get("username");
    const password = u.searchParams.get("password");
    if (!username || !password) return [];
    const base = `${u.protocol}//${u.host}`;
    const xmltv = new URL(`${base}/xmltv.php`);
    xmltv.searchParams.set("username", username);
    xmltv.searchParams.set("password", password);
    const getPhp = new URL(`${base}/get.php`);
    getPhp.searchParams.set("username", username);
    getPhp.searchParams.set("password", password);
    getPhp.searchParams.set("type", "epg");
    return [xmltv.toString(), getPhp.toString()];
  } catch {
    return [];
  }
}
