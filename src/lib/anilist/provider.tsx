import { createCodeTrackerProvider, type CodeConnectState } from "@/lib/tracker-code-provider";
import { buildAuthorizeUrl, completeAuthorization } from "./auth";
import { getSession, isAuthenticated, setSession, subscribeSession } from "./session";
import { validateAnilistSession } from "./validate";
import type { AnilistSession } from "./types";

export type ConnectState = CodeConnectState<AnilistSession>;

const { Provider, useTracker } = createCodeTrackerProvider<AnilistSession>({
  name: "Anilist",
  getSession,
  setSession,
  subscribeSession,
  isAuthenticated,
  validateSession: validateAnilistSession,
  buildAuthorizeUrl,
  completeAuthorization,
  openFirst: true,
});

export const AnilistProvider = Provider;
export const useAnilist = useTracker;
