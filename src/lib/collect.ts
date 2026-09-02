/**
 * Group values by key.
 *
 * Exists because the obvious inline version is quadratic:
 *
 *   map.set(key, [...(map.get(key) ?? []), value])
 *
 * That rebuilds the whole bucket on every row. It is invisible at a few
 * hundred transactions and painful at a few thousand — importing two years of
 * history made Home and the net-worth page visibly slow, because each render
 * did roughly two million array copies across the seven places that had
 * written it that way.
 */
export function groupBy<T, K>(items: Iterable<T>, key: (item: T) => K): Map<K, T[]> {
  const groups = new Map<K, T[]>();
  for (const item of items) {
    const k = key(item);
    const bucket = groups.get(k);
    if (bucket) bucket.push(item);
    else groups.set(k, [item]);
  }
  return groups;
}

/** As groupBy, but storing a derived value rather than the item itself. */
export function groupByInto<T, K, V>(
  items: Iterable<T>,
  key: (item: T) => K,
  value: (item: T) => V,
): Map<K, V[]> {
  const groups = new Map<K, V[]>();
  for (const item of items) {
    const k = key(item);
    const v = value(item);
    const bucket = groups.get(k);
    if (bucket) bucket.push(v);
    else groups.set(k, [v]);
  }
  return groups;
}
