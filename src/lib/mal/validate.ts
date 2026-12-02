import { safeFetch } from "@/lib/safe-fetch";
import { createSingleflight } from "@/lib/tracker-shared";
import { ensureRefreshed } from "./auth";
import { getSession } from "./session";

export const validateMalSession = createSingleflight(async () => {
  const session = getSession();
  if (!session) return;
  try {
    const res = await safeFetch("https://api.myanimelist.net/v2/users/@me", {
      headers: { Authorization: `Bearer ${session.accessToken}` },
    });
    if (res.status === 401) {
      await ensureRefreshed();
    }
  } catch {
    // Preserve the session on transient DNS/network/timeout errors.
  }
});
