/**
 * Portfolio figures against real Postgres.
 *
 * The property that makes the page trustworthy: the opening value, the money
 * the owner added, and what the market did sum to the closing value exactly.
 * If they do not, one of the three is lying.
 */

import { eq } from 'drizzle-orm';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { db, sql } from '@/db';
import {
  accountSnapshots,
  accounts,
  institutions,
  investmentCashFlows,
  investmentHoldings,
  plaidItems,
  securities,
} from '@/db/schema';
import { addDays, todayInTimeZone } from '@/lib/dates';
import { getPortfolio } from '@/lib/portfolio/service';
import { resetDatabase } from './helpers/db';

beforeEach(resetDatabase);
afterAll(async () => {
  await sql.end();
});

const today = todayInTimeZone(process.env.SLOPE_TZ ?? 'America/New_York');

async function brokerage(): Promise<string> {
  const [inst] = await db.insert(institutions).values({ plaidInstitutionId: 'ins_t', name: 'Fidelity' }).returning();
  const [item] = await db
    .insert(plaidItems)
    .values({ institutionId: inst.id, providerItemId: 'item_t', accessToken: 'sealed' })
    .returning();
  const [account] = await db
    .insert(accounts)
    .values({
      plaidItemId: item.id,
      providerAccountId: 'acc_t',
      name: 'Individual',
      type: 'investment',
      subtype: 'brokerage',
      currentBalance: 1_120_000n,
      currency: 'USD',
    })
    .returning();
  const [security] = await db
    .insert(securities)
    .values({ providerSecurityId: 'sec_t', ticker: 'VTI', name: 'VTI', type: 'etf', currency: 'USD' })
    .returning();
  await db.insert(investmentHoldings).values({
    accountId: account.id,
    securityId: security.id,
    quantity: '10',
    institutionValue: 1_120_000n,
    currency: 'USD',
  });
  return account.id;
}

async function snapshot(accountId: string, date: string, balance: bigint) {
  await db.insert(accountSnapshots).values({ accountId, date, balance, currency: 'USD', source: 'observed' });
}

async function flow(accountId: string, date: string, amount: bigint, id: string) {
  await db.insert(investmentCashFlows).values({
    accountId,
    providerTransactionId: id,
    date,
    amount,
    currency: 'USD',
    flowType: amount > 0n ? 'contribution' : 'withdrawal',
  });
}

describe('portfolio return', () => {
  it('shows a balance-only Roth IRA without calculating market returns', async () => {
    const id = await brokerage();
    await db.update(accounts).set({ subtype: 'roth' }).where(eq(accounts.id, id));
    await db.delete(investmentHoldings).where(eq(investmentHoldings.accountId, id));
    await snapshot(id, addDays(today, -31), 1_000_000n);
    await snapshot(id, today, 1_120_000n);

    for (const scope of [{}, { accountId: id }]) {
      const view = await getPortfolio('ALL', scope);
      expect(view?.accounts.map((account) => account.id)).toEqual([id]);
      expect(view?.totalValue?.minor).toBe(1_120_000n);
      expect(view?.series).toHaveLength(2);
      expect(view?.allocation).toEqual([]);
      expect(view?.gain).toBeNull();
      expect(view?.timeWeighted.status).toBe('unavailable');
      expect(view?.personal.status).toBe('unavailable');
    }
  });

  it.each([
    { balance: null, currency: null, message: 'reports a balance' },
    { balance: 10_000n, currency: 'CAD', message: 'different currencies' },
  ])('lists accounts even when the combined balance is unavailable ($message)', async ({ balance, currency, message }) => {
    const id = await brokerage();
    const [existing] = await db.select().from(accounts).where(eq(accounts.id, id));
    const [second] = await db.insert(accounts).values({
      plaidItemId: existing.plaidItemId,
      providerAccountId: 'other_account',
      name: 'Retirement',
      type: 'investment',
      currentBalance: balance,
      currency,
    }).returning();
    await snapshot(id, today, 1_120_000n);
    if (balance !== null && currency) {
      await db.insert(accountSnapshots).values({
        accountId: second.id, date: today, balance, currency, source: 'observed',
      });
    }

    const view = await getPortfolio('ALL');
    expect(view?.accounts).toHaveLength(2);
    expect(view?.totalValue).toBeNull();
    expect(view?.balanceUnavailable).toContain(message);
    expect(view?.series).toEqual([]);
    expect(view?.gain).toBeNull();
    const scoped = await getPortfolio('ALL', { accountId: id });
    expect(scoped?.totalValue).toEqual({ minor: 1_120_000n, currency: 'USD' });
  });

  it('reconciles opening value, money added and gain to the closing value', async () => {
    const id = await brokerage();
    const opened = addDays(today, -60);
    // A contribution BEFORE the first valuation is already inside it.
    await flow(id, addDays(today, -70), 500_000n, 'f0');
    await snapshot(id, opened, 1_000_000n);
    await flow(id, addDays(today, -30), 100_000n, 'f1');
    await flow(id, addDays(today, -10), -20_000n, 'f2');
    await snapshot(id, today, 1_120_000n);

    const view = await getPortfolio('ALL');
    expect(view).not.toBeNull();
    if (!view) return;

    expect(view.opening?.value.minor).toBe(1_000_000n);
    expect(view.contributions.minor).toBe(100_000n);
    expect(view.withdrawals.minor).toBe(-20_000n);
    // 1,120,000 − 1,000,000 − 100,000 + 20,000
    expect(view.gain?.minor).toBe(40_000n);
    expect(
      view.opening!.value.minor + view.contributions.minor + view.withdrawals.minor + view.gain!.minor,
    ).toBe(view.closing!.value.minor);
  });

  it('answers a range the history cannot support as ALL, so a button is selected', async () => {
    const id = await brokerage();
    await snapshot(id, addDays(today, -20), 1_000_000n);
    await snapshot(id, today, 1_010_000n);

    const view = await getPortfolio('YTD');
    expect(view?.selectableRanges).toEqual(['ALL']);
    expect(view?.range).toBe('ALL');
  });

  it('scopes to one account with the same arithmetic', async () => {
    const id = await brokerage();
    await snapshot(id, addDays(today, -30), 1_000_000n);
    await flow(id, addDays(today, -15), 50_000n, 'f1');
    await snapshot(id, today, 1_120_000n);

    const whole = await getPortfolio('ALL');
    const one = await getPortfolio('ALL', { accountId: id });
    expect(one?.gain?.minor).toBe(70_000n);
    expect(one?.gain?.minor).toBe(whole?.gain?.minor);
    expect(await getPortfolio('ALL', { accountId: '00000000-0000-0000-0000-000000000000' })).toBeNull();
  });

  it('reports no gain from a single valuation', async () => {
    const id = await brokerage();
    await snapshot(id, today, 1_120_000n);
    const view = await getPortfolio('ALL');
    expect(view?.gain).toBeNull();
  });
});
