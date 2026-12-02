import { createCodeTrackerProvider, type CodeConnectState } from "@/lib/tracker-code-provider";
import { buildAuthorizeUrl, completeAuthorization } from "./auth";
import { getSession, isAuthenticated, setSession, subscribeSession } from "./session";
import { validateMalSession } from "./validate";
import type { MalSession } from "./types";

export type ConnectState = CodeConnectState<MalSession>;

const { Provider, useTracker } = createCodeTrackerProvider<MalSession>({
  name: "Mal",
  getSession,
  setSession,
  subscribeSession,
  isAuthenticated,
  validateSession: validateMalSession,
  buildAuthorizeUrl,
  completeAuthorization,
  notConfiguredFallback: "MyAnimeList is not configured in this build.",
});

export const MalProvider = Provider;
export const useMal = useTracker;
