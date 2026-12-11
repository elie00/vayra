import { spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, existsSync, mkdirSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const binDir = join(root, "src-tauri", "binaries");

function targetTriple() {
  const arch = process.arch === "arm64" ? "aarch64" : "x86_64";
  if (process.platform === "win32") return `${arch}-pc-windows-msvc`;
  if (process.platform === "darwin") return `${arch}-apple-darwin`;
  return `${arch}-unknown-linux-gnu`;
}

const ext = process.platform === "win32" ? ".exe" : "";
const triple = targetTriple();
const sizeMb = (p) => (statSync(p).size / 1048576).toFixed(0);

function usable(name, path) {
  if (!existsSync(path) || !statSync(path).size) return false;
  const probe = (args) => spawnSync(path, args, { encoding: "utf8", timeout: 10000, windowsHide: true });
  if (probe(["-version"]).status !== 0) return false;
  if (name !== "ffmpeg") return true;
  const filters = probe(["-hide_banner", "-filters"]);
  return filters.status === 0 && /\bsubtitles\s+V->V/.test(filters.stdout);
}

mkdirSync(binDir, { recursive: true });
let ok = true;
for (const name of ["ffmpeg", "ffprobe"]) {
  const dest = join(binDir, `${name}-${triple}${ext}`);
  if (usable(name, dest)) {
    console.log(`[ffmpeg] ${name}-${triple}${ext} already present (${sizeMb(dest)} MB)`);
    continue;
  }
  let src = join(binDir, `${name}${ext}`);
  if (!usable(name, src) && process.platform === "darwin") {
    src = ["/opt/homebrew", "/usr/local"].map(base => join(base, "opt/ffmpeg-full/bin", name))
      .find(path => usable(name, path)) ?? src;
  }
  if (!usable(name, src)) {
    console.error(`[ffmpeg] missing ${src}`);
    console.error(`[ffmpeg] Drop a STATIC ${name}${ext} into src-tauri/binaries/ then re-run.`);
    console.error(`[ffmpeg]   Windows: github.com/BtbN/FFmpeg-Builds (gpl, static).`);
    console.error(`[ffmpeg]   macOS: brew install ffmpeg-full dylibbundler, then pnpm tauri:build:macos.`);
    ok = false;
    continue;
  }
  copyFileSync(src, dest);
  if (process.platform !== "win32") chmodSync(dest, 0o755);
  console.log(`[ffmpeg] ${name}${ext} -> ${name}-${triple}${ext} (${sizeMb(dest)} MB)`);
}

if (!ok) process.exit(1);
