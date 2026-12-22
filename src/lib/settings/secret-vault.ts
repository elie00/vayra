import { invoke } from "@tauri-apps/api/core";
import type { Settings } from "./types";

const isTauri = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

export const SECRET_KEYS = [
  "tmdbKey",
  "omdbKey",
  "rpdbKey",
  "fanartKey",
  "tvdbKey",
  "rdKey",
  "tbKey",
  "adKey",
  "pmKey",
  "dlKey",
  "traktClientSecret",
  "traktAccessToken",
  "traktRefreshToken",
  "togetherCfToken",
  "webhooks",
  "iptvPlaylists",
  "remoteStreamServerUrl",
  "aiSearchKey",
  "mdblistKey",
  "opensubtitlesApiKey",
  "jimakuToken",
] as const satisfies readonly (keyof Settings)[];

export type SecretKey = (typeof SECRET_KEYS)[number];
export type SettingsSecrets = Partial<Pick<Settings, SecretKey>>;

/**
 * The OS keychain holds one entry. Version 2 keeps every settings source (shared or
 * per-profile) under `sources`, and repeats the active source's secrets at the top
 * level, which is all an older VAYRA reads — rolling back keeps the active keys.
 */
type VaultPayload = SettingsSecrets & { v?: number; sources?: Record<string, SettingsSecrets>; recoveryKey?: string; revision?: string };

const vault: { active: boolean; activeKey: string; sources: Record<string, SettingsSecrets> } = {
  active: false,
  activeKey: "",
  sources: {},
};

const JOURNAL = "vayra.vault.pending.v1";
let recoveryKey = "";
let revision = "";
let storageDegraded = false;
const storageListeners = new Set<() => void>();
export const secretStorageDegraded = () => storageDegraded;
export function subscribeSecretStorage(listener: () => void): () => void {
  storageListeners.add(listener);
  return () => storageListeners.delete(listener);
}
function setStorageDegraded(value: boolean): void {
  if (storageDegraded === value) return;
  storageDegraded = value;
  for (const listener of storageListeners) listener();
}

export function pickSecrets(value: Partial<Settings> | Record<string, unknown>): SettingsSecrets {
  const out: Record<string, unknown> = {};
  for (const key of SECRET_KEYS) {
    if (Object.prototype.hasOwnProperty.call(value, key)) out[key] = (value as Record<string, unknown>)[key];
  }
  return out as SettingsSecrets;
}

export function withoutSecrets<T extends object>(value: T): T {
  const out = { ...value } as Record<string, unknown>;
  for (const key of SECRET_KEYS) delete out[key];
  return out as T;
}

/** True once every known source's secrets live in the keychain, so blobs may drop them. */
export function vaultActive(): boolean {
  return vault.active;
}

export function vaultSecretsFor(sourceKey: string): SettingsSecrets {
  return vault.active ? { ...vault.sources[sourceKey] } : {};
}

export function activeVaultSecret<K extends SecretKey>(key: K): Settings[K] | undefined {
  return vault.active ? vault.sources[vault.activeKey]?.[key] as Settings[K] | undefined : undefined;
}

// Keep the journal key exclusively in the OS vault. An interrupted write
// leaves an authenticated snapshot tied to the last committed revision.
const encode = (bytes: Uint8Array) => {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
};
const decode = (value: string) => Uint8Array.from(atob(value), c => c.charCodeAt(0));
const journalKey = () => crypto.subtle.importKey("raw", decode(recoveryKey), "AES-GCM", false, ["encrypt", "decrypt"]);
const algorithm = (iv: Uint8Array<ArrayBuffer>) => ({
  name: "AES-GCM", iv, additionalData: new TextEncoder().encode(revision),
});

async function savePending(sources: typeof vault.sources) {
  if (!revision) return;
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = new TextEncoder().encode(JSON.stringify(sources));
  const encrypted = await crypto.subtle.encrypt(algorithm(iv), await journalKey(), data);
  localStorage.setItem(JOURNAL, JSON.stringify({ revision, iv: encode(iv), data: encode(new Uint8Array(encrypted)) }));
}

async function recoverPending(): Promise<typeof vault.sources | null> {
  const raw = localStorage.getItem(JOURNAL);
  if (!raw || !revision) return null;
  const record = JSON.parse(raw);
  if (record.revision !== revision) return null;
  const decrypted = await crypto.subtle.decrypt(algorithm(decode(record.iv)), await journalKey(), decode(record.data));
  return JSON.parse(new TextDecoder().decode(decrypted));
}

let writes: Promise<unknown> = Promise.resolve();
function writeVault(): Promise<void> {
  const next = writes.catch(() => undefined).then(async () => {
    const sources = vault.sources;
    // Some native webviews expose getRandomValues but not randomUUID.
    const nextRevision = crypto.randomUUID?.() ?? encode(crypto.getRandomValues(new Uint8Array(16)));
    const body: VaultPayload = {
      ...sources[vault.activeKey], v: 2, sources, revision: nextRevision, recoveryKey,
    };
    try {
      await invoke("settings_secrets_write", { content: JSON.stringify(body) });
    } catch (error) {
      await savePending(sources);
      throw error;
    }
    revision = nextRevision;
    try { localStorage.removeItem(JOURNAL); } catch { /* stale revisions cannot override a new write */ }
    setStorageDegraded(false);
  });
  writes = next;
  return next;
}

function readBlob(key: string): Record<string, unknown> | null {
  try {
    const raw = localStorage.getItem(key);
    const parsed = raw == null ? null : (JSON.parse(raw) as unknown);
    return parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/**
 * Load the keychain, move every secret still sitting in a settings blob into it, and
 * strip the blobs only after the keychain write succeeded. `sourceKeys` lists every
 * blob that may carry secrets; `activeKey` is the one the app is using.
 */
export async function hydrateSecretVault(activeKey: string, sourceKeys: string[], mirrorKey: string): Promise<boolean> {
  if (!isTauri) return false;
  await writes.catch(() => undefined);
  let stored: VaultPayload | null;
  try {
    const raw = await invoke<string | null>("settings_secrets_read");
    stored = raw ? (JSON.parse(raw) as VaultPayload) : null;
    recoveryKey = stored?.recoveryKey ?? encode(crypto.getRandomValues(new Uint8Array(32)));
    revision = stored?.revision ?? "";
    const pending = await recoverPending();
    if (pending) stored = { v: 2, sources: pending };
  } catch {
    setStorageDegraded(true);
    return false;
  }
  const sources: Record<string, SettingsSecrets> = {};
  if (stored?.v === 2 && stored.sources) {
    for (const [key, secrets] of Object.entries(stored.sources)) sources[key] = pickSecrets(secrets);
  } else if (stored) {
    sources[activeKey] = pickSecrets(stored);
  }
  const blobs = [...new Set([...sourceKeys, mirrorKey])];
  for (const key of blobs) {
    const blob = readBlob(key);
    if (!blob) continue;
    // The mirror is a copy of the active source, never a source of its own.
    const target = key === mirrorKey ? activeKey : key;
    sources[target] = { ...pickSecrets(blob), ...sources[target] };
  }
  vault.sources = sources;
  vault.activeKey = activeKey;
  try {
    await writeVault();
  } catch {
    // A readable vault with an existing key can still protect later edits.
    vault.active = Boolean(revision);
    setStorageDegraded(true);
    return false;
  }
  vault.active = true;
  setStorageDegraded(false);
  for (const key of blobs) {
    const blob = readBlob(key);
    if (!blob) continue;
    try {
      localStorage.setItem(key, JSON.stringify(withoutSecrets(blob)));
    } catch {
      continue;
    }
  }
  return true;
}

/** Record a source's secrets; the keychain is rewritten only when something changed. */
export function stashSecrets(sourceKey: string, secrets: SettingsSecrets): void {
  if (!vault.active) return;
  const changed =
    vault.activeKey !== sourceKey || JSON.stringify(vault.sources[sourceKey] ?? {}) !== JSON.stringify(secrets);
  vault.activeKey = sourceKey;
  vault.sources = { ...vault.sources, [sourceKey]: secrets };
  if (changed) void flushSecretVault();
}

export function copyVaultSecrets(from: string, to: string): void {
  if (!vault.active || !vault.sources[from]) return;
  vault.sources = { ...vault.sources, [to]: { ...vault.sources[from] } };
  void flushSecretVault();
}

export function dropVaultSecrets(sourceKey: string): void {
  if (!vault.active || !vault.sources[sourceKey]) return;
  const { [sourceKey]: _dropped, ...rest } = vault.sources;
  void _dropped;
  vault.sources = rest;
  void flushSecretVault();
}

/** A failed flush leaves the in-memory values active and the journal encrypted. */
export async function flushSecretVault(): Promise<boolean> {
  if (!vault.active) return false;
  try {
    await writeVault();
    return true;
  } catch {
    // Native error messages can contain credential details; never log their payload.
    console.warn("[settings] secure credential storage unavailable");
    setStorageDegraded(true);
    return false;
  }
}

export function resetSecretVaultForTests(): void {
  vault.active = false;
  vault.activeKey = "";
  vault.sources = {};
  writes = Promise.resolve();
  recoveryKey = "";
  revision = "";
  setStorageDegraded(false);
}
