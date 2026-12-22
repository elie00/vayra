import { useState } from "react";
import { useT } from "@/lib/i18n";

export type SpoilerSegment = { kind: "text" | "spoiler"; value: string };

const SPOILER_TOKEN_RE = /\|\|([^|]+?)\|\|/g;

export function parseSpoilerText(text: string): SpoilerSegment[] {
  if (!text.includes("||")) return [{ kind: "text", value: text }];
  const segments: SpoilerSegment[] = [];
  let cursor = 0;
  for (const match of text.matchAll(SPOILER_TOKEN_RE)) {
    const start = match.index ?? 0;
    if (start > cursor) {
      segments.push({ kind: "text", value: text.slice(cursor, start) });
    }
    const inner = match[1]?.trim();
    if (inner) {
      segments.push({ kind: "spoiler", value: inner });
    }
    cursor = start + match[0].length;
  }
  if (cursor < text.length) {
    segments.push({ kind: "text", value: text.slice(cursor) });
  }
  return segments.length > 0 ? segments : [{ kind: "text", value: text }];
}

/**
 * Renders chat text with click-to-reveal `||spoiler||` protection so Watch Party
 * and Salons messages never leak plot twists unexpectedly.
 */
export function SpoilerText({ text }: { text: string }) {
  const t = useT();
  const [revealed, setRevealed] = useState<Record<number, boolean>>({});
  const segments = parseSpoilerText(text);

  if (segments.length === 1 && segments[0].kind === "text") {
    return <>{text}</>;
  }

  return (
    <>
      {segments.map((seg, idx) => {
        if (seg.kind === "text") return <span key={idx}>{seg.value}</span>;
        const shown = revealed[idx] === true;
        return (
          <button
            key={idx}
            type="button"
            aria-pressed={shown}
            aria-label={shown ? seg.value : t("Reveal spoiler")}
            onClick={() => setRevealed((cur) => ({ ...cur, [idx]: !cur[idx] }))}
            className={`mx-0.5 inline rounded px-1.5 py-0.5 text-start align-baseline transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60 ${
              shown
                ? "bg-white/12 text-inherit"
                : "bg-ink-subtle/35 text-transparent select-none hover:bg-ink-subtle/50"
            }`}
            title={shown ? undefined : t("Spoiler (tap to reveal)")}
          >
            <span aria-hidden={!shown}>{seg.value}</span>
          </button>
        );
      })}
    </>
  );
}
