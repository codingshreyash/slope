import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import { db } from '@/db';
import { institutions, plaidItems, transactions } from '@/db/schema';
import { sealAccessToken } from '@/lib/plaid/token';
import { closeDatabase, resetDatabase } from './helpers/db';

const PAGE = 2_000;

const fake = vi.hoisted(() => ({
  /** Pages handed to the code, shifted as it paginates. */
  pages: [] as unknown[],
}));

vi.mock('@/lib/plaid/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/plaid/client')>();
  return {
    ...actual,
    getAccounts: async () => [
      {
        account_id: 'acct_scale',
        name: 'Checking',
        official_name: null,
        type: 'depository',
        subtype: 'checking',
        mask: '0000',
        balances: { current: 1000, available: 1000, iso_currency_code: 'USD' },
      },
    ],
    getBalances: async () => [
      {
        account_id: 'acct_scale',
        name: 'Checking',
        official_name: null,
        type: 'depository',
        subtype: 'checking',
        mask: '0000',
        balances: { current: 1000, available: 1000, iso_currency_code: 'USD' },
      },
    ],
    syncTransactions: async (_t: string, cursor: string | null) => {
      const page = fake.pages.shift();
      if (!page) {
        return { added: [], modified: [], removed: [], nextCursor: cursor ?? 'c0', hasMore: false };
      }
      return page;
    },
    getHoldings: async () => ({ holdings: [], securities: [] }),
    getInvestmentTransactions: async () => ({ transactions: [], securities: [] }),
  };
});

const { syncItemById } = await import('@/lib/plaid/sync');

afterAll(closeDatabase);

const txn = (i: number) => ({
  transaction_id: `txn_scale_${i}`,
  pending_transaction_id: null,
  account_id: 'acct_scale',
  name: 'NTH ST CAFE',
  merchant_name: null,
  amount: 11.4,
  iso_currency_code: 'USD',
  date: '2026-03-04',
  pending: false,
  personal_finance_category: null,
});

let itemId: string;

beforeEach(async () => {
  await resetDatabase();
  fake.pages = [];
  const [institution] = await db
    .insert(institutions)
    .values({ plaidInstitutionId: 'ins_scale', name: 'Scale Bank' })
    .returning();
  const [item] = await db
    .insert(plaidItems)
    .values({
      institutionId: institution.id,
      providerItemId: 'item_scale',
      accessToken: sealAccessToken('access-test-token'),
    })
    .returning();
  itemId = item.id;
});

/**
 * A first sync pulling two years was thousands of sequential round trips —
 * one per transaction, each a full network turn to the database for a row
 * already in hand.
 */
describe('a large page of transactions', () => {
  it('writes the page and counts every row as added', async () => {
    fake.pages = [
      {
        added: Array.from({ length: PAGE }, (_, i) => txn(i)),
        modified: [],
        removed: [],
        nextCursor: 'c1',
        hasMore: false,
      },
    ];

    const started = Date.now();
    const result = await syncItemById(itemId, { live: false });
    const elapsed = Date.now() - started;

    expect(result.transactionsAdded).toBe(PAGE);
    expect(result.transactionsUpdated).toBe(0);
    expect(await db.select().from(transactions)).toHaveLength(PAGE);

    // Per-row this was 2,000 round trips; batched it is a handful.
    expect(elapsed).toBeLessThan(10_000);
  });

  it('counts a second run as updates, not additions', async () => {
    const page = () => ({
      added: Array.from({ length: PAGE }, (_, i) => txn(i)),
      modified: [],
      removed: [],
      nextCursor: 'c1',
      hasMore: false,
    });

    fake.pages = [page()];
    await syncItemById(itemId, { live: false });

    fake.pages = [page()];
    const second = await syncItemById(itemId, { live: false });

    // Idempotency, which is the property the whole sync is built around.
    expect(second.transactionsAdded).toBe(0);
    expect(second.transactionsUpdated).toBe(PAGE);
    expect(await db.select().from(transactions)).toHaveLength(PAGE);
  });

  it('still supersedes a pending transaction inside a batch', async () => {
    fake.pages = [
      {
        added: [{ ...txn(1), transaction_id: 'txn_pending', pending: true }],
        modified: [],
        removed: [],
        nextCursor: 'c1',
        hasMore: false,
      },
    ];
    await syncItemById(itemId, { live: false });

    fake.pages = [
      {
        added: [{ ...txn(1), transaction_id: 'txn_posted', pending_transaction_id: 'txn_pending' }],
        modified: [],
        removed: [],
        nextCursor: 'c2',
        hasMore: false,
      },
    ];
    await syncItemById(itemId, { live: false });

    const rows = await db.select().from(transactions);
    expect(rows).toHaveLength(1);
    expect(rows[0].providerTransactionId).toBe('txn_posted');
    expect(
      await db
        .select()
        .from(transactions)
        .where(eq(transactions.providerTransactionId, 'txn_pending')),
    ).toHaveLength(0);
  });
});
