import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { db } from '@/db';
import { institutions, plaidItems } from '@/db/schema';
import { sealAccessToken } from '@/lib/plaid/token';
import { closeDatabase, resetDatabase } from './helpers/db';

/** How long each institution pretends to spend waiting on its bank. */
const LATENCY_MS = 120;

vi.mock('@/lib/plaid/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/plaid/client')>();
  const wait = () => new Promise((resolve) => setTimeout(resolve, LATENCY_MS));
  return {
    ...actual,
    getAccounts: async () => {
      await wait();
      return [];
    },
    getBalances: async () => {
      await wait();
      return [];
    },
    syncTransactions: async (_t: string, cursor: string | null) => {
      await wait();
      return { added: [], modified: [], removed: [], nextCursor: cursor ?? 'c0', hasMore: false };
    },
    getHoldings: async () => {
      await wait();
      return { holdings: [], securities: [] };
    },
    getInvestmentTransactions: async () => {
      await wait();
      return { transactions: [], securities: [] };
    },
  };
});

const { syncAllItems } = await import('@/lib/plaid/sync');

afterAll(closeDatabase);
beforeEach(resetDatabase);

async function connections(count: number) {
  for (let i = 0; i < count; i++) {
    const [institution] = await db
      .insert(institutions)
      .values({ plaidInstitutionId: `ins_${i}`, name: `Bank ${i}` })
      .returning();
    await db.insert(plaidItems).values({
      institutionId: institution.id,
      providerItemId: `item_${i}`,
      accessToken: sealAccessToken('access-test-token'),
    });
  }
}

/**
 * Each institution is mostly spent waiting on a different company's servers.
 * Serially that wait was the whole runtime — four institutions at around seven
 * seconds each used most of the daily job's budget, which is why the cron was
 * moved to cached balances rather than made faster.
 */
describe('syncing several institutions', () => {
  it('waits on them together rather than one after another', async () => {
    await connections(4);

    const started = Date.now();
    const results = await syncAllItems({ live: false });
    const elapsed = Date.now() - started;

    expect(results).toHaveLength(4);
    expect(results.every((r) => !r.failed)).toBe(true);

    // Five awaited calls per item. Serially that is 4 × 5 × 120ms = 2.4s;
    // together it is closer to one item's worth. The bound sits between.
    expect(elapsed).toBeLessThan(1_500);
  });

  it('returns results in item order, not completion order', async () => {
    await connections(4);
    const results = await syncAllItems({ live: false });
    expect(results.map((r) => r.institutionName)).toEqual([
      'Bank 0',
      'Bank 1',
      'Bank 2',
      'Bank 3',
    ]);
  });

  it('reports every item even when there are more than run at once', async () => {
    await connections(9);
    const results = await syncAllItems({ live: false });
    expect(results).toHaveLength(9);
    expect(results.every((r) => r !== undefined)).toBe(true);
  });
});
