const DB_NAME = "vayra-profile-media";
const STORE_NAME = "banners";
const BANNER_VISIBLE_PREFIX = "vayra.profile.bannerVisible.v1.";

function visibleKey(profileId: string): string {
  return `${BANNER_VISIBLE_PREFIX}${profileId || "default"}`;
}

export function getProfileBannerVisible(profileId: string): boolean {
  try {
    const raw = localStorage.getItem(visibleKey(profileId));
    if (raw === "false") return false;
    return true;
  } catch {
    return true;
  }
}

export function setProfileBannerVisible(profileId: string, visible: boolean): void {
  try {
    localStorage.setItem(visibleKey(profileId), visible ? "true" : "false");
  } catch {
    // Ignore storage quota / private mode failures.
  }
}

function openBannerDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === "undefined") return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

function fileToDataUrl(blob: Blob): Promise<string | null> {
  return new Promise((resolve) => {
    if (typeof FileReader === "undefined") {
      resolve(null);
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      resolve(typeof reader.result === "string" ? reader.result : null);
    };
    reader.onerror = () => resolve(null);
    reader.readAsDataURL(blob);
  });
}

/** Loads the custom local banner image data URL for a profile, if saved. */
export async function loadProfileBanner(profileId: string): Promise<string | null> {
  const db = await openBannerDb();
  if (!db) return null;
  try {
    const stored = await new Promise<unknown>((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, "readonly");
        const req = tx.objectStore(STORE_NAME).get(profileId || "default");
        req.onsuccess = () => resolve(req.result ?? null);
        req.onerror = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
    if (!stored) return null;
    if (typeof stored === "string") return stored;
    if (stored instanceof Blob) return await fileToDataUrl(stored);
    return null;
  } finally {
    db.close();
  }
}

/** Persists a user-selected local image as the profile's banner in IndexedDB. */
export async function saveProfileBanner(profileId: string, file: Blob): Promise<string | null> {
  const dataUrl = await fileToDataUrl(file);
  if (!dataUrl) return null;
  const db = await openBannerDb();
  if (!db) return dataUrl;
  try {
    await new Promise<void>((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, "readwrite");
        tx.objectStore(STORE_NAME).put(dataUrl, profileId || "default");
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      } catch {
        resolve();
      }
    });
    return dataUrl;
  } finally {
    db.close();
  }
}

/** Removes the saved local banner image for a profile. */
export async function clearProfileBanner(profileId: string): Promise<void> {
  const db = await openBannerDb();
  if (!db) return;
  try {
    await new Promise<void>((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, "readwrite");
        tx.objectStore(STORE_NAME).delete(profileId || "default");
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      } catch {
        resolve();
      }
    });
  } finally {
    db.close();
  }
}
