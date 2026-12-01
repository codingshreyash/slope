/**
 * Subscription detection against real Postgres, after classification — the
 * order the daily job runs them in.
 */

import { eq } from 'drizzle-orm';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { db } from '@/db';
import { accounts, categories, institutions, plaidItems, subscriptions, transactions } from '@/db/schema';
import { applyClassification } from '@/lib/categories/apply';
import { seedCategories } from '@/lib/categories/seed';
import { detectSubscriptions } from '@/lib/subscriptions/service';
import { addDays, todayInTimeZone } from '@/lib/dates';
import { sealAccessToken } from '@/lib/plaid/token';
import { closeDatabase, resetDatabase } from './helpers/db';

beforeEach(resetDatabase);
afterAll(closeDatabase);

const today = todayInTimeZone(process.env.SLOPE_TZ ?? 'America/New_York');

async function checking(): Promise<string> {
  const [inst] = await db.insert(institutions).values({ plaidInstitutionId: 'ins_s', name: 'Bank' }).returning();
  const [item] = await db
    .insert(plaidItems)
    .values({ institutionId: inst.id, providerItemId: 'item_s', accessToken: sealAccessToken('access-s') })
    .returning();
  const [account] = await db
    .insert(accounts)
    .values({ plaidItemId: item.id, providerAccountId: 'acc_s', name: 'Checking', type: 'depository', currency: 'USD', currentBalance: 100000n })
    .returning();
  return account.id;
}

let n = 0;
async function monthly(accountId: string, o: { merchant: string | null; description: string; amount: bigint; primary: string; detailed: string }) {
  for (let i = 4; i >= 0; i--) {
    await db.insert(transactions).values({
      accountId,
      providerTransactionId: `sub_${++n}`,
      merchantName: o.merchant,
      originalDescription: o.description,
      amount: o.amount,
      currency: 'USD',
      date: addDays(today, -30 * i - 2),
      providerCategoryPrimary: o.primary,
      providerCategoryDetailed: o.detailed,
    });
  }
}

describe('subscriptions', () => {
  it('checks Apple charges filed under bills without counting ordinary utility bills', async () => {
    const id = await checking();
    await seedCategories();
    const [bills] = await db.select().from(categories).where(eq(categories.slug, 'bills_utilities'));
    for (const merchant of ['Apple', 'Electric Company']) {
      await monthly(id, {
        merchant,
        description: merchant,
        amount: -999n,
        primary: 'GENERAL_MERCHANDISE',
        detailed: 'GENERAL_MERCHANDISE_ELECTRONICS',
      });
      await db.update(transactions).set({ categoryId: bills.id, categorySource: 'manual' })
        .where(eq(transactions.merchantName, merchant));
    }

    await detectSubscriptions();

    const found = await db.select({ merchant: subscriptions.merchant }).from(subscriptions);
    expect(found.map((s) => s.merchant)).toEqual(['Apple']);
  });

  it('are not a fixed monthly payment to a person', async () => {
    const id = await checking();
    await monthly(id, {
      merchant: 'Zelle',
      description: 'Zelle payment to Maria Lopez JPM99x',
      amount: -15000n,
      primary: 'TRANSFER_OUT',
      detailed: 'TRANSFER_OUT_ACCOUNT_TRANSFER',
    });
    await monthly(id, {
      merchant: 'Netflix',
      description: 'NETFLIX.COM',
      amount: -1799n,
      primary: 'ENTERTAINMENT',
      detailed: 'ENTERTAINMENT_TV_AND_MOVIES',
    });

    await applyClassification();
    await detectSubscriptions();

    const found = await db.select({ merchant: subscriptions.merchant }).from(subscriptions);
    expect(found.map((s) => s.merchant)).toEqual(['Netflix']);
  });
});
