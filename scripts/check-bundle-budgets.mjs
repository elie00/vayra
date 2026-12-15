#!/usr/bin/env node
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { basename, join } from "node:path";
import { gzipSync } from "node:zlib";

const DIST = "dist";
const ASSETS = join(DIST, "assets");
const KIB = 1024;

if (!existsSync(join(DIST, "index.html"))) {
  throw new Error("dist/index.html is missing; run the production build first");
}

const html = readFileSync(join(DIST, "index.html"), "utf8");
const initialAssets = [...html.matchAll(/(?:src|href)="\/(assets\/[^\"]+)"/g)].map(
  ([, asset]) => asset,
);
if (initialAssets.length === 0) {
  throw new Error("dist/index.html did not reference any /assets/* initial assets");
}
const assetNames = readdirSync(ASSETS);
if (!assetNames.some((name) => name.endsWith(".js"))) {
  throw new Error("dist/assets contains no JavaScript bundles");
}

function onlyAsset(pattern, label) {
  const matches = assetNames.filter((name) => pattern.test(name));
  if (matches.length !== 1) {
    throw new Error(`${label}: expected one matching asset, found ${matches.length}`);
  }
  return join("assets", matches[0]);
}

function gzipBytes(relativePath) {
  return gzipSync(readFileSync(join(DIST, relativePath)), { level: 9 }).length;
}

function rawBytes(relativePath) {
  return statSync(join(DIST, relativePath)).size;
}

const entryMatch = html.match(/<script type="module"[^>]+src="\/(assets\/[^\"]+\.js)"/);
if (!entryMatch) throw new Error("could not locate the Vite entry chunk");

const checks = [
  {
    label: "initial linked payload",
    bytes: initialAssets.reduce((total, asset) => total + gzipBytes(asset), 0),
    limit: 520 * KIB,
    unit: "gzip",
  },
  { label: "entry JS", bytes: gzipBytes(entryMatch[1]), limit: 420 * KIB, unit: "gzip" },
  {
    label: "settings JS",
    bytes: gzipBytes(onlyAsset(/^settings-[A-Za-z0-9_-]{8}\.js$/, "settings JS")),
    limit: 60 * KIB,
    unit: "gzip",
  },
  {
    label: "player JS",
    bytes: gzipBytes(onlyAsset(/^player-[A-Za-z0-9_-]{8}\.js$/, "player JS")),
    limit: 135 * KIB,
    unit: "gzip",
  },
  {
    label: "VAYRA core WASM",
    bytes: gzipBytes(onlyAsset(/^vayra_core_bg-.*\.wasm$/, "VAYRA core WASM")),
    limit: 520 * KIB,
    unit: "gzip",
  },
  {
    label: "default avatar",
    bytes: rawBytes(onlyAsset(/^stremio-default-avatar-.*\.webp$/, "default avatar")),
    limit: 75 * KIB,
    unit: "raw",
  },
];

const eagerOptionalAsset = initialAssets.find((asset) => /^assets\/(?:lottie|theme-renderer)-.*\.js$/.test(asset));
if (eagerOptionalAsset) {
  throw new Error(`Optional bundle must stay lazy but is linked by index.html: ${basename(eagerOptionalAsset)}`);
}

const agentDriverLeaks = assetNames
  .filter((name) => name.endsWith(".js"))
  .filter((name) => readFileSync(join(ASSETS, name), "utf8").includes("[agent] driver waiting on"));
if (agentDriverLeaks.length > 0) {
  throw new Error(`Agent driver leaked into production bundle: ${agentDriverLeaks.join(", ")}`);
}

let failed = false;
for (const check of checks) {
  const actual = check.bytes / KIB;
  const limit = check.limit / KIB;
  const ok = check.bytes <= check.limit;
  console.log(`${ok ? "PASS" : "FAIL"} ${check.label}: ${actual.toFixed(1)} KiB ${check.unit} / ${limit.toFixed(0)} KiB`);
  failed ||= !ok;
}

if (failed) process.exitCode = 1;
