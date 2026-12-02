import type { EpgChannelMeta, EpgProgram, XmltvParseResult } from "./types";

const MAX_BYTES = 200 * 1024 * 1024;
const CONNECT_TIMEOUT_MS = 30_000;
const STALL_TIMEOUT_MS = 25_000;

async function iptvFetch(url: string, signal: AbortSignal): Promise<Response> {
  if (typeof window !== "undefined" && "__TAURI_INTERNALS__" in window) {
    const { fetch: tauriFetch } = await import("@tauri-apps/plugin-http");
    try {
      return await tauriFetch(url, {
        method: "GET",
        headers: {
          "User-Agent": "VLC/3.0.20 LibVLC/3.0.20",
          Accept: "application/xml, text/xml, application/octet-stream, */*",
        },
        connectTimeout: CONNECT_TIMEOUT_MS,
        maxRedirections: 5,
        signal,
      } as unknown as RequestInit);
    } catch (e) {
      if (!/scope|not allowed/i.test(String(e))) throw e;
      const { safeFetch } = await import("@/lib/safe-fetch");
      return safeFetch(url, {
        signal,
        headers: {
          "User-Agent": "VLC/3.0.20 LibVLC/3.0.20",
          Accept: "application/xml, text/xml, application/octet-stream, */*",
        },
      });
    }
  }
  return fetch(url, { cache: "no-store", signal });
}

export async function fetchAndParseXmltv(
  url: string,
  onProgress?: (programs: EpgProgram[], channelMeta: Map<string, EpgChannelMeta>) => void,
): Promise<XmltvParseResult> {
  const ac = new AbortController();
  let stallTimer: ReturnType<typeof setTimeout> | null = null;
  const armStall = () => {
    if (stallTimer) clearTimeout(stallTimer);
    stallTimer = setTimeout(() => {
      console.warn(`[epg] stalled for ${STALL_TIMEOUT_MS}ms, aborting ${url}`);
      ac.abort();
    }, STALL_TIMEOUT_MS);
  };
  armStall();
  console.info(`[epg] GET ${url}`);
  try {
    const res = await iptvFetch(url, ac.signal);
    armStall();
    if (!res.ok) throw new Error(`EPG fetch failed: ${res.status} ${res.statusText}`);
    console.info(
      `[epg] response status=${res.status} type=${res.headers.get("content-type") ?? "?"} len=${res.headers.get("content-length") ?? "?"} enc=${res.headers.get("content-encoding") ?? "none"}`,
    );
    const rawReader = res.body?.getReader();
    if (!rawReader) {
      const text = await res.text();
      console.info(`[epg] non-stream body head: ${text.slice(0, 200).replace(/\s+/g, " ")}`);
      const out = parseXmltv(text);
      console.info(`[epg] parsed ${out.programs.length} programs (non-stream) from ${url}`);
      return out;
    }
    let received = 0;
    const first = await rawReader.read();
    armStall();
    let reader = rawReader;
    if (!first.done && first.value) {
      received += first.value.byteLength;
      if (first.value[0] === 0x1f && first.value[1] === 0x8b) {
        console.info("[epg] gzip payload detected, inflating");
        const firstChunk = first.value;
        reader = new ReadableStream<Uint8Array>({
          start(c) {
            c.enqueue(firstChunk);
          },
          async pull(c) {
            const { value, done } = await rawReader.read();
            armStall();
            if (done) {
              c.close();
              return;
            }
            if (value) {
              received += value.byteLength;
              if (received > MAX_BYTES) {
                c.error(new Error("EPG exceeds 200MB limit"));
                return;
              }
              c.enqueue(value);
            }
          },
        })
          .pipeThrough(new DecompressionStream("gzip"))
          .getReader();
      }
    }
    const passthrough = reader === rawReader;
    const decoder = new TextDecoder("utf-8");
    let buffer = "";
    let lastLog = Date.now();
    let headLogged = false;
    const startedAt = Date.now();
    const out: EpgProgram[] = [];
    const channelMeta = new Map<string, EpgChannelMeta>();
    if (passthrough && !first.done && first.value) {
      buffer += decoder.decode(first.value, { stream: true });
    }
    while (true) {
      const { value, done } = await reader.read();
      armStall();
      if (done) break;
      if (!value) continue;
      if (passthrough) {
        received += value.byteLength;
        if (received > MAX_BYTES) throw new Error("EPG exceeds 200MB limit");
      }
      buffer += decoder.decode(value, { stream: true });
      if (!headLogged && buffer.length >= 200) {
        headLogged = true;
        console.info(`[epg] body head: ${buffer.slice(0, 200).replace(/\s+/g, " ")}`);
      }
      const prevLen = out.length;
      buffer = drainBlocks(buffer, out, channelMeta);
      const now = Date.now();
      if (now - lastLog > 3000) {
        const mb = (received / 1024 / 1024).toFixed(1);
        const sec = ((now - startedAt) / 1000).toFixed(1);
        console.info(`[epg] downloading… ${mb}MB · ${out.length} programs · ${sec}s`);
        lastLog = now;
        if (onProgress && out.length > prevLen) onProgress(out.slice(prevLen), channelMeta);
      }
    }
    buffer += decoder.decode();
    drainBlocks(buffer, out, channelMeta);
    const totalSec = ((Date.now() - startedAt) / 1000).toFixed(1);
    console.info(`[epg] parsed ${out.length} programs, ${channelMeta.size} channel defs, ${(received / 1024 / 1024).toFixed(1)}MB in ${totalSec}s from ${url}`);
    return { programs: out, channelMeta };
  } finally {
    if (stallTimer) clearTimeout(stallTimer);
  }
}

export function parseXmltv(text: string): XmltvParseResult {
  const programs: EpgProgram[] = [];
  const channelMeta = new Map<string, EpgChannelMeta>();
  drainBlocks(text, programs, channelMeta);
  return { programs, channelMeta };
}

const CDATA_RE = /<!\[CDATA\[([\s\S]*?)\]\]>/g;
const ENTITY_RE = /&(lt|gt|quot|apos|amp|#x[0-9a-fA-F]+|#\d+);/g;

function replaceEntity(match: string, body: string): string {
  switch (body) {
    case "lt":
      return "<";
    case "gt":
      return ">";
    case "quot":
      return '"';
    case "apos":
      return "'";
    case "amp":
      return "&";
    default:
      if (body.charCodeAt(0) === 35 /* '#' */) {
        const cp =
          body.charCodeAt(1) === 120 /* 'x' */
            ? Number.parseInt(body.slice(2), 16)
            : Number(body.slice(1));
        return Number.isFinite(cp) ? String.fromCodePoint(cp) : match;
      }
      return match;
  }
}

function drainBlocks(
  buffer: string,
  out: EpgProgram[],
  channelMeta: Map<string, EpgChannelMeta>,
): string {
  let pos = 0;
  let searchCh = true;
  while (true) {
    const chIdx = searchCh ? buffer.indexOf("<channel ", pos) : -1;
    if (chIdx < 0) searchCh = false;
    const prIdx = buffer.indexOf("<programme", pos);
    if (chIdx < 0 && prIdx < 0) {
      return pos === 0 ? trimLeftover(buffer) : trimLeftover(buffer.slice(pos));
    }
    const channelFirst = chIdx >= 0 && (prIdx < 0 || chIdx < prIdx);
    if (channelFirst) {
      const close = buffer.indexOf("</channel>", chIdx + 9);
      if (close < 0) return pos === 0 && chIdx === 0 ? buffer : buffer.slice(chIdx);
      parseChannelRange(buffer, chIdx, close, channelMeta);
      pos = close + 10; // "</channel>".length
      continue;
    }
    const closeOpen = buffer.indexOf(">", prIdx + 10);
    if (closeOpen < 0) return pos === 0 && prIdx === 0 ? buffer : buffer.slice(prIdx);
    const endIdx = buffer.indexOf("</programme>", closeOpen + 1);
    if (endIdx < 0) return pos === 0 && prIdx === 0 ? buffer : buffer.slice(prIdx);
    const prog = parseProgrammeRange(buffer, prIdx, closeOpen, endIdx);
    if (prog) out.push(prog);
    pos = endIdx + 12; // "</programme>".length
  }
}

function trimLeftover(buffer: string): string {
  return buffer.length > 64 ? buffer.slice(-64) : buffer;
}

function parseChannelRange(
  src: string,
  start: number,
  end: number,
  channelMeta: Map<string, EpgChannelMeta>,
): void {
  const openClose = src.indexOf(">", start + 9);
  const attrEnd = openClose >= 0 && openClose < end ? openClose : end;
  const id = findAttr(src, start + 9, attrEnd, "id");
  if (!id) return;
  const body = attrEnd < end ? src.slice(attrEnd + 1, end) : "";
  const displayName = body ? childTextLocal(body, "display-name") : null;
  const icon = body ? childAttrLocal(body, "icon", "src") : null;
  if (channelMeta.has(id) && !displayName && !icon) return;
  channelMeta.set(id, { displayName, icon });
}

function parseProgrammeRange(
  src: string,
  start: number,
  closeOpen: number,
  end: number,
): EpgProgram | null {
  const startAttr = findAttr(src, start + 10, closeOpen, "start");
  const stopAttr = findAttr(src, start + 10, closeOpen, "stop");
  const channel = findAttr(src, start + 10, closeOpen, "channel");
  if (!startAttr || !stopAttr || !channel) return null;
  const startMs = parseXmltvTime(startAttr);
  const endMs = parseXmltvTime(stopAttr);
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) return null;
  const body = src.slice(closeOpen + 1, end);
  return {
    channelTvgId: channel,
    title: childTextLocal(body, "title") || "Untitled",
    description: childTextLocal(body, "desc"),
    category: childTextLocal(body, "category"),
    iconUrl: childAttrLocal(body, "icon", "src"),
    startMs,
    endMs,
  };
}

function isWordCharCode(c: number): boolean {
  return (
    (c >= 65 && c <= 90) ||
    (c >= 97 && c <= 122) ||
    (c >= 48 && c <= 57) ||
    c === 95
  );
}

function findAttr(src: string, start: number, end: number, name: string): string | null {
  const needle = `${name}="`;
  const nLen = needle.length;
  let idx = start;
  while (idx < end) {
    const found = src.indexOf(needle, idx);
    if (found < 0 || found + nLen > end) return null;
    if (found === start || !isWordCharCode(src.charCodeAt(found - 1))) {
      const valStart = found + nLen;
      const valEnd = src.indexOf('"', valStart);
      if (valEnd < 0 || valEnd > end) return null;
      return src.slice(valStart, valEnd);
    }
    idx = found + 1;
  }
  return null;
}

function childTextLocal(body: string, tag: string): string | null {
  const openNeedle = `<${tag}`;
  const open = body.indexOf(openNeedle);
  if (open < 0) return null;
  const openClose = body.indexOf(">", open + openNeedle.length);
  if (openClose < 0) return null;
  const closeTag = `</${tag}>`;
  const close = body.indexOf(closeTag, openClose + 1);
  if (close < 0) return null;
  const raw = body.slice(openClose + 1, close);
  const unCdata = raw.indexOf("<![CDATA[") >= 0 ? stripCdata(raw) : raw;
  const decoded = unCdata.indexOf("&") >= 0 ? decode(unCdata) : unCdata;
  const trimmed = decoded.trim();
  return trimmed || null;
}

function childAttrLocal(body: string, tag: string, attrName: string): string | null {
  const openNeedle = `<${tag}`;
  const open = body.indexOf(openNeedle);
  if (open < 0) return null;
  const openClose = body.indexOf(">", open + openNeedle.length);
  if (openClose < 0) return null;
  return findAttr(body, open + openNeedle.length, openClose, attrName);
}

function stripCdata(s: string): string {
  return s.replace(CDATA_RE, (_, inner: string) => inner);
}

function decode(s: string): string {
  return s.replace(ENTITY_RE, replaceEntity);
}

function digits2(s: string, i: number): number {
  const a = s.charCodeAt(i) - 48;
  const b = s.charCodeAt(i + 1) - 48;
  if (a < 0 || a > 9 || b < 0 || b > 9) return -1;
  return a * 10 + b;
}

const dayUtcCache = new Map<number, number>();

export function parseXmltvTime(s: string): number {
  if (s.length < 14) return Number.NaN;
  const yHi = digits2(s, 0);
  const yLo = digits2(s, 2);
  const mo = digits2(s, 4);
  const d = digits2(s, 6);
  const h = digits2(s, 8);
  const mi = digits2(s, 10);
  const sec = digits2(s, 12);
  if (yHi < 0 || yLo < 0 || mo < 0 || d < 0 || h < 0 || mi < 0 || sec < 0) return Number.NaN;
  const y = yHi * 100 + yLo;
  let offsetMin = 0;
  let i = 14;
  while (i < s.length && s.charCodeAt(i) <= 32) i++;
  if (i + 5 <= s.length) {
    const signChar = s.charCodeAt(i);
    if (signChar === 43 || signChar === 45) {
      const th = digits2(s, i + 1);
      const tm = digits2(s, i + 3);
      if (th >= 0 && tm >= 0) {
        offsetMin = (signChar === 45 ? -1 : 1) * (th * 60 + tm);
      }
    }
  }
  const dayKey = y * 10000 + mo * 100 + d;
  let dayMs = dayUtcCache.get(dayKey);
  if (dayMs === undefined) {
    dayMs = Date.UTC(y, mo - 1, d, 0, 0, 0);
    if (dayUtcCache.size >= 512) dayUtcCache.clear();
    dayUtcCache.set(dayKey, dayMs);
  }
  return dayMs + ((h * 60 + mi) * 60 + sec - offsetMin * 60) * 1000;
}

export function indexProgramsByChannel(programs: EpgProgram[]): Map<string, EpgProgram[]> {
  const map = new Map<string, EpgProgram[]>();
  for (const p of programs) {
    const arr = map.get(p.channelTvgId);
    if (arr) arr.push(p);
    else map.set(p.channelTvgId, [p]);
  }
  for (const arr of map.values()) {
    arr.sort((a, b) => a.startMs - b.startMs);
  }
  return map;
}

export function findCurrent(arr: EpgProgram[] | undefined, nowMs: number): {
  current: EpgProgram | null;
  next: EpgProgram | null;
} {
  if (!arr || arr.length === 0) return { current: null, next: null };
  // Binary search for the last programme that has started, rather than for one
  // that brackets `nowMs`: guides merged from several sources overlap, and a
  // block running around its own parts made a two-ended search walk past it and
  // report nothing on air.
  let lo = 0;
  let hi = arr.length - 1;
  let started = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (arr[mid].startMs <= nowMs) {
      started = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  // Everything before `started` has already begun, so the first one still to
  // come sits right after it.
  const next = arr[started + 1] ?? null;
  for (let i = started; i >= 0; i--) {
    if (nowMs < arr[i].endMs) return { current: arr[i], next };
  }
  return { current: null, next };
}
