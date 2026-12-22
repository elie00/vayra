const resets = new Set<() => void>();

/**
 * Registers a module-level cache reset callback to run whenever the active
 * profile changes or is removed. Keeps `profiles.tsx` decoupled from feature
 * stores without circular imports.
 */
export function registerProfileCacheReset(fn: () => void): () => void {
  resets.add(fn);
  return () => {
    resets.delete(fn);
  };
}

export function flushProfileCaches(nextProfileId?: string): void {
  for (const fn of resets) {
    try {
      fn();
    } catch {
      /* isolate individual cache resets */
    }
  }
  if (typeof window !== "undefined") {
    window.dispatchEvent(
      new CustomEvent("vayra:profile-changed", { detail: { profileId: nextProfileId ?? null } }),
    );
  }
}
