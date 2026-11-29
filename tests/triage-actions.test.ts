import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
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
import { seedCategories } from '@/lib/categories/apply';
import { sealAccessToken } from '@/lib/plaid/token';
import { closeDatabase, resetDatabase } from './helpers/db';

const { requireUnlockedMock, revalidatePathMock } = vi.hoisted(() => ({
  requireUnlockedMock: vi.fn(async () => undefined),
  revalidatePathMock: vi.fn(),
}));

vi.mock('@/lib/auth/guard', () => ({
  requireUnlocked: requireUnlockedMock,
}));

vi.mock('next/cache', () => ({
  revalidatePath: revalidatePathMock,
}));

import { skipTriageTransaction, triageTransaction } from '@/app/(app)/transactions/actions';

async function seedAccount(): Promise<string> {
  const [institution] = await db
    .insert(institutions)
    .values({ plaidInstitutionId: 'ins_triage', name: 'Triage Bank' })
    .returning();
  const [item] = await db
    .insert(plaidItems)
    .values({
      institutionId: institution.id,
      providerItemId: 'item_triage',
      accessToken: sealAccessToken('access-triage-token'),
    })
    .returning();
  const [account] = await db
    .insert(accounts)
    .values({
      plaidItemId: item.id,
      providerAccountId: 'acc_triage',
      name: 'Checking',
      type: 'depository',
      currency: 'USD',
      currentBalance: 100000n,
    })
    .returning();
  return account.id;
}

describe('triage server actions', () => {
  beforeEach(async () => {
    await resetDatabase();
    await seedCategories();
    requireUnlockedMock.mockClear();
    revalidatePathMock.mockClear();
  });

  afterAll(async () => {
    await closeDatabase();
  });

  it('triageTransaction sets manual category and calls requireUnlocked', async () => {
    const accountId = await seedAccount();
    const [uncat] = await db
      .select()
      .from(categories)
      .where(eq(categories.slug, 'uncategorized'))
      .limit(1);

    const [txn] = await db
      .insert(transactions)
      .values({
        accountId,
        providerTransactionId: 'txn_1',
        amount: -1450n,
        currency: 'USD',
        date: '2026-03-01',
        originalDescription: 'SQ *BLUE BOTTLE COFFEE',
        merchantName: 'Blue Bottle',
        categoryId: uncat.id,
      })
      .returning();

    const result = await triageTransaction({
      transactionId: txn.id,
      categorySlug: 'dining',
    });

    expect(requireUnlockedMock).toHaveBeenCalledTimes(1);
    expect(result.autoResolvedCount).toBe(0);

    const [updated] = await db
      .select({ categorySource: transactions.categorySource, slug: categories.slug })
      .from(transactions)
      .innerJoin(categories, eq(categories.id, transactions.categoryId))
      .where(eq(transactions.id, txn.id));

    expect(updated.slug).toBe('dining');
    expect(updated.categorySource).toBe('manual');
    expect(revalidatePathMock).toHaveBeenCalledWith('/transactions');
  });

  it('triageTransaction with createRule creates a rule and cascades to matching transactions', async () => {
    const accountId = await seedAccount();
    const [uncat] = await db
      .select()
      .from(categories)
      .where(eq(categories.slug, 'uncategorized'))
      .limit(1);

    const [txn1, txn2] = await db
      .insert(transactions)
      .values([
        {
          accountId,
          providerTransactionId: 'txn_a',
          amount: -2200n,
          currency: 'USD',
          date: '2026-03-02',
          originalDescription: 'CORNER BODEGA NYC',
          merchantName: null,
          categoryId: uncat.id,
        },
        {
          accountId,
          providerTransactionId: 'txn_b',
          amount: -1800n,
          currency: 'USD',
          date: '2026-03-01',
          originalDescription: 'CORNER BODEGA NYC',
          merchantName: null,
          categoryId: uncat.id,
        },
      ])
      .returning();

    const result = await triageTransaction({
      transactionId: txn1.id,
      categorySlug: 'groceries',
      createRule: true,
      ruleValue: 'CORNER BODEGA',
    });

    expect(result.autoResolvedCount).toBe(1);

    const rules = await db.select().from(categorizationRules);
    expect(rules).toHaveLength(1);
    expect(rules[0].matcherValue).toBe('CORNER BODEGA');

    const [second] = await db
      .select({ slug: categories.slug })
      .from(transactions)
      .innerJoin(categories, eq(categories.id, transactions.categoryId))
      .where(eq(transactions.id, txn2.id));
    expect(second.slug).toBe('groceries');
  });

  it('triageTransaction with uncategorized reverts a transaction (Undo)', async () => {
    const accountId = await seedAccount();
    const [dining] = await db
      .select()
      .from(categories)
      .where(eq(categories.slug, 'dining'))
      .limit(1);

    const [txn] = await db
      .insert(transactions)
      .values({
        accountId,
        providerTransactionId: 'txn_undo',
        amount: -1200n,
        currency: 'USD',
        date: '2026-03-03',
        originalDescription: 'TACO STAND',
        categoryId: dining.id,
        categorySource: 'manual',
      })
      .returning();

    await triageTransaction({
      transactionId: txn.id,
      categorySlug: 'uncategorized',
    });

    const [reverted] = await db
      .select({ slug: categories.slug, source: transactions.categorySource })
      .from(transactions)
      .innerJoin(categories, eq(categories.id, transactions.categoryId))
      .where(eq(transactions.id, txn.id));

    expect(reverted.slug).toBe('uncategorized');
    expect(reverted.source).toBeNull();
  });

  it('skipTriageTransaction stamps triageSkippedAt and calls requireUnlocked', async () => {
    const accountId = await seedAccount();
    const [txn] = await db
      .insert(transactions)
      .values({
        accountId,
        providerTransactionId: 'txn_skip',
        amount: -5000n,
        currency: 'USD',
        date: '2026-03-04',
        originalDescription: 'VENMO PAYMENT',
      })
      .returning();

    await skipTriageTransaction(txn.id);

    expect(requireUnlockedMock).toHaveBeenCalledTimes(1);
    const [updated] = await db
      .select({ triageSkippedAt: transactions.triageSkippedAt })
      .from(transactions)
      .where(eq(transactions.id, txn.id));
    expect(updated.triageSkippedAt).toBeInstanceOf(Date);
    expect(revalidatePathMock).toHaveBeenCalledWith('/transactions');
  });
});
