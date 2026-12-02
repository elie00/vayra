import { invoke } from "@tauri-apps/api/core";
import { hasDesktopFeatures } from "@/lib/platform";

// The vayra_*_webview memory helpers are desktop-only; no-op on mobile Tauri.
const isTauri = hasDesktopFeatures();

export function setWebviewMemoryLow(low: boolean): void {
  if (!isTauri) return;
  void invoke("vayra_set_webview_memory_low", { low }).catch(() => {});
}

export function pulseWebviewMemoryLow(settleMs = 1500): void {
  if (!isTauri) return;
  setWebviewMemoryLow(true);
  window.setTimeout(() => setWebviewMemoryLow(false), settleMs);
}
