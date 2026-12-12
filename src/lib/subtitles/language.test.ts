import { describe, expect, it } from "vitest";
import { filterToPreferredSubLangs, languageName, langScore, normalizeLang, pickBestTrack } from "./language";

describe("normalizeLang", () => {
  it("maps three-letter codes to two", () => {
    expect(normalizeLang("fre")).toBe("fr");
    expect(normalizeLang("fra")).toBe("fr");
    expect(normalizeLang("ger")).toBe("de");
  });

  it("reads language names", () => {
    expect(normalizeLang("French")).toBe("fr");
    expect(normalizeLang("  JAPANESE ")).toBe("ja");
  });

  it("keeps Latin American Spanish apart from Spanish", () => {
    expect(normalizeLang("es-419")).toBe("es-419");
    expect(normalizeLang("Latino")).toBe("es-419");
    expect(normalizeLang("es-MX")).toBe("es-419");
    expect(normalizeLang("es-ES")).toBe("es");
  });

  it("keeps Brazilian Portuguese apart from Portuguese", () => {
    expect(normalizeLang("pob")).toBe("pt-br");
    expect(normalizeLang("pt-BR")).toBe("pt-br");
    expect(normalizeLang("por")).toBe("pt");
  });

  it("drops a region that carries no meaning here", () => {
    expect(normalizeLang("fr-CA")).toBe("fr");
    expect(normalizeLang("en_GB")).toBe("en");
  });

  it("gives back what it cannot place", () => {
    expect(normalizeLang("klingon")).toBe("klingon");
    expect(normalizeLang("")).toBe("");
    expect(normalizeLang(null)).toBe("");
  });
});

describe("languageName", () => {
  it("names a code in any of its forms", () => {
    expect(languageName("fre")).toBe("French");
    expect(languageName("pt-BR")).toBe("Portuguese (Brazil)");
  });

  it("shouts back an unknown code rather than hiding it", () => {
    expect(languageName("xx")).toBe("XX");
  });
});

describe("langScore", () => {
  it("ranks by position in the preference list", () => {
    const prefs = ["fr", "en"];
    expect(langScore("fr", prefs)).toBeGreaterThan(langScore("en", prefs));
  });

  it("puts an exact match above a match on the base language", () => {
    const prefs = ["pt-br"];
    expect(langScore("pt-br", prefs)).toBeGreaterThan(langScore("pt", prefs));
  });

  it("rejects a language nobody asked for", () => {
    expect(langScore("de", ["fr", "en"])).toBe(-1);
  });

  it("has no opinion when there are no preferences", () => {
    expect(langScore("de", [])).toBe(0);
  });
});

describe("pickBestTrack", () => {
  it("takes the most preferred language on offer", () => {
    const tracks = [{ lang: "en" }, { lang: "fr" }, { lang: "de" }];
    expect(pickBestTrack(tracks, ["fr", "en"])).toEqual({ lang: "fr" });
  });

  it("leaves forced tracks alone", () => {
    // Forced subtitles only translate the foreign lines, not the dialogue.
    const tracks = [{ lang: "fr", forced: true }, { lang: "en" }];
    expect(pickBestTrack(tracks, ["fr", "en"])).toEqual({ lang: "en" });
  });

  it("breaks a tie with the track marked default", () => {
    const tracks = [{ lang: "fr" }, { lang: "fr", default: true }];
    expect(pickBestTrack(tracks, ["fr"])).toEqual({ lang: "fr", default: true });
  });

  it("falls back to the default track with no preferences set", () => {
    const tracks = [{ lang: "de" }, { lang: "ja", default: true }];
    expect(pickBestTrack(tracks, [])).toEqual({ lang: "ja", default: true });
  });

  it("picks nothing rather than a language nobody asked for", () => {
    expect(pickBestTrack([{ lang: "de" }], ["fr"])).toBeNull();
    expect(pickBestTrack([], ["fr"])).toBeNull();
  });
});

describe("filterToPreferredSubLangs", () => {
  const sample = [
    { id: "1", lang: "en", title: "English" },
    { id: "2", lang: "fre", title: "French" },
    { id: "3", lang: "deu", title: "German" },
    { id: "4", lang: "es-MX", title: "Latin American Spanish" },
    { id: "5", lang: "pt-BR", title: "Portuguese (Brazil)" },
  ];

  it("returns all items unchanged when disabled", () => {
    expect(
      filterToPreferredSubLangs(sample, {
        enabled: false,
        preferredSubLangs: ["en"],
      }),
    ).toBe(sample);
  });

  it("returns all items when both preferred lists are empty", () => {
    expect(
      filterToPreferredSubLangs(sample, {
        enabled: true,
        preferredSubLangs: [],
        preferredLanguages: [],
      }),
    ).toBe(sample);
  });

  it("filters by preferredSubLangs (supporting ISO-3 and region variants)", () => {
    const out = filterToPreferredSubLangs(sample, {
      enabled: true,
      preferredSubLangs: ["fr", "es-419"],
      preferredLanguages: ["de"],
    });
    expect(out.map((x) => x.id)).toEqual(["2", "4"]);
  });

  it("falls back to preferredLanguages when preferredSubLangs is empty", () => {
    const out = filterToPreferredSubLangs(sample, {
      enabled: true,
      preferredSubLangs: [],
      preferredLanguages: ["German"],
    });
    expect(out.map((x) => x.id)).toEqual(["3"]);
  });

  it("always keeps the currently selected track even if not in preferred languages", () => {
    const out = filterToPreferredSubLangs(sample, {
      enabled: true,
      preferredSubLangs: ["en"],
      selectedId: "3",
    });
    expect(out.map((x) => x.id)).toEqual(["1", "3"]);
  });

  it("always keeps local tracks identified by isLocal", () => {
    const items: Array<{ id: string; lang: string; title: string; external?: boolean; url?: string }> = [
      ...sample,
      { id: "local", lang: "ja", external: true, url: "/tmp/custom.srt", title: "custom.srt" },
    ];
    const out = filterToPreferredSubLangs(items, {
      enabled: true,
      preferredSubLangs: ["en"],
      isLocal: (t) => Boolean(t.external && t.url && !/^https?:/i.test(t.url)),
    });
    expect(out.map((x) => x.id)).toEqual(["1", "local"]);
  });
});
