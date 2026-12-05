/**
 * Attach deterministic, content-derived React keys to a list without using
 * array indices. Duplicate base keys receive an occurrence suffix (`#2`, `#3`).
 */
export function withStableKeys<T>(
  items: readonly T[],
  baseKey: (item: T) => string,
): Array<{ key: string; item: T; index: number }> {
  const seen = new Map<string, number>();
  return items.map((item, index) => {
    const base = baseKey(item);
    const count = (seen.get(base) ?? 0) + 1;
    seen.set(base, count);
    return { key: count === 1 ? base : `${base}#${count}`, item, index };
  });
}
