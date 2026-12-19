import { readFileSync } from "node:fs";
import { JSDOM } from "jsdom";
import { describe, it, expect } from "vitest";

const read = (file) => readFileSync(new URL("../" + file, import.meta.url), "utf8");
const config = JSON.parse(read("vercel.json"));
const base = "https://vayra.eybo.tech";
const web = "https://app.vayra.eybo.tech/";
const pages = { "/": "index", "/guide": "guide" };

function openPage(route, mobile = false) {
  const dom = new JSDOM(read("public/" + pages[route] + ".html"), {
    url: base + route,
    runScripts: "outside-only",
  });
  dom.window.matchMedia = () => ({ matches: mobile, addEventListener() {} });
  dom.window.eval(read("public/motion.js"));
  return dom;
}

describe("VAYRA public website", () => {
  it("keeps landing and guide anchors reachable, including installation help", () => {
    const documents = new Map(Object.keys(pages).map((route) => [route, openPage(route).window.document]));
    for (const [path, doc] of documents) {
      expect(doc.querySelector("link[rel=canonical]").href).toBe(base + path);
      expect(doc.querySelector("header .web").href).toBe(web);
      const ids = Array.from(doc.querySelectorAll("[id]"), (node) => node.id);
      expect(new Set(ids).size).toBe(ids.length);
      for (const anchor of doc.querySelectorAll("a[href]")) {
        const { origin, hash, pathname } = new URL(anchor.href);
        if (origin === base && hash) {
          expect(documents.get(pathname)?.getElementById(hash.slice(1)), anchor.href).toBeTruthy();
        }
      }
    }
  });

  it("links each desktop and mobile installer to its release and shows a digest", () => {
    const doc = openPage("/").window.document;
    for (const [id, format] of Object.entries({ mac: "dmg", windows: "exe", android: "apk" })) {
      const card = doc.getElementById("dl-" + id);
      expect(card.querySelector(".install-more a").hash).toBe("#" + id);
      const link = card.querySelector("a.solid");
      expect(link, id).toBeTruthy();
      expect(link.href).toMatch(/^https:\/\/github\.com\/elie00\/vayra\/releases\/download\//);
      expect(link.href.endsWith("." + format)).toBe(true);
      const version = card.querySelector(".meta").textContent.match(/v\d+\.\d+\.\d+/)[0];
      expect(link.href).toContain("/download/" + version);
      expect(card.querySelector(".hash code").textContent.trim()).toMatch(/^[a-f0-9]{64}$/);
    }
  });

  it("keeps the mobile menu usable by keyboard", () => {
    const { window } = openPage("/", true);
    const doc = window.document;
    const menu = doc.querySelector(".nav-toggle");
    menu.click();
    expect(doc.activeElement).toBe(doc.querySelector("#navigation a"));
    doc.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Escape" }));
    expect(menu.getAttribute("aria-expanded")).toBe("false");
    expect(doc.activeElement).toBe(menu);
  });

  it("switches the scene and walkthrough without starting playback", () => {
    const doc = openPage("/").window.document;
    const film = doc.querySelectorAll(".film")[1];
    film.click();
    expect(doc.querySelector(".legend strong").textContent).toBe(film.dataset.title);
    expect(doc.querySelectorAll(".scene.visible")).toHaveLength(1);
    doc.querySelectorAll(".step button")[2].click();
    expect(doc.querySelectorAll(".view:not([hidden])")).toHaveLength(1);
    expect(doc.querySelector("#view-2").hidden).toBe(false);
  });

  it.each([true, false])("filters chapters and resets after no matches (mobile %s)", (mobile) => {
    const { window } = openPage("/guide", mobile);
    const doc = window.document;
    const filter = (value) => {
      const query = doc.getElementById("query");
      query.value = value;
      query.dispatchEvent(new window.Event("input"));
    };
    expect(doc.getElementById("empty").hidden).toBe(true);
    filter("DECalage");
    expect(doc.getElementById("langues").hidden).toBe(false);
    expect(doc.getElementById("mac").hidden).toBe(true);
    expect(doc.getElementById("empty").hidden).toBe(true);
    expect(doc.querySelector("#sommaire details").open).toBe(true);
    filter("no-such-setting-here");
    expect(doc.getElementById("empty").hidden).toBe(false);
    expect(doc.getElementById("sommaire").hidden).toBe(true);
    doc.getElementById("clear").click();
    expect(doc.getElementById("empty").hidden).toBe(true);
    expect(doc.querySelectorAll("article[hidden]")).toHaveLength(0);
    expect(doc.querySelector("#sommaire details").open).toBe(!mobile);
  });

  it("preserves the original browser storage origin and static asset paths", () => {
    const routes = new Map(config.rewrites.map(({ source, destination }) => [source, destination]));
    expect(routes.get("/app")).toBe(web);
    expect(routes.get("/assets/(.*)")).toBe(web + "assets/$1");
    expect(routes.get("/auth/callback")).toBe(web + "auth/callback");
    expect(routes.get("/api-proxy")).toBe(web + "api-proxy");
    expect(routes.has("/")).toBe(false);
  });
});
