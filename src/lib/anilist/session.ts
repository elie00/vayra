import { createTrackerSessionStore } from "@/lib/tracker-shared";
import type { AnilistSession } from "./types";

const store = createTrackerSessionStore<AnilistSession>(
  "harbor.anilist.session.v1",
  (raw) => {
    const p = raw as AnilistSession | null;
    return typeof p?.accessToken === "string" &&
      typeof p?.createdAt === "number" &&
      typeof p?.expiresAt === "number" &&
      typeof p?.userId === "number" &&
      typeof p?.userName === "string"
      ? p
      : null;
  },
  (s) => Date.now() < s.expiresAt,
);

export const { getSession, setSession, resetForProfile, subscribeSession, isAuthenticated } = store;
