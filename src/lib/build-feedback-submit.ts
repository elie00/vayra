import { safeFetch } from "@/lib/safe-fetch";
import { APP_VERSION, IS_BETA_BUILD } from "@/lib/build-info";

const BASE_ENDPOINT =
  (import.meta.env.VITE_BUG_REPORT_ENDPOINT as string | undefined)?.trim().replace(/\/+$/, "") || "";
const FEEDBACK_URL =
  (import.meta.env.VITE_BUILD_FEEDBACK_ENDPOINT as string | undefined)?.trim() ||
  (BASE_ENDPOINT ? `${BASE_ENDPOINT}/v1/feedback` : "");

function isDisallowedLegacyHost(rawUrl: string): boolean {
  try {
    const host = new URL(rawUrl).hostname.toLowerCase();
    return host === "harbor.site" || host.endsWith(".harbor.site");
  } catch {
    return true;
  }
}

export async function submitBuildFeedback(rating: number): Promise<boolean> {
  if (!FEEDBACK_URL || isDisallowedLegacyHost(FEEDBACK_URL)) return false;
  try {
    const res = await safeFetch(FEEDBACK_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ version: APP_VERSION, rating, beta: IS_BETA_BUILD }),
    });
    return res.ok;
  } catch {
    return false;
  }
}
