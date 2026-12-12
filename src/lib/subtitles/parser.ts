import { safeFetch as fetch } from "@/lib/safe-fetch";

export type SubPosition = "top" | "bottom";

export type SubTextRun = { text: string; italic?: boolean };

export type SubCue = {
  start: number;
  end: number;
  text: string;
  position?: SubPosition;
  runs?: SubTextRun[][];
};

export type SubFormat = "srt" | "vtt" | "ass" | "ssa" | "sub";

export async function fetchAndParse(url: string): Promise<SubCue[]> {
  const res = await fetch(url, { method: "GET" });
  if (!res.ok) throw new Error(`subtitle fetch ${res.status}`);
  const buf = await res.arrayBuffer();
  const text = decodeText(new Uint8Array(buf));
  return parseSubtitle(text);
}

export function parseSubtitle(raw: string, format?: SubFormat): SubCue[] {
  const text = raw
    .replace(/^﻿/, "")
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n")
    // A separator line padded with spaces is common in the wild and stops blocks
    // splitting, which swallowed every cue after the first in that run.
    .replace(/^[ \t]+$/gm, "");
  const fmt = format ?? detectFormat(text);
  if (fmt === "vtt") return parseVtt(text);
  if (fmt === "ass" || fmt === "ssa") return parseAss(text);
  return parseSrt(text);
}

function detectFormat(text: string): SubFormat {
  const head = text.slice(0, 200).trim();
  if (/^WEBVTT/i.test(head)) return "vtt";
  if (/\[Script Info\]/i.test(head) || /^\[V4\+? Styles\]/im.test(text)) return "ass";
  return "srt";
}

function parseSrt(text: string): SubCue[] {
  const cues: SubCue[] = [];
  const blocks = text.split(/\n{2,}/);
  for (const block of blocks) {
    const lines = block.split("\n").filter((l) => l.length > 0);
    if (lines.length < 2) continue;
    let timingIdx = 0;
    if (/^\d+$/.test(lines[0].trim())) timingIdx = 1;
    const timing = lines[timingIdx];
    const m = timing?.match(
      /(\d{1,2}):(\d{2}):(\d{2})[,.](\d{1,3})\s*-->\s*(\d{1,2}):(\d{2}):(\d{2})[,.](\d{1,3})/,
    );
    if (!m) continue;
    const start = toSec(m[1], m[2], m[3], m[4]);
    const end = toSec(m[5], m[6], m[7], m[8]);
    const body = lines.slice(timingIdx + 1).join("\n");
    if (body.length === 0) continue;
    const parsed = parseInlineCueText(body);
    const cue: SubCue = { start, end, text: parsed.text };
    if (parsed.position) cue.position = parsed.position;
    if (parsed.runs) cue.runs = parsed.runs;
    cues.push(cue);
  }
  return cues.sort((a, b) => a.start - b.start);
}

function parseVtt(text: string): SubCue[] {
  const cues: SubCue[] = [];
  const stripped = text.replace(/^WEBVTT[^\n]*\n+/i, "");
  const blocks = stripped.split(/\n{2,}/);
  for (const block of blocks) {
    const lines = block.split("\n").filter((l) => l.length > 0);
    if (lines.length < 1) continue;
    let timingIdx = -1;
    for (let i = 0; i < lines.length; i++) {
      if (lines[i].includes("-->")) {
        timingIdx = i;
        break;
      }
    }
    if (timingIdx === -1) continue;
    const m = lines[timingIdx].match(
      /(?:(\d{1,2}):)?(\d{1,2}):(\d{2})[,.](\d{1,3})\s*-->\s*(?:(\d{1,2}):)?(\d{1,2}):(\d{2})[,.](\d{1,3})/,
    );
    if (!m) continue;
    const start = toSec(m[1] ?? "0", m[2], m[3], m[4]);
    const end = toSec(m[5] ?? "0", m[6], m[7], m[8]);
    const vttSettings = lines[timingIdx].slice((m.index ?? 0) + m[0].length).trim();
    const body = lines.slice(timingIdx + 1).join("\n");
    if (body.length === 0) continue;
    const parsed = parseInlineCueText(body, { vttSettings: vttSettings || undefined });
    const cue: SubCue = { start, end, text: parsed.text };
    if (parsed.position) cue.position = parsed.position;
    if (parsed.runs) cue.runs = parsed.runs;
    cues.push(cue);
  }
  return cues.sort((a, b) => a.start - b.start);
}

function parseAss(text: string): SubCue[] {
  const cues: SubCue[] = [];
  const eventsIdx = text.search(/\[Events\]/i);
  if (eventsIdx === -1) return cues;
  const eventsBlock = text.slice(eventsIdx);
  const lines = eventsBlock.split("\n");
  let format: string[] | null = null;
  for (const line of lines) {
    if (line.startsWith("Format:")) {
      format = line
        .slice(7)
        .split(",")
        .map((s) => s.trim().toLowerCase());
      continue;
    }
    if (!line.startsWith("Dialogue:")) continue;
    if (!format) continue;
    const startIdx = format.indexOf("start");
    const endIdx = format.indexOf("end");
    const textIdx = format.indexOf("text");
    if (startIdx === -1 || endIdx === -1 || textIdx === -1) continue;
    const parts = splitAssDialogue(line.slice(9), format.length);
    if (parts.length < format.length) continue;
    const start = parseAssTime(parts[startIdx]);
    const end = parseAssTime(parts[endIdx]);
    if (Number.isNaN(start) || Number.isNaN(end)) continue;
    const parsed = parseInlineCueText(parts[textIdx], { isAss: true });
    if (parsed.text.length === 0) continue;
    const cue: SubCue = { start, end, text: parsed.text };
    if (parsed.position) cue.position = parsed.position;
    if (parsed.runs) cue.runs = parsed.runs;
    cues.push(cue);
  }
  return cues.sort((a, b) => a.start - b.start);
}

function splitAssDialogue(line: string, fields: number): string[] {
  const out: string[] = [];
  let i = 0;
  let buf = "";
  let count = 0;
  while (i < line.length) {
    const c = line[i];
    if (c === "," && count < fields - 1) {
      out.push(buf.trim());
      buf = "";
      count++;
    } else {
      buf += c;
    }
    i++;
  }
  out.push(buf);
  return out;
}

function parseAssTime(s: string): number {
  const m = s.match(/(\d+):(\d{2}):(\d{2})\.(\d{1,3})/);
  if (!m) return NaN;
  return toSec(m[1], m[2], m[3], (m[4] + "00").slice(0, 3));
}

function isTopVttSettings(settings: string | undefined): boolean {
  if (!settings) return false;
  const re = /(?:^|\s)line:(-?\d+(?:\.\d+)?)(%?)(?=\s|,|$)/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(settings)) !== null) {
    const val = parseFloat(m[1]);
    if (m[2] === "%") {
      if (val >= 0 && val <= 25) return true;
    } else if (Number.isInteger(val) && val >= 0 && val <= 3) {
      return true;
    }
  }
  return false;
}

function decodeHtmlEntities(s: string): string {
  return s
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
}

function trimLineRuns(lines: SubTextRun[][]): void {
  // Trim leading whitespace (including empty leading lines) to match String.prototype.trim().
  while (lines.length > 0) {
    const firstLine = lines[0];
    while (firstLine.length > 0) {
      const trimmed = firstLine[0].text.replace(/^\s+/, "");
      if (trimmed.length === 0) {
        firstLine.shift();
      } else {
        firstLine[0] = firstLine[0].italic ? { text: trimmed, italic: true } : { text: trimmed };
        break;
      }
    }
    if (firstLine.length === 0 && lines.length > 1) {
      lines.shift();
    } else {
      break;
    }
  }

  // Trim trailing whitespace (including empty trailing lines).
  while (lines.length > 0) {
    const lastLine = lines[lines.length - 1];
    while (lastLine.length > 0) {
      const last = lastLine[lastLine.length - 1];
      const trimmed = last.text.replace(/\s+$/, "");
      if (trimmed.length === 0) {
        lastLine.pop();
      } else {
        lastLine[lastLine.length - 1] = last.italic ? { text: trimmed, italic: true } : { text: trimmed };
        break;
      }
    }
    if (lastLine.length === 0 && lines.length > 1) {
      lines.pop();
    } else {
      break;
    }
  }
}

/**
 * Parse inline cue markup (ASS override tags, HTML italic tags, entities, and
 * WebVTT cue settings) into clean plain text, optional top alignment, and
 * optional per-line italic runs.
 */
export function parseInlineCueText(
  raw: string,
  opts?: { isAss?: boolean; vttSettings?: string },
): { text: string; position?: "top"; runs?: SubTextRun[][] } {
  const isAss = opts?.isAss === true;
  let isTop = isTopVttSettings(opts?.vttSettings);
  let italic = false;
  const lines: SubTextRun[][] = [[]];

  const appendText = (chunk: string) => {
    let normalized = chunk.replace(/\\N/g, "\n");
    if (isAss) {
      normalized = normalized.replace(/\\n/g, " ").replace(/\\h/g, " ");
    }
    const decoded = decodeHtmlEntities(normalized);
    const parts = decoded.split("\n");
    for (let i = 0; i < parts.length; i++) {
      if (i > 0) lines.push([]);
      const seg = parts[i];
      if (!seg) continue;
      const curLine = lines[lines.length - 1];
      const prev = curLine[curLine.length - 1];
      if (prev && Boolean(prev.italic) === italic) {
        prev.text += seg;
      } else {
        curLine.push(italic ? { text: seg, italic: true } : { text: seg });
      }
    }
  };

  const tagRe = /\{[^}]*\}|<[^>]+>/g;
  let lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = tagRe.exec(raw)) !== null) {
    if (m.index > lastIndex) {
      appendText(raw.slice(lastIndex, m.index));
    }
    const token = m[0];
    if (token.startsWith("{")) {
      if (/\\an[789](?!\d)/i.test(token)) {
        isTop = true;
      }
      const inner = token.slice(1, -1);
      const cmds = inner.split("\\");
      for (let i = 1; i < cmds.length; i++) {
        const cmd = cmds[i];
        if (/^i1(?!\d)/i.test(cmd)) {
          italic = true;
        } else if (/^i0(?!\d)/i.test(cmd) || /^r(?![a-z0-9])/i.test(cmd)) {
          italic = false;
        }
      }
    } else if (/^<\s*(i|em)(?:\s[^>]*)?>$/i.test(token) && !token.endsWith("/>")) {
      italic = true;
    } else if (/^<\s*\/\s*(i|em)\s*>$/i.test(token)) {
      italic = false;
    }
    lastIndex = m.index + token.length;
  }
  if (lastIndex < raw.length) {
    appendText(raw.slice(lastIndex));
  }

  if (isAss) {
    trimLineRuns(lines);
  }

  const text = lines.map((line) => line.map((r) => r.text).join("")).join("\n");
  const hasItalic = lines.some((line) => line.some((r) => r.italic === true && r.text.length > 0));

  const result: { text: string; position?: "top"; runs?: SubTextRun[][] } = { text };
  if (isTop) result.position = "top";
  if (hasItalic) result.runs = lines;
  return result;
}

function toSec(h: string, m: string, s: string, ms: string): number {
  const padded = (ms + "000").slice(0, 3);
  return parseInt(h, 10) * 3600 + parseInt(m, 10) * 60 + parseInt(s, 10) + parseInt(padded, 10) / 1000;
}

function decodeText(bytes: Uint8Array): string {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder("utf-16le").decode(bytes.slice(2));
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder("utf-16be").decode(bytes.slice(2));
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) return new TextDecoder("utf-8").decode(bytes.slice(3));
  try {
    const out = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    return out;
  } catch {
    return new TextDecoder("windows-1252").decode(bytes);
  }
}

/**
 * The cue to show at this moment, or null.
 *
 * Cues are sorted by start but may overlap — a sign or a song line held on
 * screen while dialogue comes and goes is ordinary in ASS. A plain binary search
 * on both ends walks past such a cue and reports nothing, so the subtitle
 * vanishes mid-line. Instead: binary search for the last cue that has started,
 * then walk back for the most recent one still running.
 */
export function findActiveCue(cues: SubCue[], timeSec: number): SubCue | null {
  if (cues.length === 0) return null;
  let lo = 0;
  let hi = cues.length - 1;
  let started = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (cues[mid].start <= timeSec) {
      started = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  for (let i = started; i >= 0; i--) {
    if (timeSec < cues[i].end) return cues[i];
  }
  return null;
}
