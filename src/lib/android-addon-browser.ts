export type AndroidAddonBrowserBridge = {
  open(url: string, title?: string): void;
  close(): void;
  isOpen(): boolean;
};

declare global {
  interface Window {
    VayraAddonBrowser?: AndroidAddonBrowserBridge;
    __VAYRA_ADDON_CAPTURE__?: (capturedUrl: string) => void;
  }
}

export function hasAndroidAddonBrowser(): boolean {
  if (typeof window === "undefined") return false;
  const bridge = window.VayraAddonBrowser;
  return (
    !!bridge &&
    typeof bridge.open === "function" &&
    typeof bridge.close === "function" &&
    typeof bridge.isOpen === "function"
  );
}

export function openAndroidAddonBrowser(url: string, title?: string): boolean {
  if (!hasAndroidAddonBrowser()) return false;
  try {
    window.VayraAddonBrowser!.open(url, title);
    return true;
  } catch {
    return false;
  }
}

export function closeAndroidAddonBrowser(): boolean {
  if (!hasAndroidAddonBrowser()) return false;
  try {
    window.VayraAddonBrowser!.close();
    return true;
  } catch {
    return false;
  }
}

export function isAndroidAddonBrowserOpen(): boolean {
  if (!hasAndroidAddonBrowser()) return false;
  try {
    return Boolean(window.VayraAddonBrowser!.isOpen());
  } catch {
    return false;
  }
}

function isHttpManifestUrl(raw: string): string | null {
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    if (!/\/manifest\.json$/i.test(parsed.pathname)) return null;
    return parsed.href;
  } catch {
    return null;
  }
}

function normalizeStremioUrl(raw: string): string | null {
  if (!/^stremio:\/\//i.test(raw)) return null;
  const rest = raw.slice("stremio://".length).trim();
  if (!rest) return null;
  return `stremio://${rest}`;
}

function normalizeIntentUrl(raw: string): string | null {
  const match = /^intent:\/\/([^#]+)#Intent;([^#]+);end$/i.exec(raw);
  if (!match) return null;
  const body = match[1].trim();
  const params = match[2].split(";");
  let scheme = "";
  let fallbackUrl = "";
  for (const part of params) {
    const eq = part.indexOf("=");
    if (eq === -1) continue;
    const key = part.slice(0, eq).trim();
    const val = part.slice(eq + 1).trim();
    if (key === "scheme") scheme = val.toLowerCase();
    else if (key === "S.browser_fallback_url") {
      try {
        fallbackUrl = decodeURIComponent(val);
      } catch {
        fallbackUrl = val;
      }
    }
  }
  if (scheme === "stremio") {
    return normalizeStremioUrl(`stremio://${body}`);
  }
  if ((scheme === "https" || scheme === "http") && body) {
    const candidate = isHttpManifestUrl(`${scheme}://${body}`);
    if (candidate) return candidate;
  }
  if (fallbackUrl) {
    return normalizeStremioUrl(fallbackUrl) ?? isHttpManifestUrl(fallbackUrl);
  }
  return null;
}

/**
 * Normalize a URL captured from VayraAddonBrowser (`stremio://`, `intent://`,
 * or direct `http(s)://.../manifest.json`). Returns null for unrelated links
 * or unsupported schemes.
 */
export function normalizeCapturedAddonUrl(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (/^stremio:\/\//i.test(trimmed)) return normalizeStremioUrl(trimmed);
  if (/^intent:\/\//i.test(trimmed)) return normalizeIntentUrl(trimmed);
  if (/^https?:\/\//i.test(trimmed)) return isHttpManifestUrl(trimmed);
  return null;
}
