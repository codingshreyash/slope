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
} from '@/db/schema';
import { applyClassification } from '@/lib/categories/apply';
import { seedCategories } from '@/lib/categories/seed';
import { sealAccessToken } from '@/lib/plaid/token';
import { closeDatabase, resetDatabase } from './helpers/db';

afterAll(closeDatabase);
beforeEach(resetDatabase);

const LEDGER = 2_000;

async function ledger(size: number): Promise<void> {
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
  const [account] = await db
    .insert(accounts)
    .values({
      plaidItemId: item.id,
      providerAccountId: 'acct_scale',
      name: 'Checking',
      type: 'depository',
      currency: 'USD',
      currentBalance: 100_000n,
    })
    .returning();

  await db.insert(transactions).values(
    Array.from({ length: size }, (_, i) => ({
      accountId: account.id,
      providerTransactionId: `txn_scale_${i}`,
      originalDescription: 'VISA DDA PUR AP 494300 NTH ST CAFE',
      amount: -1140n,
      currency: 'USD',
      date: '2026-03-04',
    })),
  );
}

/**
 * Classification wrote one UPDATE per changed row. In the steady state that is
 * nearly free — only rows that actually move are written — but the run after a
 * rule is added moves the whole ledger, and it runs inside every sync,
 * including the one that fires when the app is opened.
 *
 * The timing bound is deliberately loose. It is not a benchmark; it is the
 * difference between a few statements and two thousand round trips, which is
 * an order of magnitude either side of this number.
 */
describe('classifying a large ledger', () => {
  it('files every row and stays fast when a rule moves all of them', async () => {
    await ledger(LEDGER);
    await seedCategories();
    const [dining] = await db.select().from(categories).where(eq(categories.slug, 'dining'));
    await db.insert(categorizationRules).values({
      matcherType: 'description_contains',
      matcherValue: 'cafe',
      categoryId: dining.id,
      priority: 100,
    });

    const started = Date.now();
    const summary = await applyClassification();
    const elapsed = Date.now() - started;

    expect(summary.byRule).toBe(LEDGER);
    expect(summary.uncategorized).toBe(0);

    const filed = await db
      .select({ id: transactions.id })
      .from(transactions)
      .where(eq(transactions.categoryId, dining.id));
    expect(filed).toHaveLength(LEDGER);

    expect(elapsed).toBeLessThan(10_000);
  });

  it('still refuses to overwrite a row the owner pinned', async () => {
    // The guard moved into the batched WHERE; it has to hold for every id in
    // the batch, not just the one that was read.
    await ledger(10);
    await seedCategories();
    const [dining] = await db.select().from(categories).where(eq(categories.slug, 'dining'));
    const [groceries] = await db.select().from(categories).where(eq(categories.slug, 'groceries'));
    const [first] = await db.select().from(transactions).limit(1);

    await db
      .update(transactions)
      .set({ categoryId: groceries.id, categorySource: 'manual' })
      .where(eq(transactions.id, first.id));

    await db.insert(categorizationRules).values({
      matcherType: 'description_contains',
      matcherValue: 'cafe',
      categoryId: dining.id,
      priority: 100,
    });
    await applyClassification();

    const [after] = await db.select().from(transactions).where(eq(transactions.id, first.id));
    expect(after.categoryId).toBe(groceries.id);
    expect(after.categorySource).toBe('manual');
  });
});
