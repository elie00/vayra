import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { openUrl } from "@/lib/window";

export type CodeConnectState<S> =
  | { kind: "idle" }
  | { kind: "needs-code" }
  | { kind: "verifying" }
  | { kind: "error"; message: string }
  | { kind: "success"; session: S };

export type CodeTrackerContextValue<S> = {
  session: S | null;
  isConnected: boolean;
  userName: string | null;
  avatar: string | null;
  connectState: CodeConnectState<S>;
  beginConnect: () => void;
  submitCode: (code: string) => void;
  cancelConnect: () => void;
  disconnect: () => void;
};

export function createCodeTrackerProvider<S extends { accessToken: string; userName: string; avatar?: string | null }>({
  name,
  getSession,
  setSession,
  subscribeSession,
  isAuthenticated,
  validateSession,
  buildAuthorizeUrl,
  completeAuthorization,
  openFirst = false,
  notConfiguredFallback = "Tracker is not configured in this build.",
}: {
  name: string;
  getSession: () => S | null;
  setSession: (s: S | null) => void;
  subscribeSession: (fn: () => void) => () => void;
  isAuthenticated: () => boolean;
  validateSession: () => Promise<void>;
  buildAuthorizeUrl: () => string;
  completeAuthorization: (code: string) => Promise<S>;
  openFirst?: boolean;
  notConfiguredFallback?: string;
}) {
  const Ctx = createContext<CodeTrackerContextValue<S> | null>(null);

  function Provider({ children }: { children: ReactNode }) {
    const [session, setLocalSession] = useState<S | null>(() => getSession());
    const [connectState, setConnectState] = useState<CodeConnectState<S>>({ kind: "idle" });

    useEffect(() => subscribeSession(() => setLocalSession(getSession())), []);

    useEffect(() => {
      void validateSession();
    }, [session?.accessToken]);

    const beginConnect = useCallback(() => {
      try {
        const url = buildAuthorizeUrl();
        if (openFirst) {
          openUrl(url);
          setConnectState({ kind: "needs-code" });
        } else {
          setConnectState({ kind: "needs-code" });
          openUrl(url);
        }
      } catch (e) {
        setConnectState({
          kind: "error",
          message: e instanceof Error ? e.message : notConfiguredFallback,
        });
      }
    }, []);

    const submitCode = useCallback((code: string) => {
      setConnectState({ kind: "verifying" });
      completeAuthorization(code)
        .then((final) => setConnectState({ kind: "success", session: final }))
        .catch((e: Error) => setConnectState({ kind: "error", message: e.message }));
    }, []);

    const cancelConnect = useCallback(() => setConnectState({ kind: "idle" }), []);

    const disconnect = useCallback(() => {
      setSession(null);
      setConnectState({ kind: "idle" });
    }, []);

    const value = useMemo<CodeTrackerContextValue<S>>(
      () => ({
        session,
        isConnected: !!session && isAuthenticated(),
        userName: session?.userName ?? null,
        avatar: session?.avatar ?? null,
        connectState,
        beginConnect,
        submitCode,
        cancelConnect,
        disconnect,
      }),
      [session, connectState, beginConnect, submitCode, cancelConnect, disconnect],
    );

    return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
  }

  function useTracker(): CodeTrackerContextValue<S> {
    const v = useContext(Ctx);
    if (!v) throw new Error(`use${name} outside ${name}Provider`);
    return v;
  }

  return { Provider, useTracker };
}
