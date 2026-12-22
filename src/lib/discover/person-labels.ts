const personCache = new Map<number, string>();
const personNameToId = new Map<string, number>();

function normalizePersonName(name: string): string {
  return name.trim().toLowerCase();
}

export function setPersonLabels(labels: Map<number, string>): void {
  for (const [id, name] of labels) {
    const clean = name.trim();
    if (!Number.isFinite(id) || !clean) continue;
    personCache.set(id, clean);
    personNameToId.set(normalizePersonName(clean), id);
  }
}

export function getPersonLabel(id: number): string | null {
  return personCache.get(id) ?? null;
}

export function getPersonLabels(): ReadonlyMap<number, string> {
  return personCache;
}

export function findPersonIdByName(name: string): number | undefined {
  const key = normalizePersonName(name);
  return key ? personNameToId.get(key) : undefined;
}

export function clearPersonLabels(): void {
  personCache.clear();
  personNameToId.clear();
}
