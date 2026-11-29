/**
 * Benchmark storage.
 *
 * The daily job re-fetches five years of closes every run, so almost every
 * write is an update of a row that already exists. That path has to keep each
 * date's own close.
 */

import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { sql } from '@/db';
import { getBenchmarkPrices, storeBenchmarkPrices } from '@/lib/portfolio/benchmark';
import { resetDatabase } from './helpers/db';

beforeEach(resetDatabase);
afterAll(async () => {
  await sql.end();
});

describe('storing benchmark closes', () => {
  it('keeps every date’s own close when a refresh overlaps stored history', async () => {
    const prices = [
      { date: '2026-09-21', close: 650012n },
      { date: '2026-09-22', close: 652240n },
      { date: '2026-09-23', close: 648810n },
    ];

    await storeBenchmarkPrices('^SPX', prices);
    // The next day's fetch returns the same dates plus one more.
    await storeBenchmarkPrices('^SPX', [...prices, { date: '2026-09-24', close: 655501n }]);

    expect(await getBenchmarkPrices('^SPX', '2026-09-01', '2026-09-30')).toEqual([
      ...prices,
      { date: '2026-09-24', close: 655501n },
    ]);
  });

  it('applies a revised close to the date it belongs to', async () => {
    await storeBenchmarkPrices('^SPX', [
      { date: '2026-09-22', close: 652240n },
      { date: '2026-09-23', close: 648810n },
    ]);
    await storeBenchmarkPrices('^SPX', [
      { date: '2026-09-22', close: 652240n },
      { date: '2026-09-23', close: 648999n },
    ]);

    const stored = await getBenchmarkPrices('^SPX', '2026-09-01', '2026-09-30');
    expect(stored.map((p) => p.close)).toEqual([652240n, 648999n]);
  });
});
