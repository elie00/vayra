import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import type { HiddenTabs } from "./lockable-tabs";
import { disposeLumaStore } from "./luma/store";
import { lumaBackupKey, lumaStorageKey } from "./luma/storage";
import { flushProfileCaches } from "./profile-reset";
import type { ContentFilters } from "./settings";
import { dropProfileBlob } from "./settings/profile-store";

export const PROFILE_COLORS = [
  "#7dd3fc",
  "#60a5fa",
  "#a78bfa",
  "#f472b6",
  "#fb7185",
  "#8267ff",
  "#4b9dff",
  "#a3e635",
  "#34d399",
  "#22d3ee",
] as const;

export type ProfileColor = string;

export type KidConfig = {
  age: number;
  curfewMinutes: number | null;
  parentPinHash: string | null;
};

export const DEFAULT_KID: KidConfig = { age: 7, curfewMinutes: null, parentPinHash: null };

export type Profile = {
  id: string;
  name: string;
  avatar: string | null;
  color: ProfileColor;
  isPrimary: boolean;
  shareStremioWith: string | null;
  passwordHash: string | null;
  hideContent: ContentFilters | null;
  lockedTabs: HiddenTabs | null;
  kid: KidConfig | null;
  settingsLinked?: boolean;
  createdAt: number;
};

type ProfilesState = {
  profiles: Profile[];
  activeId: string | null;
};

export type PickerView =
  | { kind: "list" }
  | { kind: "create" }
  | { kind: "edit"; profileId: string }
  | { kind: "unlock"; profileId: string };

type ProfilesValue = {
  profiles: Profile[];
  activeId: string | null;
  activeProfile: Profile | null;
  pickerOpen: boolean;
  pickerView: PickerView;
  openPicker: (view?: PickerView) => void;
  setPickerView: (view: PickerView) => void;
  closePicker: () => void;
  selectProfile: (id: string, opts?: { unlocked?: boolean }) => void;
  sessionUnlockedIds: Set<string>;
  clearSessionUnlock: (id: string) => void;
  createProfile: (input: {
    name: string;
    avatar?: string | null;
    color: ProfileColor;
    kid?: KidConfig | null;
  }) => Profile;
  updateProfile: (id: string, patch: Partial<Omit<Profile, "id" | "createdAt" | "isPrimary">>) => void;
  deleteProfile: (id: string) => void;
};

const STORAGE_KEY = "harbor.profiles.v1";
const TOGETHER_NAME_KEY = "harbor.together.name";
const SETTINGS_KEY = "harbor.settings";
const LEGACY_PARENTAL_KEY = "harbor.parental";

function readLegacyParental(): { hiddenTabs: HiddenTabs | null; hadPin: boolean } {
  try {
    const raw = localStorage.getItem(LEGACY_PARENTAL_KEY);
    if (!raw) return { hiddenTabs: null, hadPin: false };
    const parsed = JSON.parse(raw) as { hiddenTabs?: HiddenTabs; pinHash?: string | null };
    const hidden = parsed.hiddenTabs ?? null;
    const hadAny = !!hidden && Object.values(hidden).some(Boolean);
    return {
      hiddenTabs: hadAny ? hidden : null,
      hadPin: typeof parsed.pinHash === "string" && parsed.pinHash.length > 0,
    };
  } catch {
    return { hiddenTabs: null, hadPin: false };
  }
}

function generateGuestName(): string {
  return `Guest ${1000 + Math.floor(Math.random() * 9000)}`;
}

const PLACEHOLDER_NAMES = new Set(["Me", "You", "Profile"]);

export function isPlaceholderName(name: string | null | undefined): boolean {
  if (!name) return true;
  const trimmed = name.trim();
  if (!trimmed) return true;
  if (PLACEHOLDER_NAMES.has(trimmed)) return true;
  return /^Guest \d+$/.test(trimmed);
}

/** The name chosen for watch parties, when the viewer picked a real one. */
function chosenTogetherName(): string | null {
  try {
    const existing = localStorage.getItem(TOGETHER_NAME_KEY)?.trim();
    return existing && !isPlaceholderName(existing) ? existing : null;
  } catch {
    return null;
  }
}

function defaultPrimaryName(): string {
  return chosenTogetherName() ?? generateGuestName();
}

function readSettingsIdentity(): { color: string | null; avatar: string | null } {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) return { color: null, avatar: null };
    const parsed = JSON.parse(raw) as { harborColor?: unknown; harborAvatar?: unknown };
    const color =
      typeof parsed.harborColor === "string" && /^#[0-9a-f]{6}$/i.test(parsed.harborColor)
        ? parsed.harborColor
        : null;
    const avatar =
      typeof parsed.harborAvatar === "string" && parsed.harborAvatar.length > 0
        ? parsed.harborAvatar
        : null;
    return { color, avatar };
  } catch {
    return { color: null, avatar: null };
  }
}

const LAST_SELECT_KEY = "harbor.profile.lastSelectAt";
function markProfileSelectedNow(): void {
  try {
    localStorage.setItem(LAST_SELECT_KEY, String(Date.now()));
  } catch {
    /* ignore */
  }
}

function readState(): ProfilesState {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { profiles: [], activeId: null };
    const parsed = JSON.parse(raw) as ProfilesState;
    if (!parsed || !Array.isArray(parsed.profiles)) {
      return { profiles: [], activeId: null };
    }
    const primary = parsed.profiles.find((p) => p.isPrimary);
    const primaryId = primary?.id ?? null;
    const chosenName = chosenTogetherName();
    const identity = readSettingsIdentity();
    const legacyParental = readLegacyParental();
    const migrated = parsed.profiles.map((p) => {
      const next = { ...p };
      if (typeof p.shareStremioWith === "undefined") {
        next.shareStremioWith = p.isPrimary ? null : primaryId;
      }
      if (typeof p.passwordHash === "undefined") {
        next.passwordHash = null;
      }
      if (typeof p.hideContent === "undefined") {
        next.hideContent = null;
      }
      if (typeof p.lockedTabs === "undefined") {
        next.lockedTabs = p.isPrimary ? legacyParental.hiddenTabs : null;
      }
      if (typeof p.kid === "undefined" || p.kid == null) {
        next.kid = null;
      } else {
        next.kid = {
          age: p.kid.age ?? 7,
          curfewMinutes: p.kid.curfewMinutes ?? null,
          parentPinHash: p.kid.parentPinHash ?? null,
        };
      }
      if (p.isPrimary) {
        // A guest name stays put: drawing a new one on every launch renamed
        // the profile each time the app opened.
        if (isPlaceholderName(p.name)) {
          next.name = chosenName ?? (/^Guest \d+$/.test(p.name?.trim() ?? "") ? p.name : generateGuestName());
        }
        if (identity.color) next.color = identity.color;
        if (identity.avatar != null && !identity.avatar.startsWith("/kids/avatars/")) {
          next.avatar = identity.avatar;
        }
      }
      if (next.kid == null && typeof next.avatar === "string" && next.avatar.startsWith("/kids/avatars/")) {
        next.avatar = null;
      }
      return next;
    });
    return { profiles: migrated, activeId: parsed.activeId };
  } catch {
    return { profiles: [], activeId: null };
  }
}

function writeState(state: ProfilesState): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    return;
  }
}

function newId(): string {
  return `p_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

const Ctx = createContext<ProfilesValue | null>(null);

export function ProfilesProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<ProfilesState>(() => {
    const loaded = readState();
    if (loaded.profiles.length === 0) {
      const identity = readSettingsIdentity();
      const legacyParental = readLegacyParental();
      const primary: Profile = {
        id: newId(),
        name: defaultPrimaryName(),
        avatar: identity.avatar,
        color: identity.color ?? PROFILE_COLORS[0],
        isPrimary: true,
        shareStremioWith: null,
        passwordHash: null,
        hideContent: null,
        lockedTabs: legacyParental.hiddenTabs,
        kid: null,
        createdAt: Date.now(),
      };
      const initial: ProfilesState = { profiles: [primary], activeId: primary.id };
      writeState(initial);
      return initial;
    }
    const primary = loaded.profiles.find((p) => p.isPrimary) ?? loaded.profiles[0];
    // Always keep the single primary profile active (preserving its id so LUMA storage stays intact)
    // and linked to the unified shared settings store.
    const unifiedProfiles = loaded.profiles.map((p) =>
      p.id === primary.id ? { ...p, isPrimary: true, settingsLinked: true } : p,
    );
    return { profiles: unifiedProfiles, activeId: primary.id };
  });
  // Single unified account profile: never auto-open a "Who's watching" picker on launch or resume.
  const pickerOpen = false;
  const [pickerView, setPickerViewState] = useState<PickerView>({ kind: "list" });

  useEffect(() => {
    writeState(state);
  }, [state]);

  const activeProfile = useMemo(
    () => state.profiles.find((p) => p.id === state.activeId) ?? state.profiles[0] ?? null,
    [state.profiles, state.activeId],
  );

  const [sessionUnlockedIds, setSessionUnlockedIds] = useState<Set<string>>(() => new Set());
  const clearSessionUnlock = useCallback((id: string) => {
    setSessionUnlockedIds((prev) => {
      if (!prev.has(id)) return prev;
      const next = new Set(prev);
      next.delete(id);
      return next;
    });
  }, []);
  const selectProfile = useCallback((id: string, opts?: { unlocked?: boolean }) => {
    if (opts?.unlocked) {
      setSessionUnlockedIds((prev) => (prev.has(id) ? prev : new Set(prev).add(id)));
    }
    markProfileSelectedNow();
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as ProfilesState;
        parsed.activeId = id;
        localStorage.setItem(STORAGE_KEY, JSON.stringify(parsed));
      }
    } catch {}
    flushProfileCaches(id);
    setState((s) => ({ ...s, activeId: id }));
    setPickerViewState({ kind: "list" });
  }, []);

  const openPicker = useCallback((_view?: PickerView) => {
    void _view;
  }, []);
  const setPickerView = useCallback((view: PickerView) => setPickerViewState(view), []);
  const closePicker = useCallback(() => {
    setPickerViewState({ kind: "list" });
  }, []);

  const primaryId = useMemo(
    () => (state.profiles.find((p) => p.isPrimary) ?? state.profiles[0])?.id ?? null,
    [state.profiles],
  );

  const createProfile = useCallback<ProfilesValue["createProfile"]>(
    ({ name, avatar, color, kid }) => {
      const created: Profile = {
        id: newId(),
        name: name.trim().slice(0, 32) || "Profile",
        avatar: avatar ?? null,
        color,
        isPrimary: false,
        shareStremioWith: primaryId,
        passwordHash: null,
        hideContent: null,
        lockedTabs: null,
        kid: kid ?? null,
        settingsLinked: true,
        createdAt: Date.now(),
      };
      setState((s) => {
        const primary = s.profiles.find((p) => p.isPrimary) ?? s.profiles[0];
        const next =
          created.shareStremioWith === (primary?.id ?? null)
            ? created
            : { ...created, shareStremioWith: primary?.id ?? null };
        return { ...s, profiles: [...s.profiles, next] };
      });
      return created;
    },
    [primaryId],
  );

  const updateProfile = useCallback<ProfilesValue["updateProfile"]>((id, patch) => {
    setState((s) => ({
      ...s,
      profiles: s.profiles.map((p) =>
        p.id === id
          ? {
              ...p,
              ...patch,
              name: patch.name != null ? patch.name.trim().slice(0, 32) || p.name : p.name,
            }
          : p,
      ),
    }));
  }, []);

  const deleteProfile = useCallback<ProfilesValue["deleteProfile"]>((id) => {
    setState((s) => {
      const target = s.profiles.find((p) => p.id === id);
      if (!target || target.isPrimary) return s;
      const profiles = s.profiles
        .filter((p) => p.id !== id)
        .map((p) => (p.shareStremioWith === id ? { ...p, shareStremioWith: null } : p));
      const activeId = s.activeId === id ? profiles[0]?.id ?? null : s.activeId;
      try {
        const encoded = encodeURIComponent(id);
        for (const base of [
          "harbor.resume",
          "harbor.manualwatched.v1",
          "harbor.manualunwatched.v1",
          "harbor.manualwatched.meta.v1",
          "harbor.manualwatched.dismissed.v1",
          "harbor.moviewatched.v1",
          "harbor.localcw.v1",
          "harbor.cw.dismissed.v1",
          "harbor.player.prefs.v1",
          "vayra.scene-memory.v1",
          "harbor.series.lifecycle.v1",
          "harbor.playback-history.v1",
          "harbor.discover.v1",
          "harbor.feed-prefs.v2",
          "harbor.search.recent",
          "harbor.customlists.v1",
        ]) localStorage.removeItem(base + ".profile." + encoded);
        localStorage.removeItem(`harbor.auth.${id}`);
        localStorage.removeItem(`harbor.favorites.v1.${id}`);
        localStorage.removeItem(`harbor.localwatchlist.v1.${id}`);
        localStorage.removeItem(`harbor.trakt.session.v1.${id}`);
        localStorage.removeItem(`harbor.simkl.session.v1.${id}`);
        localStorage.removeItem(`harbor.anilist.session.v1.${id}`);
        localStorage.removeItem(`harbor.mal.session.v1.${id}`);
        localStorage.removeItem(`harbor.simkl.cache.v2.${id}`);
        localStorage.removeItem(`harbor.anilist.synced.v1.${id}`);
        localStorage.removeItem(`harbor.mal.synced.v1.${id}`);
        localStorage.removeItem(`harbor.curfew.${id}`);
        localStorage.removeItem(lumaStorageKey(id));
        localStorage.removeItem(lumaBackupKey(id));
        localStorage.removeItem(`vayra.sync.outbox.v1.${encoded}`);
      } catch {
        /* ignore */
      }
      disposeLumaStore(id);
      dropProfileBlob(id);
      if (s.activeId === id) {
        try {
          localStorage.setItem(STORAGE_KEY, JSON.stringify({ profiles, activeId }));
        } catch {
          /* ignore */
        }
        flushProfileCaches(activeId ?? undefined);
      }
      return { profiles, activeId };
    });
  }, []);

  const value = useMemo<ProfilesValue>(
    () => ({
      profiles: state.profiles,
      activeId: state.activeId,
      activeProfile,
      pickerOpen,
      pickerView,
      openPicker,
      setPickerView,
      closePicker,
      selectProfile,
      sessionUnlockedIds,
      clearSessionUnlock,
      createProfile,
      updateProfile,
      deleteProfile,
    }),
    [
      state.profiles,
      state.activeId,
      activeProfile,
      pickerOpen,
      pickerView,
      sessionUnlockedIds,
      clearSessionUnlock,
      openPicker,
      setPickerView,
      closePicker,
      selectProfile,
      createProfile,
      updateProfile,
      deleteProfile,
    ],
  );

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useProfiles(): ProfilesValue {
  const v = useContext(Ctx);
  if (!v) throw new Error("useProfiles outside ProfilesProvider");
  return v;
}

export function useActiveKid(): KidConfig | null {
  const { activeProfile } = useProfiles();
  return activeProfile?.kid ?? null;
}

export function stremioSourceProfileId(
  active: Profile | null,
  profiles: Profile[],
): string | null {
  if (!active) return null;
  if (!active.shareStremioWith) return active.id;
  const exists = profiles.some((p) => p.id === active.shareStremioWith);
  return exists ? active.shareStremioWith : active.id;
}
