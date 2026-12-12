import { describe, expect, it } from "vitest";
import { findActiveCue, parseInlineCueText, parseSubtitle, type SubCue } from "./parser";

describe("parseSubtitle — SRT", () => {
  it("reads a plain file", () => {
    const srt = `1
00:00:01,000 --> 00:00:03,500
Hello

2
00:00:04,000 --> 00:00:05,000
World`;
    expect(parseSubtitle(srt)).toEqual([
      { start: 1, end: 3.5, text: "Hello" },
      { start: 4, end: 5, text: "World" },
    ]);
  });

  it("keeps a two-line cue as two lines", () => {
    const srt = `1
00:00:01,000 --> 00:00:02,000
first
second`;
    expect(parseSubtitle(srt)[0].text).toBe("first\nsecond");
  });

  it("survives blank lines that are not quite blank", () => {
    // Plenty of files in the wild pad their separator line with a space, which
    // stops it splitting blocks.
    const srt = "1\n00:00:01,000 --> 00:00:02,000\nfirst\n \n2\n00:00:03,000 --> 00:00:04,000\nsecond";
    const cues = parseSubtitle(srt);
    expect(cues.map((c) => c.text)).toEqual(["first", "second"]);
  });

  it("strips markup without eating the line", () => {
    const srt = `1
00:00:01,000 --> 00:00:02,000
<i>He said &quot;go&quot;</i>`;
    const cue = parseSubtitle(srt)[0];
    expect(cue.text).toBe('He said "go"');
    expect(cue.runs).toEqual([[{ text: 'He said "go"', italic: true }]]);
  });

  it("detects top alignment from SRT ASS tags {\\an7}, {\\an8}, {\\an9}", () => {
    const srt = `1
00:00:01,000 --> 00:00:02,000
{\\an7}Top left

2
00:00:03,000 --> 00:00:04,000
{\\an8}Top center

3
00:00:05,000 --> 00:00:06,000
{\\an9}Top right

4
00:00:07,000 --> 00:00:08,000
{\\an2}Bottom center`;
    const cues = parseSubtitle(srt);
    expect(cues[0]).toEqual({ start: 1, end: 2, text: "Top left", position: "top" });
    expect(cues[1]).toEqual({ start: 3, end: 4, text: "Top center", position: "top" });
    expect(cues[2]).toEqual({ start: 5, end: 6, text: "Top right", position: "top" });
    expect(cues[3]).toEqual({ start: 7, end: 8, text: "Bottom center" });
    expect(cues[3].position).toBeUndefined();
  });

  it("parses HTML italics and ASS {\\i1}...{\\i0} and combined {\\an8\\i1} in SRT", () => {
    const srt = `1
00:00:01,000 --> 00:00:02,000
Hello <i>world</i> and <em>you</em>

2
00:00:03,000 --> 00:00:04,000
{\\i1}Whispering{\\i0} aloud

3
00:00:05,000 --> 00:00:06,000
{\\an8\\i1}Sign text{\\r} plain`;
    const cues = parseSubtitle(srt);
    expect(cues[0]).toEqual({
      start: 1,
      end: 2,
      text: "Hello world and you",
      runs: [[{ text: "Hello " }, { text: "world", italic: true }, { text: " and " }, { text: "you", italic: true }]],
    });
    expect(cues[1]).toEqual({
      start: 3,
      end: 4,
      text: "Whispering aloud",
      runs: [[{ text: "Whispering", italic: true }, { text: " aloud" }]],
    });
    expect(cues[2]).toEqual({
      start: 5,
      end: 6,
      text: "Sign text plain",
      position: "top",
      runs: [[{ text: "Sign text", italic: true }, { text: " plain" }]],
    });
  });
});

describe("parseSubtitle — WebVTT", () => {
  it("reads timestamps with and without an hour", () => {
    const vtt = `WEBVTT

00:01.000 --> 00:02.000
short

00:01:03.000 --> 00:01:04.000
long`;
    expect(parseSubtitle(vtt)).toEqual([
      { start: 1, end: 2, text: "short" },
      { start: 63, end: 64, text: "long" },
    ]);
  });

  it("skips a cue identifier line", () => {
    const vtt = `WEBVTT

intro
00:00:01.000 --> 00:00:02.000
Hello`;
    expect(parseSubtitle(vtt)[0]).toEqual({ start: 1, end: 2, text: "Hello" });
  });

  it("detects top alignment from VTT line cue settings", () => {
    const vtt = `WEBVTT

00:00:01.000 --> 00:00:02.000 line:10% align:middle
Top percent

00:00:03.000 --> 00:00:04.000 line:2
Top integer

00:00:05.000 --> 00:00:06.000 line:85%
Bottom percent

00:00:07.000 --> 00:00:08.000 line:-1
Bottom negative`;
    const cues = parseSubtitle(vtt);
    expect(cues[0]).toEqual({ start: 1, end: 2, text: "Top percent", position: "top" });
    expect(cues[1]).toEqual({ start: 3, end: 4, text: "Top integer", position: "top" });
    expect(cues[2]).toEqual({ start: 5, end: 6, text: "Bottom percent" });
    expect(cues[3]).toEqual({ start: 7, end: 8, text: "Bottom negative" });
  });
});

describe("parseSubtitle — ASS", () => {
  const ass = `[Script Info]
Title: x

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
Dialogue: 0,0:00:01.00,0:00:02.50,Default,,0,0,0,,{\\an8}Hello\\Nthere
Dialogue: 0,0:00:03.00,0:00:04.00,Default,,0,0,0,,Commas, inside, the text`;

  it("reads centisecond timings", () => {
    expect(parseSubtitle(ass)[0]).toEqual({ start: 1, end: 2.5, text: "Hello\nthere", position: "top" });
  });

  it("keeps commas that belong to the line", () => {
    expect(parseSubtitle(ass)[1].text).toBe("Commas, inside, the text");
  });
});

describe("parseInlineCueText (MPV sub-text/ass)", () => {
  it("parses MPV sub-text/ass top position, italics, hard breaks, and soft spaces", () => {
    const parsed = parseInlineCueText("{\\an8\\i1}Top line\\N{\\i0}Second\\hline\\ncont", { isAss: true });
    expect(parsed).toEqual({
      text: "Top line\nSecond line cont",
      position: "top",
      runs: [
        [{ text: "Top line", italic: true }],
        [{ text: "Second line cont" }],
      ],
    });
  });

  it("omits position and runs when plain", () => {
    const parsed = parseInlineCueText("Just plain\\Ntwo lines", { isAss: true });
    expect(parsed).toEqual({ text: "Just plain\ntwo lines" });
    expect("position" in parsed).toBe(false);
    expect("runs" in parsed).toBe(false);
  });
});

describe("findActiveCue", () => {
  const at = (cues: SubCue[], t: number) => findActiveCue(cues, t)?.text ?? null;

  it("finds the cue covering the moment", () => {
    const cues: SubCue[] = [
      { start: 0, end: 2, text: "a" },
      { start: 4, end: 6, text: "b" },
    ];
    expect(at(cues, 1)).toBe("a");
    expect(at(cues, 5)).toBe("b");
    expect(at(cues, 3)).toBeNull();
  });

  it("still finds a long cue that later short ones sit inside", () => {
    // A sign or a song line held on screen while dialogue comes and goes —
    // ordinary in ASS, and the reason a plain binary search is not enough.
    const cues: SubCue[] = [
      { start: 0, end: 10, text: "sign" },
      { start: 1, end: 2, text: "line one" },
      { start: 3, end: 4, text: "line two" },
    ];
    expect(at(cues, 8)).toBe("sign");
  });

  it("prefers the cue that started last when several overlap", () => {
    const cues: SubCue[] = [
      { start: 0, end: 10, text: "sign" },
      { start: 3, end: 4, text: "dialogue" },
    ];
    expect(at(cues, 3.5)).toBe("dialogue");
  });

  it("has nothing to show for an empty track", () => {
    expect(findActiveCue([], 5)).toBeNull();
  });
});
