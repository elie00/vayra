export function lruSet<K, V>(map: Map<K, V>, key: K, value: V, max: number): void {
  const cap = Number.isFinite(max) ? Math.max(0, Math.floor(max)) : 0;
  if (cap === 0) {
    map.clear();
    return;
  }
  map.delete(key);
  map.set(key, value);
  while (map.size > cap) {
    const first = map.keys().next();
    if (first.done) break;
    map.delete(first.value);
  }
}

export function lruGet<K, V>(map: Map<K, V>, key: K): V | undefined {
  const v = map.get(key);
  if (v === undefined) return undefined;
  map.delete(key);
  map.set(key, v);
  return v;
}
