import { describe, expect, it } from "vitest";
import en from "@/lib/i18n/locales/en";
import fr from "@/lib/i18n/locales/fr";
import type { Affinity } from "@/lib/discover/types";
import { DEFAULT } from "@/lib/settings/defaults";
import { ANCHORS } from "./daily-rows-anchors";
import { CATALOG, setPersonLabels } from "./daily-rows-catalog";
import { translateFeedText, type ShelfTranslator } from "./localize-shelf";
import { pickMoodSpecs } from "./moods";
import { DECADES, LANG_TO_COUNTRY, LANGUAGES, MOVIE_GENRES, TV_GENRES } from "./tags";
import { fallbackShelves, pickShelves } from "./themes";

function makeT(dict: Record<string, string>): ShelfTranslator {
  return (key, vars) => {
    const template = dict[key] ?? en[key] ?? key;
    if (!vars) return template;
    let out = template;
    for (const [name, value] of Object.entries(vars)) {
      out = out.split(`{${name}}`).join(String(value));
    }
    return out;
  };
}

const ENGLISH_LEAK_RE =
  /\b(Top Rated|New in|Best of the|Hidden Gems|Quietly great|A Short Tonight|Under 90|(?:Japanese|Korean|French|Italian|German|Swedish|Danish|Chinese|Indian|Spanish-Language|Portuguese-Language) Films|picked for you|More from|Starring|Award Winning|Best Picture|From the region|Fresh on TV|Critically acclaimed|Documentaries Worth|Recently Released|Last 90 days|This Morning|This Afternoon|Tonight|Late Night)\b/;

describe("translateFeedText", () => {
  const tFr = makeT(fr);
  const tEn = makeT(en);

  it("translates every screenshot example accurately in French", () => {
    expect(translateFeedText("Adventure + Music", tFr)).toBe("Aventure + Musique");
    expect(translateFeedText("Best of the 80s", tFr)).toBe("Le meilleur des années 80");
    expect(translateFeedText("Top Rated History", tFr)).toBe("Les mieux notés · Historique");
    expect(translateFeedText("Hidden Gems from the 2000s", tFr)).toBe("Pépites des années 2000");
    expect(translateFeedText("Quietly great, 2000s", tFr)).toBe("Discrets et remarquables, années 2000");
    expect(translateFeedText("New in History", tFr)).toBe("Nouveautés · Historique");
    expect(translateFeedText("A Short Tonight: Thriller Under 90", tFr)).toBe(
      "Film court ce soir · Thriller (-90 min)",
    );
  });

  it("translates all expanded CATALOG entries without leaving English templates", () => {
    setPersonLabels(
      new Map([
        [101, "Denis Villeneuve"],
        [202, "Emma Stone"],
      ]),
    );
    const affinity: Affinity = {
      cast: { 202: 5 },
      directors: { 101: 6 },
      creators: {},
      genres: { History: 4, Thriller: 3, Adventure: 2, Music: 1 },
      keywords: { 999: 4 },
      decades: { "1980s": 3, "2000s": 4 },
      languages: { ja: 5, ko: 4 },
      totalEvents: 10,
      lastUpdated: 1,
    };
    const settings = { ...DEFAULT, tmdbKey: "test-tmdb-key" };

    for (const entry of CATALOG) {
      expect(entry.eligible(affinity, settings)).toBe(true);
      const rows = entry.expand(affinity, 20450, settings);
      expect(rows.length).toBeGreaterThan(0);
      for (const row of rows) {
        const title = translateFeedText(row.title, tFr);
        expect(title, `title for ${row.key} ("${row.title}")`).not.toMatch(ENGLISH_LEAK_RE);
        if (row.kicker) {
          const kicker = translateFeedText(row.kicker, tFr);
          expect(kicker, `kicker for ${row.key} ("${row.kicker}")`).not.toMatch(ENGLISH_LEAK_RE);
        }
      }
    }
  });

  it("translates all ANCHORS entries cleanly in French", () => {
    const settings = { ...DEFAULT, tmdbKey: "test-tmdb-key" };
    for (const anchor of ANCHORS) {
      const [row] = anchor.expand({ totalEvents: 0 } as Affinity, 1, settings);
      const title = translateFeedText(row.title, tFr);
      const kicker = translateFeedText(row.kicker ?? "", tFr);
      expect(title).not.toBe(row.title);
      expect(title).not.toMatch(ENGLISH_LEAK_RE);
      expect(kicker).not.toMatch(ENGLISH_LEAK_RE);
    }
  });

  it("translates moods across morning, afternoon, evening, and late night", () => {
    const hours = [9, 14, 20, 23];
    for (const h of hours) {
      const now = new Date(2026, 6, 15, h, 0, 0);
      const specs = pickMoodSpecs(now, 8);
      for (const spec of specs) {
        const translated = translateFeedText(spec.title, tFr);
        expect(translated).not.toMatch(/\b(This Morning|This Afternoon|Tonight|Late Night)\b/);
        expect(translated).not.toBe(spec.title);
      }
    }
  });

  it("translates pickShelves and fallbackShelves in French", () => {
    for (const shelf of [...pickShelves("test-tmdb-key", 20), ...fallbackShelves()]) {
      const title = translateFeedText(shelf.title, tFr);
      expect(title, `shelf "${shelf.title}"`).not.toMatch(ENGLISH_LEAK_RE);
      if (shelf.kicker) {
        const kicker = translateFeedText(shelf.kicker, tFr);
        expect(kicker, `shelf kicker "${shelf.kicker}"`).not.toMatch(ENGLISH_LEAK_RE);
      }
    }
  });

  it("translates every genre, language, decade, and regional film label", () => {
    for (const genre of [...Object.keys(MOVIE_GENRES), ...Object.keys(TV_GENRES)]) {
      expect(tFr(genre)).not.toBe("");
      expect(translateFeedText(`Top Rated ${genre}`, tFr)).toContain(tFr(genre));
      const topGenre = translateFeedText(`Top ${genre}`, tFr);
      if (tFr(genre) !== genre) {
        expect(topGenre).not.toBe(`Top ${genre}`);
      }
      expect(topGenre.length).toBeGreaterThan(0);
    }
    for (const d of DECADES) {
      expect(translateFeedText(`Best of the ${d.label}`, tFr)).not.toMatch(ENGLISH_LEAK_RE);
      expect(translateFeedText(`Hidden Gems from the ${d.label}`, tFr)).not.toMatch(ENGLISH_LEAK_RE);
    }
    for (const l of LANGUAGES) {
      expect(translateFeedText(l.label, tFr)).not.toBe(l.label);
      if (LANG_TO_COUNTRY[l.code]) {
        const regional = `${l.label.replace(/ Cinema$/, "")} Films`;
        expect(translateFeedText(regional, tFr)).not.toBe(regional);
      }
    }
  });

  it("round-trips templates in English and preserves custom user-renamed titles", () => {
    expect(translateFeedText("Adventure + Music", tEn)).toBe("Adventure + Music");
    expect(translateFeedText("Best of the 80s", tEn)).toBe("Best of the 80s");
    expect(translateFeedText("Top Rated History", tEn)).toBe("Top Rated History");
    expect(translateFeedText("Hidden Gems from the 2000s", tEn)).toBe("Hidden Gems from the 2000s");
    expect(translateFeedText("A Short Tonight: Thriller Under 90", tEn)).toBe(
      "A Short Tonight: Thriller Under 90",
    );
    expect(translateFeedText("Mes films préférés", tFr)).toBe("Mes films préférés");
    expect(translateFeedText("Top Rated by Me", tFr)).toBe("Top Rated by Me");
  });
});
