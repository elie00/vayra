import { describe, expect, it } from "vitest";
import en from "./locales/en";
import frCore from "./locales/fr-core";
import frExtended from "./locales/fr-extended";
import { ciraEn, ciraFr } from "./locales/cira";
import { lumaEn, lumaFr } from "./locales/luma";
import { privateBetaEn, privateBetaFr } from "./locales/private-beta";

const FORBIDDEN_CODENAMES = /\b(CIRA|VARA|VEYA|LUMA|Supabase)\b/;
const FORBIDDEN_PHRASES = /(Room room|Salon salon|room Salon|sa Cercle|votre Cercle acceptée)/;

describe("user-facing EN/FR copy contract", () => {
  const catalogs: Array<[string, Record<string, string>]> = [
    ["en", en],
    ["frCore", frCore],
    ["frExtended", frExtended],
    ["ciraEn", ciraEn],
    ["ciraFr", ciraFr],
    ["lumaEn", lumaEn],
    ["lumaFr", lumaFr],
    ["privateBetaEn", privateBetaEn],
    ["privateBetaFr", privateBetaFr],
  ];

  it.each(catalogs)("%s contains no internal codenames in visible values", (_name, catalog) => {
    const offenders = Object.entries(catalog)
      .filter(([, value]) => FORBIDDEN_CODENAMES.test(value))
      .map(([key, value]) => `${key} => ${value}`);
    expect(offenders).toEqual([]);
  });

  it.each(catalogs)("%s contains no awkward duplicated/agreement phrasing", (_name, catalog) => {
    const offenders = Object.entries(catalog)
      .filter(([, value]) => FORBIDDEN_PHRASES.test(value))
      .map(([key, value]) => `${key} => ${value}`);
    expect(offenders).toEqual([]);
  });

  it("translates every CIRA English key into French", () => {
    const missing = Object.keys(ciraEn).filter((key) => !(key in ciraFr));
    expect(missing).toEqual([]);
  });
});
