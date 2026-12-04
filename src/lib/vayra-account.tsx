import { invoke } from "@tauri-apps/api/core";
import type { Session, SupabaseClient, User } from "@supabase/supabase-js";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { onVayraAuthCallback } from "./deep-link";
import { openUrl } from "./window";
import {
  isVayraWebAuthCallback,
  normalizeVayraAuthUrl,
  vayraAuthRedirectUrl,
} from "./vayra-auth-url";

const SESSION_ACCOUNT = "vayra-email-session-v1";
const WEB_SESSION_KEY = "vayra.email.session.v1";
const isTauriRuntime =
  typeof window !== "undefined" &&
  ("__TAURI__" in window || "__TAURI_INTERNALS__" in window);
const DEFAULT_SUPABASE_URL = "https://kbuwutnzqapwnvzgyjtw.supabase.co";
const DEFAULT_SUPABASE_PUBLISHABLE_KEY = "sb_publishable_kLf8ZEhewgc7j5qDAVjCrA_FTdPB2uh";

const supabaseUrl = import.meta.env.VITE_VAYRA_SUPABASE_URL?.trim() || DEFAULT_SUPABASE_URL;
const supabaseAnonKey =
  import.meta.env.VITE_VAYRA_SUPABASE_ANON_KEY?.trim() || DEFAULT_SUPABASE_PUBLISHABLE_KEY;
const supabaseConfigured = Boolean(supabaseUrl && supabaseAnonKey);

function isTauri(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

function credentialAccount(storageKey: string): string {
  const safeKey = storageKey.replace(/[^a-zA-Z0-9_.:-]/g, "_").slice(0, 100);
  return `${SESSION_ACCOUNT}:${safeKey}`;
}

function webStorageKey(storageKey: string): string {
  return `${WEB_SESSION_KEY}:${storageKey}`;
}

const secureStorage = {
  async getItem(key: string): Promise<string | null> {
    if (isTauri()) {
      return invoke<string | null>("auth_secret_read", { account: credentialAccount(key) }).catch(
        () => null,
      );
    }
    try {
      return localStorage.getItem(webStorageKey(key));
    } catch {
      return null;
    }
  },
  async setItem(key: string, value: string): Promise<void> {
    if (isTauri()) {
      await invoke("auth_secret_write", { account: credentialAccount(key), content: value });
      return;
    }
    localStorage.setItem(webStorageKey(key), value);
  },
  async removeItem(key: string): Promise<void> {
    if (isTauri()) {
      await invoke("auth_secret_write", { account: credentialAccount(key), content: null });
      return;
    }
    localStorage.removeItem(webStorageKey(key));
  },
};

const SUPABASE_FETCH_TIMEOUT_MS = 15_000;

function boundedSupabaseFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const timeoutSignal = AbortSignal.timeout(SUPABASE_FETCH_TIMEOUT_MS);
  const signal =
    init?.signal && typeof AbortSignal.any === "function"
      ? AbortSignal.any([init.signal, timeoutSignal])
      : init?.signal
        ? (() => {
            const ac = new AbortController();
            const onOuterAbort = () => ac.abort(init.signal?.reason);
            const onTimeout = () => ac.abort(timeoutSignal.reason);
            if (init.signal.aborted) ac.abort(init.signal.reason);
            else init.signal.addEventListener("abort", onOuterAbort, { once: true });
            timeoutSignal.addEventListener("abort", onTimeout, { once: true });
            return ac.signal;
          })()
        : timeoutSignal;
  return fetch(input, { ...init, signal });
}

let singleton: Promise<SupabaseClient | null> | undefined;

function accountClient(): Promise<SupabaseClient | null> {
  if (singleton !== undefined) return singleton;
  if (!supabaseConfigured) {
    singleton = Promise.resolve(null);
    return singleton;
  }
  singleton = import("@supabase/supabase-js")
    .then(({ createClient }) =>
      createClient(supabaseUrl, supabaseAnonKey, {
        auth: {
          flowType: "pkce",
          persistSession: true,
          autoRefreshToken: true,
          detectSessionInUrl: false,
          storage: secureStorage,
        },
        global: {
          fetch: boundedSupabaseFetch,
        },
      }),
    )
    .catch((err) => {
      singleton = undefined;
      throw err;
    });
  return singleton;
}

// Exposition contrôlée du singleton pour les modules VAYRA (ex. src/lib/cira)
// qui ne doivent JAMAIS créer un second client Supabase. Résout null quand le
// compte VAYRA n'est pas configuré.
export function getVayraSupabaseClient(): Promise<SupabaseClient | null> {
  return accountClient();
}

type VayraAccountValue = {
  configured: boolean;
  googleConfigured: boolean;
  loading: boolean;
  user: User | null;
  session: Session | null;
  error: string | null;
  clearError: () => void;
  sendMagicLink: (email: string) => Promise<void>;
  verifyEmailOtp: (email: string, token: string) => Promise<void>;
  signInWithGoogle: () => Promise<void>;
  refreshAccess: () => Promise<boolean>;
  signOut: () => Promise<void>;
  deleteAccount: () => Promise<void>;
};

const VayraAccountContext = createContext<VayraAccountValue | null>(null);

export function VayraAccountProvider({ children }: { children: ReactNode }) {
  const [client, setClient] = useState<SupabaseClient | null>(null);
  const [googleConfigured, setGoogleConfigured] = useState(false);
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(supabaseConfigured);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void accountClient()
      .then((loadedClient) => {
        if (cancelled) return;
        setClient(loadedClient);
        if (!loadedClient) setLoading(false);
      })
      .catch((err) => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : "Failed to initialize account client.");
        setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!supabaseConfigured) return;
    let cancelled = false;
    void fetch(`${supabaseUrl}/auth/v1/settings`, {
      headers: { apikey: supabaseAnonKey },
    })
      .then((response) => (response.ok ? response.json() : null))
      .then((settings: { external?: { google?: boolean } } | null) => {
        if (!cancelled) setGoogleConfigured(settings?.external?.google === true);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!client) return;
    let cancelled = false;
    void client.auth
      .getSession()
      .then(({ data, error: sessionError }) => {
        if (cancelled) return;
        if (sessionError) setError(sessionError.message);
        setSession(data.session);
      })
      .catch((err) => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : "Failed to restore session.");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    const { data } = client.auth.onAuthStateChange((_event, nextSession) => {
      if (!cancelled) setSession(nextSession);
    });
    return () => {
      cancelled = true;
      data.subscription.unsubscribe();
    };
  }, [client]);

  useEffect(() => {
    if (!client) return;
    return onVayraAuthCallback((rawUrl) => {
      let callback: URL;
      try {
        callback = new URL(normalizeVayraAuthUrl(rawUrl));
      } catch {
        setError("The sign-in link was malformed.");
        return;
      }
      const callbackError = callback.searchParams.get("error_description") ?? callback.searchParams.get("error");
      if (callbackError) {
        setError(callbackError);
        return;
      }
      const code = callback.searchParams.get("code");
      if (!code) {
        setError("The sign-in link did not contain an authorization code.");
        return;
      }
      setLoading(true);
      void client.auth
        .exchangeCodeForSession(code)
        .then(({ data, error: exchangeError }) => {
          if (exchangeError) setError(exchangeError.message);
          else setSession(data.session);
        })
        .catch((err) => {
          setError(err instanceof Error ? err.message : "Failed to complete sign-in.");
        })
        .finally(() => {
          setLoading(false);
        });
    });
  }, [client]);

  // Lite completes both email and Google PKCE callbacks in the browser. The
  // packaged app still receives the equivalent code through vayra://.
  useEffect(() => {
    if (!client || isTauriRuntime) return;
    let url: URL;
    try {
      url = new URL(normalizeVayraAuthUrl(window.location.href));
    } catch {
      return;
    }
    if (!isVayraWebAuthCallback(url, window.location.origin)) return;
    const errDesc = url.searchParams.get("error_description") ?? url.searchParams.get("error");
    const code = url.searchParams.get("code");
    if (!code && !errDesc) return;
    const strip = () => {
      url.searchParams.delete("code");
      url.searchParams.delete("error");
      url.searchParams.delete("error_description");
      url.pathname = "/";
      window.history.replaceState({}, "", url.pathname + url.search + url.hash);
    };
    if (errDesc) {
      setError(errDesc);
      strip();
      return;
    }
    let cancelled = false;
    setLoading(true);
    void client.auth
      .exchangeCodeForSession(code as string)
      .then(({ data, error: exchangeError }) => {
        if (cancelled) return;
        if (exchangeError) setError(exchangeError.message);
        else setSession(data.session);
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : "Failed to complete sign-in.");
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
        strip();
      });
    return () => {
      cancelled = true;
    };
  }, [client]);

  const sendMagicLink = useCallback(
    async (email: string) => {
      if (!client) throw new Error("VAYRA email sign-in is not configured yet.");
      setError(null);
      const { error: signInError } = await client.auth.signInWithOtp({
        email: email.trim(),
        options: { emailRedirectTo: vayraAuthRedirectUrl(), shouldCreateUser: true },
      });
      if (signInError) {
        setError(signInError.message);
        throw signInError;
      }
    },
    [client],
  );

  const verifyEmailOtp = useCallback(
    async (email: string, token: string) => {
      if (!client) throw new Error("VAYRA email sign-in is not configured yet.");
      setError(null);
      const { data, error: verifyError } = await client.auth.verifyOtp({
        email: email.trim(),
        token: token.replace(/\D/g, ""),
        type: "email",
      });
      if (verifyError) {
        setError(verifyError.message);
        throw verifyError;
      }
      setSession(data.session);
    },
    [client],
  );

  const signInWithGoogle = useCallback(async () => {
    if (!client) throw new Error("VAYRA sign-in is not configured yet.");
    setError(null);
    const { data, error: oauthError } = await client.auth.signInWithOAuth({
      provider: "google",
      options: {
        redirectTo: vayraAuthRedirectUrl(),
        skipBrowserRedirect: true,
        queryParams: { prompt: "select_account" },
      },
    });
    if (oauthError) {
      setError(oauthError.message);
      throw oauthError;
    }
    if (!data.url) {
      const missingUrl = new Error("Google sign-in did not return an authorization URL.");
      setError(missingUrl.message);
      throw missingUrl;
    }
    if (isTauriRuntime) openUrl(data.url);
    else window.location.assign(data.url);
  }, [client]);

  const signOut = useCallback(async () => {
    if (!client) return;
    const { error: signOutError } = await client.auth.signOut();
    if (signOutError) {
      setError(signOutError.message);
      throw signOutError;
    }
    setSession(null);
  }, [client]);

  const refreshAccess = useCallback(async () => {
    if (!client) throw new Error("VAYRA email sign-in is not configured yet.");
    setError(null);
    setLoading(true);
    try {
      const { data, error: refreshError } = await client.auth.refreshSession();
      if (refreshError) {
        setError(refreshError.message);
        throw refreshError;
      }
      setSession(data.session);
      return data.session?.user.app_metadata?.cira_beta === true;
    } finally {
      setLoading(false);
    }
  }, [client]);

  const deleteAccount = useCallback(async () => {
    if (!client) throw new Error("VAYRA email sign-in is not configured yet.");
    setError(null);
    setLoading(true);
    try {
      const { error: deleteError } = await client.rpc("cira_delete_account");
      if (deleteError) {
        setError(deleteError.message);
        throw deleteError;
      }
      await client.auth.signOut({ scope: "local" }).catch(() => undefined);
      setSession(null);
    } finally {
      setLoading(false);
    }
  }, [client]);

  const value = useMemo<VayraAccountValue>(
    () => ({
      configured: supabaseConfigured,
      googleConfigured,
      loading,
      user: session?.user ?? null,
      session,
      error,
      clearError: () => setError(null),
      sendMagicLink,
      verifyEmailOtp,
      signInWithGoogle,
      refreshAccess,
      signOut,
      deleteAccount,
    }),
    [deleteAccount, error, googleConfigured, loading, refreshAccess, sendMagicLink, session, signInWithGoogle, signOut, verifyEmailOtp],
  );

  return <VayraAccountContext.Provider value={value}>{children}</VayraAccountContext.Provider>;
}

export function useVayraAccount(): VayraAccountValue {
  const value = useContext(VayraAccountContext);
  if (!value) throw new Error("useVayraAccount outside VayraAccountProvider");
  return value;
}
