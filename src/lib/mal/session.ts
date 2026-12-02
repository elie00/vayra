import { createTrackerSessionStore } from "@/lib/tracker-shared";
import type { MalSession } from "./types";

const store = createTrackerSessionStore<MalSession>(
  "harbor.mal.session.v1",
  (raw) => {
    const p = raw as MalSession | null;
    return typeof p?.accessToken === "string" &&
      typeof p?.refreshToken === "string" &&
      typeof p?.createdAt === "number" &&
      typeof p?.expiresAt === "number" &&
      typeof p?.userName === "string"
      ? p
      : null;
  },
  (s) => Date.now() < s.expiresAt,
);

export const { getSession, setSession, resetForProfile, subscribeSession, isAuthenticated } = store;
