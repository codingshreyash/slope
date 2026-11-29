/**
 * Classification against real Postgres.
 *
 * The pure logic is tested in src/lib; this covers what only the database can
 * show: that re-running is idempotent, that a resync does not undo the owner's
 * own corrections, and that transfer state from a previous run is cleared
 * rather than left to rot.
 */

import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { db } from '@/db';
import {
  accounts,
  categories,
  categorizationRules,
  institutions,
  plaidItems,
  transactions,
  users,
} from '@/db/schema';
import {
  applyClassification,
  clearSplits,
  getSplits,
  seedCategories,
  setExcluded,
  setManualCategory,
  setReimbursementSplit,
} from '@/lib/categories/apply';
import { getTriageQueue } from '@/lib/categories/triage';
import { sealAccessToken } from '@/lib/plaid/token';
import { closeDatabase, resetDatabase } from './helpers/db';

async function makeAccounts(): Promise<{ checking: string; savings: string }> {
  const [institution] = await db
    .insert(institutions)
    .values({ plaidInstitutionId: 'ins_test', name: 'Test Bank' })
    .returning();
  const [item] = await db
    .insert(plaidItems)
    .values({
      institutionId: institution.id,
      providerItemId: 'item_test',
      accessToken: sealAccessToken('access-test-token'),
    })
    .returning();

  const rows = await db
    .insert(accounts)
    .values([
      {
        plaidItemId: item.id,
        providerAccountId: 'acc_checking',
        name: 'Checking',
        type: 'depository',
        currency: 'USD',
        currentBalance: 100000n,
      },
      {
        plaidItemId: item.id,
        providerAccountId: 'acc_savings',
        name: 'Savings',
        type: 'depository',
        currency: 'USD',
        currentBalance: 500000n,
      },
    ])
    .returning();

  return { checking: rows[0].id, savings: rows[1].id };
}

let n = 0;
async function addTransaction(o: {
  accountId: string;
  amount: bigint;
  date?: string;
  description?: string;
  merchantName?: string | null;
  primary?: string | null;
  detailed?: string | null;
}) {
  const [row] = await db
    .insert(transactions)
    .values({
      accountId: o.accountId,
      providerTransactionId: `txn_${++n}`,
      merchantName: o.merchantName ?? null,
      originalDescription: o.description ?? 'VISA DDA PUR AP 494300 NTH ST CAFE',
      amount: o.amount,
      currency: 'USD',
      date: o.date ?? '2026-03-14',
      providerCategoryPrimary: o.primary ?? 'OTHER',
      providerCategoryDetailed: o.detailed ?? 'OTHER_OTHER',
    })
    .returning();
  return row.id;
}

async function slugOf(transactionId: string): Promise<string | null> {
  const [row] = await db
    .select({ slug: categories.slug })
    .from(transactions)
    .leftJoin(categories, eq(categories.id, transactions.categoryId))
    .where(eq(transactions.id, transactionId));
  return row?.slug ?? null;
}

beforeEach(resetDatabase);
afterAll(closeDatabase);

describe('seeding', () => {
  it('creates the system taxonomy and is safe to re-run', async () => {
    await seedCategories();
    const first = await db.select().from(categories);
    await seedCategories();
    const second = await db.select().from(categories);

    expect(first.length).toBeGreaterThan(0);
    expect(second).toHaveLength(first.length);
    expect(second.map((c) => c.slug)).toContain('uncategorized');
  });
});

describe('classification is idempotent', () => {
  it('produces identical rows when run twice', async () => {
    const { checking } = await makeAccounts();
    await addTransaction({ accountId: checking, amount: -1209n, primary: 'FOOD_AND_DRINK' });
    await addTransaction({ accountId: checking, amount: -4195n, primary: 'GENERAL_MERCHANDISE' });
    await addTransaction({ accountId: checking, amount: 70000n });

    const first = await applyClassification();
    const after1 = await db.select().from(transactions).orderBy(transactions.providerTransactionId);

    const second = await applyClassification();
    const after2 = await db.select().from(transactions).orderBy(transactions.providerTransactionId);

    expect(second).toEqual(first);
    expect(after2.map((r) => [r.categoryId, r.categorySource, r.transferPairId])).toEqual(
      after1.map((r) => [r.categoryId, r.categorySource, r.transferPairId]),
    );
  });

  it('reports what it did', async () => {
    const { checking } = await makeAccounts();
    await addTransaction({ accountId: checking, amount: -1209n, primary: 'FOOD_AND_DRINK' });
    await addTransaction({ accountId: checking, amount: 70000n });

    const summary = await applyClassification();
    expect(summary.categorized).toBe(2);
    expect(summary.uncategorized).toBe(1);
  });
});

describe('a manual category is never overwritten', () => {
  it('survives re-classification', async () => {
    const { checking } = await makeAccounts();
    const id = await addTransaction({ accountId: checking, amount: -1209n });
    await applyClassification();
    expect(await slugOf(id)).toBe('uncategorized');

    await setManualCategory(id, 'dining');
    await applyClassification();

    expect(await slugOf(id)).toBe('dining');
  });

  it('survives even when a rule says otherwise', async () => {
    // A resync quietly undoing the owner's correction is how an app stops
    // being trusted.
    const { checking } = await makeAccounts();
    await seedCategories();
    const [shopping] = await db
      .select()
      .from(categories)
      .where(eq(categories.slug, 'shopping'));

    const id = await addTransaction({ accountId: checking, amount: -1209n });
    await db.insert(categorizationRules).values({
      matcherType: 'description_contains',
      matcherValue: 'cafe',
      categoryId: shopping.id,
      priority: 10,
    });

    await setManualCategory(id, 'dining');
    await applyClassification();

    expect(await slugOf(id)).toBe('dining');
  });

  it('survives a Plaid resync overwriting the row', async () => {
    const { checking } = await makeAccounts();
    const id = await addTransaction({ accountId: checking, amount: -1209n });
    await setManualCategory(id, 'groceries');

    // Exactly what sync does on a re-delivered transaction.
    await db
      .update(transactions)
      .set({
        merchantName: 'Updated Merchant',
        amount: -1300n,
        providerCategoryPrimary: 'GENERAL_MERCHANDISE',
        updatedAt: new Date(),
      })
      .where(eq(transactions.id, id));

    await applyClassification();
    expect(await slugOf(id)).toBe('groceries');
  });
});

describe('rules apply to history, not just new rows', () => {
  it('reclassifies existing transactions when a rule is added', async () => {
    const { checking } = await makeAccounts();
    for (let i = 0; i < 5; i++) {
      await addTransaction({
        accountId: checking,
        amount: -1140n,
        description: 'VISA DDA PUR AP 494300 ACMECAFE * ANYTOWN',
      });
    }
    await applyClassification();
    expect((await applyClassification()).uncategorized).toBe(5);

    await seedCategories();
    const [dining] = await db.select().from(categories).where(eq(categories.slug, 'dining'));
    await db.insert(categorizationRules).values({
      matcherType: 'description_contains',
      matcherValue: 'cafe',
      categoryId: dining.id,
      priority: 100,
    });

    const summary = await applyClassification();
    expect(summary.byRule).toBe(5);
    expect(summary.uncategorized).toBe(0);
  });
});

describe('transfer matching against the database', () => {
  it('pairs two legs and marks both as transfers', async () => {
    const { checking, savings } = await makeAccounts();
    const out = await addTransaction({ accountId: checking, amount: -100000n, date: '2026-03-14' });
    const inn = await addTransaction({ accountId: savings, amount: 100000n, date: '2026-03-14' });

    const summary = await applyClassification();
    expect(summary.transferPairs).toBe(1);
    expect(await slugOf(out)).toBe('transfer');
    expect(await slugOf(inn)).toBe('transfer');

    const rows = await db.select().from(transactions);
    const byId = new Map(rows.map((r) => [r.id, r]));
    expect(byId.get(out)?.transferPairId).toBe(inn);
    expect(byId.get(inn)?.transferPairId).toBe(out);
  });

  it('clears a stale pair when one leg disappears', async () => {
    const { checking, savings } = await makeAccounts();
    const out = await addTransaction({ accountId: checking, amount: -100000n });
    const inn = await addTransaction({ accountId: savings, amount: 100000n });
    await applyClassification();

    await db.delete(transactions).where(eq(transactions.id, inn));
    const summary = await applyClassification();

    expect(summary.transferPairs).toBe(0);
    const [row] = await db.select().from(transactions).where(eq(transactions.id, out));
    expect(row.transferPairId).toBeNull();
    expect(await slugOf(out)).not.toBe('transfer');
  });

  it('does not reclassify a manually categorized leg', async () => {
    const { checking, savings } = await makeAccounts();
    const out = await addTransaction({ accountId: checking, amount: -100000n });
    await addTransaction({ accountId: savings, amount: 100000n });

    await setManualCategory(out, 'shopping');
    await applyClassification();

    expect(await slugOf(out)).toBe('shopping');
  });

  it('leaves a single unpaired leg out of the transfer category', async () => {
    // The real case here: money arriving from an account Slope cannot see.
    // It is not proven to be a transfer, so it is not called one.
    const { checking } = await makeAccounts();
    const id = await addTransaction({ accountId: checking, amount: 6186n });

    const summary = await applyClassification();
    expect(summary.transferPairs).toBe(0);
    expect(await slugOf(id)).toBe('uncategorized');
  });
});

describe('exclusions', () => {
  it('are the owner’s alone and survive re-classification', async () => {
    const { checking } = await makeAccounts();
    const id = await addTransaction({ accountId: checking, amount: -5000n });
    await applyClassification();

    await setExcluded(id, true);
    await applyClassification();

    const [row] = await db.select().from(transactions).where(eq(transactions.id, id));
    expect(row.excludedFromSpending).toBe(true);
    // Still present in history — excluded means "not in the total", not "gone".
    expect(await db.select().from(transactions)).toHaveLength(1);
  });

  it('can be turned back off', async () => {
    const { checking } = await makeAccounts();
    const id = await addTransaction({ accountId: checking, amount: -5000n });
    await setExcluded(id, true);
    await setExcluded(id, false);

    const [row] = await db.select().from(transactions).where(eq(transactions.id, id));
    expect(row.excludedFromSpending).toBe(false);
  });
});

describe('reimbursement splitting against the database', () => {
  it('splits an expense and reports only the owner’s share as spending', async () => {
    const { checking } = await makeAccounts();
    const id = await addTransaction({
      accountId: checking,
      amount: -12000n,
      description: 'DINNER FOR FOUR',
      primary: 'FOOD_AND_DRINK',
    });
    await applyClassification();
    expect(await slugOf(id)).toBe('dining');

    await setReimbursementSplit(id, 4000n);

    const parts = await getSplits(id);
    expect(parts).toHaveLength(2);
    expect(parts.reduce((sum, p) => sum + p.amount, 0n)).toBe(-12000n);
    expect(parts.map((p) => p.categorySlug).sort()).toEqual(['dining', 'reimbursement']);
  });

  it('survives re-classification, so a resync cannot undo it', async () => {
    const { checking } = await makeAccounts();
    const id = await addTransaction({ accountId: checking, amount: -12000n });
    await applyClassification();
    await setReimbursementSplit(id, 4000n);

    await applyClassification();

    const parts = await getSplits(id);
    expect(parts).toHaveLength(2);
    expect(parts.reduce((sum, p) => sum + p.amount, 0n)).toBe(-12000n);
  });

  it('replaces an earlier split rather than adding to it', async () => {
    // Two overlapping splits would not reconcile, and totals() would then
    // refuse to count the transaction at all.
    const { checking } = await makeAccounts();
    const id = await addTransaction({ accountId: checking, amount: -12000n });
    await applyClassification();

    await setReimbursementSplit(id, 4000n);
    await setReimbursementSplit(id, 6000n);

    const parts = await getSplits(id);
    expect(parts).toHaveLength(2);
    expect(parts.reduce((sum, p) => sum + p.amount, 0n)).toBe(-12000n);
    expect(parts.find((p) => p.categorySlug === 'reimbursement')?.amount).toBe(-6000n);
  });

  it('can be undone', async () => {
    const { checking } = await makeAccounts();
    const id = await addTransaction({ accountId: checking, amount: -12000n });
    await applyClassification();
    await setReimbursementSplit(id, 4000n);

    await clearSplits(id);
    expect(await getSplits(id)).toHaveLength(0);
  });

  it('does not leave the owner’s share in a bucket that counts as nothing', async () => {
    // Splitting an uncategorized transaction would otherwise put the owner's
    // own share into Uncategorized, where it counts as neither.
    const { checking } = await makeAccounts();
    const id = await addTransaction({ accountId: checking, amount: -12000n });
    await applyClassification();
    expect(await slugOf(id)).toBe('uncategorized');

    await setReimbursementSplit(id, 4000n);

    const parts = await getSplits(id);
    expect(parts.map((p) => p.categorySlug).sort()).toEqual(['other_spending', 'reimbursement']);
    expect(parts.find((p) => p.categorySlug === 'other_spending')?.categoryKind).toBe('spending');
  });
});

describe('transfer matching sees freshly synced transactions', () => {
  it('pairs legs that have not been classified yet', async () => {
    // `category_source <> 'manual'` is NULL for an unclassified row, so a
    // naive predicate excludes exactly the transactions a first sync creates —
    // hiding real transfers as income and spending.
    const { checking, savings } = await makeAccounts();
    const out = await addTransaction({ accountId: checking, amount: -100000n, date: '2026-03-14' });
    const inn = await addTransaction({ accountId: savings, amount: 100000n, date: '2026-03-14' });

    const rows = await db.select().from(transactions);
    expect(rows.every((r) => r.categorySource === null)).toBe(true);

    const summary = await applyClassification();
    expect(summary.transferPairs).toBe(1);
    expect(await slugOf(out)).toBe('transfer');
    expect(await slugOf(inn)).toBe('transfer');
  });
});

describe('Zelle to yourself', () => {
  it('is a transfer when it names you, and spending when it names someone else', async () => {
    const { checking } = await makeAccounts();
    await db.insert(users).values({ handle: 'owner', displayName: 'Alex', transferNames: ['Alex Morgan'] });
    const toSelf = await addTransaction({
      accountId: checking,
      amount: -150000n,
      description: 'Zelle payment to Alex Morgan JPM99b3kx2',
      primary: 'TRANSFER_OUT',
      detailed: 'TRANSFER_OUT_ACCOUNT_TRANSFER',
    });
    const toFriend = await addTransaction({
      accountId: checking,
      amount: -6000n,
      description: 'Zelle payment to Jamie Chen JPM99c',
      primary: 'TRANSFER_OUT',
      detailed: 'TRANSFER_OUT_ACCOUNT_TRANSFER',
    });

    await applyClassification();
    expect(await slugOf(toSelf)).toBe('transfer');
    expect(await slugOf(toFriend)).toBe('other_spending');

    // Re-running must not drop it: transfer state is cleared and re-derived.
    await applyClassification();
    expect(await slugOf(toSelf)).toBe('transfer');
  });

  it('is left alone until the owner has given a name', async () => {
    const { checking } = await makeAccounts();
    const id = await addTransaction({
      accountId: checking,
      amount: -150000n,
      description: 'Zelle payment to Alex Morgan JPM99b3kx2',
      primary: 'TRANSFER_OUT',
      detailed: 'TRANSFER_OUT_ACCOUNT_TRANSFER',
    });
    await applyClassification();
    expect(await slugOf(id)).toBe('uncategorized');
  });
});

describe('categorizing from history', () => {
  it('files an imported statement line the way the bank filed the same merchant', async () => {
    const { checking } = await makeAccounts();
    for (const date of ['2026-02-01', '2026-02-08']) {
      await addTransaction({
        accountId: checking,
        amount: -4210n,
        date,
        merchantName: 'Trader Joe’s',
        description: 'TRADER JOE S #0101 NEW YORK NY',
        primary: 'FOOD_AND_DRINK',
        detailed: 'FOOD_AND_DRINK_GROCERIES',
      });
    }
    // A statement import: no merchant, no bank category.
    const imported = await addTransaction({
      accountId: checking,
      amount: -3875n,
      date: '2025-11-03',
      description: 'TRADER JOE S #552 BROOKLYN NY',
      primary: null,
      detailed: null,
    });

    await applyClassification();
    expect(await slugOf(imported)).toBe('groceries');

    // Stable across runs: it is re-derived, never learned from itself.
    await applyClassification();
    expect(await slugOf(imported)).toBe('groceries');
  });

  it('follows the owner when they refile the merchant', async () => {
    const { checking } = await makeAccounts();
    const known = await addTransaction({
      accountId: checking,
      amount: -1500n,
      merchantName: 'Corner Deli',
      description: 'CORNER DELI 44',
      primary: 'OTHER',
      detailed: 'OTHER_OTHER',
    });
    const other = await addTransaction({
      accountId: checking,
      amount: -1800n,
      merchantName: 'Corner Deli',
      description: 'CORNER DELI 44',
      primary: 'OTHER',
      detailed: 'OTHER_OTHER',
    });
    await applyClassification();
    expect(await slugOf(other)).toBe('uncategorized');

    await setManualCategory(known, 'dining');
    await applyClassification();
    expect(await slugOf(other)).toBe('dining');
  });
});

describe('a split keeps its category without teaching it', () => {
  it('pins a history-filed category as split, not as the owner’s choice', async () => {
    const { checking } = await makeAccounts();
    for (const date of ['2026-02-01', '2026-02-08']) {
      await addTransaction({ accountId: checking, amount: -9000n, date, merchantName: 'Carbone', description: 'CARBONE NEW YORK', primary: 'FOOD_AND_DRINK', detailed: 'FOOD_AND_DRINK_RESTAURANT' });
    }
    const imported = await addTransaction({ accountId: checking, amount: -18640n, date: '2025-11-03', description: 'CARBONE NEW YORK', primary: null, detailed: null });
    await applyClassification();
    expect(await slugOf(imported)).toBe('dining');

    await setReimbursementSplit(imported, 6000n);
    const [row] = await db.select({ source: transactions.categorySource }).from(transactions).where(eq(transactions.id, imported));
    expect(row.source).toBe('split');

    await applyClassification();
    expect(await slugOf(imported)).toBe('dining');

    // Removing the split removes the pin; the category is derived again.
    await clearSplits(imported);
    const [after] = await db.select({ source: transactions.categorySource }).from(transactions).where(eq(transactions.id, imported));
    expect(after.source).toBeNull();
    await applyClassification();
    const [rederived] = await db.select({ source: transactions.categorySource }).from(transactions).where(eq(transactions.id, imported));
    expect(rederived.source).toBe('history');
  });
});

describe('multi-signal candidates and triage queue', () => {
  it('persists classificationCandidates on ambiguous rows and clears them when resolved', async () => {
    const { checking } = await makeAccounts();
    const inflowId = await addTransaction({
      accountId: checking,
      amount: 4500n,
      merchantName: 'Venmo',
      description: 'VENMO PAYMENT',
      primary: 'TRANSFER_IN',
      detailed: 'TRANSFER_IN_TRANSFER_IN_FROM_APPS',
    });

    await applyClassification();
    expect(await slugOf(inflowId)).toBe('uncategorized');

    const [row] = await db
      .select()
      .from(transactions)
      .where(eq(transactions.id, inflowId));
    expect(row.classificationCandidates).not.toBeNull();
    expect(row.classificationCandidates?.primary.categorySlug).toBe('reimbursement');
    expect(row.classificationCandidates?.secondary.categorySlug).toBe('income');

    const queue = await getTriageQueue();
    expect(queue).toHaveLength(1);
    expect(queue[0].id).toBe(inflowId);
    expect(queue[0].amountMinor).toBe('4500');
    expect(queue[0].pair.primary.categorySlug).toBe('reimbursement');

    await setManualCategory(inflowId, 'reimbursement');
    const [afterManual] = await db
      .select()
      .from(transactions)
      .where(eq(transactions.id, inflowId));
    expect(afterManual.classificationCandidates).toBeNull();
    expect(await getTriageQueue()).toHaveLength(0);
  });
});
