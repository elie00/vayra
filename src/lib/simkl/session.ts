import { createTrackerSessionStore } from "@/lib/tracker-shared";
import type { SimklSession } from "./types";

const store = createTrackerSessionStore<SimklSession>(
  "harbor.simkl.session.v1",
  (raw) => {
    const p = raw as SimklSession | null;
    return typeof p?.accessToken === "string" ? p : null;
  },
  () => true,
);

export const { getSession, setSession, resetForProfile, subscribeSession, isAuthenticated } = store;
