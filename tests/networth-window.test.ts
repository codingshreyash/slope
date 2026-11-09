import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { db } from '@/db';
import { accountSnapshots, accounts, institutions, plaidItems, transactions } from '@/db/schema';
import { getNetWorthSeries } from '@/lib/networth/service';
import { sealAccessToken } from '@/lib/plaid/token';
import { todayInTimeZone } from '@/lib/dates';
import { env } from '@/lib/env';
import { closeDatabase, resetDatabase } from './helpers/db';

afterAll(closeDatabase);
beforeEach(resetDatabase);

const today = () => todayInTimeZone(env().SLOPE_TZ);
const daysAgo = (n: number) => {
  const d = new Date(`${today()}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - n);
  return d.toISOString().slice(0, 10);
};

async function seed() {
  const [institution] = await db
    .insert(institutions)
    .values({ plaidInstitutionId: 'ins_w', name: 'Window Bank' })
    .returning();
  const [item] = await db
    .insert(plaidItems)
    .values({
      institutionId: institution.id,
      providerItemId: 'item_w',
      accessToken: sealAccessToken('access-test-token'),
    })
    .returning();
  const [acct] = await db
    .insert(accounts)
    .values({
      plaidItemId: item.id,
      providerAccountId: 'acct_w',
      name: 'Checking',
      type: 'depository',
      currency: 'USD',
      currentBalance: 100_000n,
    })
    .returning();

  // Spread across a year, so a one-month window loads a fraction of them.
  await db.insert(transactions).values(
    [2, 9, 17, 25, 40, 120, 300].map((ago, i) => ({
      accountId: acct.id,
      providerTransactionId: `txn_${i}`,
      originalDescription: 'CHARGE',
      amount: -1_000n * BigInt(i + 1),
      currency: 'USD',
      date: daysAgo(ago),
    })),
  );
  return acct.id;
}

/**
 * Only the window being drawn is loaded now. The bound has to be exact: the
 * reconstruction walks backwards from today subtracting each day's activity,
 * so a row wrongly dropped would silently shift every balance before it —
 * which is the kind of wrong number that never announces itself.
 *
 * The invariant is that narrowing the load changes nothing a reader can see.
 */
describe('net worth over a window', () => {
  it('gives the same balances inside the window as loading everything would', async () => {
    await seed();

    const all = await getNetWorthSeries('ALL');
    const month = await getNetWorthSeries('1M');

    expect(month.points.length).toBeGreaterThan(1);

    const fromAll = new Map(all.points.map((p) => [p.date, p.value]));
    for (const point of month.points) {
      // Every day the short window draws must match the long one exactly.
      expect(fromAll.get(point.date)).toBe(point.value);
    }
  });

  it('still reaches back a full year when asked for one', async () => {
    await seed();
    const year = await getNetWorthSeries('1Y');
    const all = await getNetWorthSeries('ALL');

    const fromAll = new Map(all.points.map((p) => [p.date, p.value]));
    for (const point of year.points) {
      expect(fromAll.get(point.date)).toBe(point.value);
    }
    // A year reaches further back than a month does.
    expect(year.points.length).toBeGreaterThan(31);
  });

  it('ends on today with the balance the institution reports', async () => {
    await seed();
    const month = await getNetWorthSeries('1M');
    const last = month.points[month.points.length - 1];
    expect(last?.date).toBe(today());
    expect(last?.value).toBe(100_000n);
  });

  it('prefers an observed snapshot over a derived balance', async () => {
    const id = await seed();
    await db.insert(accountSnapshots).values({
      accountId: id,
      date: daysAgo(10),
      balance: 777_000n,
      currency: 'USD',
      source: 'observed',
    });

    const month = await getNetWorthSeries('1M');
    const observed = month.points.find((p) => p.date === daysAgo(10));
    expect(observed?.value).toBe(777_000n);
  });
});
