import { describe, expect, it } from 'vitest';
import { groupBy, groupByInto } from '../collect';

describe('grouping', () => {
  it('collects items under their key, in order', () => {
    const grouped = groupBy([1, 2, 3, 4, 5], (n) => (n % 2 === 0 ? 'even' : 'odd'));
    expect(grouped.get('odd')).toEqual([1, 3, 5]);
    expect(grouped.get('even')).toEqual([2, 4]);
  });

  it('returns an empty map for no items', () => {
    expect(groupBy([], () => 'k').size).toBe(0);
  });

  it('stores a derived value when asked', () => {
    const grouped = groupByInto([{ a: 1 }, { a: 2 }], () => 'k', (o) => o.a);
    expect(grouped.get('k')).toEqual([1, 2]);
  });

  it('stays linear, which is the whole point', () => {
    // The quadratic version copies ~n²/2 elements; this is a smoke test that
    // 50k rows group without the page hanging.
    const items = Array.from({ length: 50_000 }, (_, i) => i);
    const started = Date.now();
    const grouped = groupBy(items, (n) => n % 5);
    expect(grouped.get(0)).toHaveLength(10_000);
    expect(Date.now() - started).toBeLessThan(1000);
  });
});
