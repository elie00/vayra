import { activeProfileIsPrimary } from "@/lib/active-profile-id";
import { createTrackerSessionStore } from "@/lib/tracker-shared";
import { REFRESH_THRESHOLD_SEC } from "./config";
import type { TraktSession } from "./types";

const store = createTrackerSessionStore<TraktSession>(
  "harbor.trakt.session.v1",
  (raw) => {
    const p = raw as TraktSession | null;
    return typeof p?.accessToken === "string" &&
      typeof p?.refreshToken === "string" &&
      typeof p?.createdAt === "number" &&
      typeof p?.expiresIn === "number"
      ? p
      : null;
  },
  (s) => Date.now() / 1000 < s.createdAt + s.expiresIn + REFRESH_THRESHOLD_SEC,
  (write) => {
    const settingsRaw = activeProfileIsPrimary() ? localStorage.getItem("harbor.settings") : null;
    if (!settingsRaw) return null;
    const s = JSON.parse(settingsRaw);
    if (
      typeof s?.traktAccessToken === "string" &&
      typeof s?.traktRefreshToken === "string" &&
      typeof s?.traktExpiresAt === "number"
    ) {
      const now = Date.now();
      const session: TraktSession = {
        accessToken: s.traktAccessToken,
        refreshToken: s.traktRefreshToken,
        createdAt: Math.floor(now / 1000),
        expiresIn: Math.max(0, Math.floor((s.traktExpiresAt - now) / 1000)),
        username: s.traktUsername ?? null,
      };
      if (session.expiresIn > 0) {
        write(session);
        return session;
      }
    }
    return null;
  },
);

export const { getSession, setSession, resetForProfile, subscribeSession, isAuthenticated } = store;

export function shouldRefresh(): boolean {
  const s = getSession();
  if (!s) return false;
  return Date.now() / 1000 > s.createdAt + s.expiresIn - REFRESH_THRESHOLD_SEC;
}

export function isAccessTokenStillValid(): boolean {
  const s = getSession();
  if (!s) return false;
  return Date.now() / 1000 < s.createdAt + s.expiresIn;
}
