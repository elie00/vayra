export type CurfewRecord = { date: string; seconds: number; unlocked: boolean };

function todayKey(): string {
  const d = new Date();
  return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
}

function storageKey(id: string): string {
  return `harbor.curfew.${id}`;
}

export function sanitizeCurfewSeconds(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : 0;
}

export function loadCurfew(id: string): CurfewRecord {
  const today = todayKey();
  try {
    const raw = localStorage.getItem(storageKey(id));
    if (!raw) return { date: today, seconds: 0, unlocked: false };
    const parsed = JSON.parse(raw) as Partial<CurfewRecord>;
    if (parsed.date !== today) return { date: today, seconds: 0, unlocked: false };
    return { date: today, seconds: sanitizeCurfewSeconds(parsed.seconds), unlocked: parsed.unlocked === true };
  } catch {
    return { date: today, seconds: 0, unlocked: false };
  }
}

export function saveCurfew(id: string, rec: CurfewRecord): void {
  try {
    const safe: CurfewRecord = {
      date: typeof rec.date === "string" && rec.date.length > 0 ? rec.date : todayKey(),
      seconds: sanitizeCurfewSeconds(rec.seconds),
      unlocked: rec.unlocked === true,
    };
    localStorage.setItem(storageKey(id), JSON.stringify(safe));
  } catch {
    return;
  }
}

export function isProfileCurfewLocked(
  profile: { id?: string | null; kid?: { curfewMinutes?: number | null } | null } | null | undefined,
): boolean {
  const limit = profile?.kid?.curfewMinutes ?? null;
  if (!profile?.id || !limit) return false;
  const rec = loadCurfew(profile.id);
  return !rec.unlocked && rec.seconds >= limit * 60;
}
