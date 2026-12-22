import { lumaStore } from "./store";

/**
 * True when playback, history, search-recents, discovery events, and external
 * scrobbles are allowed to be recorded for the active profile.
 * Returns false in Private / "Don't remember activity" mode (`rememberActivity === false`).
 */
export function isActivityRecordingEnabled(profileId?: string): boolean {
  try {
    const store = lumaStore(profileId);
    const snapshot = store?.getSnapshot?.();
    return snapshot?.document?.preferences?.rememberActivity !== false;
  } catch {
    return true;
  }
}
