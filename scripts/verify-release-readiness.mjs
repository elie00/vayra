#!/usr/bin/env node
import { existsSync, readFileSync } from "node:fs";
import { fallbackManifest } from "../site/api/updates/latest.js";

const readJson = (path) => JSON.parse(readFileSync(path, "utf8"));
const fail = (message) => {
  console.error(`release check failed: ${message}`);
  process.exitCode = 1;
};

const packageJson = readJson("package.json");
const tauri = readJson("src-tauri/tauri.conf.json");
const releaseConfig = readJson("src-tauri/tauri.release.conf.json");
const windowsConfig = readJson("src-tauri/tauri.windows.conf.json");
let latest = fallbackManifest;
const manifestFlag = process.argv.indexOf("--manifest");
const manifestPath = manifestFlag >= 0 ? process.argv[manifestFlag + 1] : null;
if (manifestFlag >= 0 && !manifestPath) fail("--manifest requires a path");
if (manifestPath) latest = readJson(manifestPath);
const versions = readJson("site/public/updates/versions.json");
const cargo = readFileSync("src-tauri/Cargo.toml", "utf8");
const androidPropertiesPath = "src-tauri/gen/android/app/tauri.properties";
const skipAndroid = process.argv.includes("--skip-android");
const android = existsSync(androidPropertiesPath)
  ? readFileSync(androidPropertiesPath, "utf8")
  : null;
if (!android && !skipAndroid) {
  fail(`${androidPropertiesPath} is missing (pass --skip-android to skip)`);
}
const site = readFileSync("site/public/index.html", "utf8");
const robots = readFileSync("site/public/robots.txt", "utf8");
const sitemap = readFileSync("site/public/sitemap.xml", "utf8");
const windowsInstallerHooks = readFileSync("src-tauri/installer-hooks.nsh", "utf8");

const version = packageJson.version;
const cargoVersion = cargo.match(/^version = "([^"]+)"/m)?.[1];
const androidName = android?.match(/^tauri\.android\.versionName=(.+)$/m)?.[1];
const androidCode = Number(android?.match(/^tauri\.android\.versionCode=(\d+)$/m)?.[1]);
const parts = version.split(".").map(Number);
const expectedAndroidCode = parts[0] * 1_000_000 + parts[1] * 1_000 + parts[2];

if (packageJson.name !== "vayra") fail("JavaScript package name must be vayra");

for (const [name, current] of [
  ["Tauri", tauri.version],
  ["Cargo", cargoVersion],
]) {
  if (current !== version) fail(`${name} version ${current} differs from package ${version}`);
}
if (android) {
  if (androidName !== version) {
    fail(`Android versionName ${androidName} differs from package ${version}`);
  }
  if (androidCode !== expectedAndroidCode) {
    fail(`Android versionCode ${androidCode} should be ${expectedAndroidCode}`);
  }
}

if (tauri.productName !== "VAYRA") fail("Tauri productName must be VAYRA");
if (tauri.identifier !== "app.vayra") fail("Tauri identifier must stay app.vayra");
if (tauri.bundle?.publisher !== "EYBO") fail("bundle publisher must be EYBO");
if (tauri.bundle?.homepage !== "https://vayra.eybo.tech") fail("bundle homepage is not VAYRA");
if (!Array.isArray(tauri.bundle?.fileAssociations) || tauri.bundle.fileAssociations.length === 0) {
  fail("bundle fileAssociations must be a non-empty array");
} else if (tauri.bundle.fileAssociations.some((entry) => /harbor/i.test(entry.name ?? ""))) {
  fail("a visible file-association name still contains Harbor");
}
if (tauri.plugins?.updater?.endpoints?.[0] !== "https://vayra.eybo.tech/updates/latest.json") {
  fail("updater endpoint is not the VAYRA release channel");
}
const legacyUpdaterKey = "dW50cnVzdGVkIGNvbW1lbnQ6IG1pbmlzaWduIHB1YmxpYyBrZXk6IEIyNjlEMjU4NjQ4OTM2MjAKUldRZ05vbGtXTkpwc3ZDQnlvZUYyL2VEWHgwODdJa2dkZ2xlNWk3emRWL1V0dXVrcUJlVmhCWEUK";
if (!tauri.plugins?.updater?.pubkey || tauri.plugins.updater.pubkey === legacyUpdaterKey) {
  fail("updater public key is missing or still uses the Harbor key");
}
if (releaseConfig.bundle?.createUpdaterArtifacts !== true) {
  fail("release config does not create updater artifacts");
}
if (/taskkill\b/i.test(windowsInstallerHooks) ||
    !windowsInstallerHooks.includes("GetDirectoryName") ||
    !windowsInstallerHooks.includes("ProcessName -match")) {
  fail("Windows installer must close only known helpers inside the installation directory");
}
if (!windowsInstallerHooks.includes("@('VAYRA.exe', 'Harbor.exe')")) {
  fail("Windows installer hook must preserve both VAYRA.exe and legacy Harbor.exe");
}
if (windowsConfig.bundle?.resources?.["libmpv/libmpv-2.dll"] !== "libmpv-2.dll") {
  fail("Windows bundle must ship libmpv-2.dll next to VAYRA.exe");
}
if (!Array.isArray(versions.versions)) fail("versions.json must contain a versions array");
if (typeof latest?.version !== "string" || latest.version.length === 0) {
  fail("updater manifest lacks a non-empty version");
}
if (/REPLACE_WITH|TEMPLATE/i.test(JSON.stringify(latest))) fail("updater fallback contains placeholders");

for (const [name, content] of [["site", site], ["robots", robots], ["sitemap", sitemap]]) {
  if (!content.includes("https://vayra.eybo.tech")) fail(`${name} lacks the canonical VAYRA URL`);
}

if (process.argv.includes("--published")) {
  if (!manifestPath) fail("--published requires --manifest <generated-latest.json>");
  const required = ["darwin-aarch64", "linux-x86_64", "windows-x86_64"];
  if (latest.version !== version) fail(`published manifest ${latest.version} differs from ${version}`);
  for (const platform of required) {
    const entry = latest.platforms?.[platform];
    if (!entry?.url || !entry?.signature) fail(`published manifest lacks ${platform}`);
    if (entry?.url && !entry.url.includes(`/releases/download/v${version}/`)) {
      fail(`${platform} does not target release v${version}`);
    }
  }
}

if (!process.exitCode) {
  console.log(`release check passed for VAYRA ${version}${process.argv.includes("--published") ? " (published)" : ""}`);
}
