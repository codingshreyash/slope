/**
 * Net worth, backed by the database.
 *
 * Thin on purpose: it loads rows and hands them to the pure functions in
 * compute.ts and history.ts, which are where the decisions live and where the
 * tests point.
 */

import 'server-only';
import { eq, min, sql } from 'drizzle-orm';
import { db } from '@/db';
import { accountSnapshots, accounts, transactions } from '@/db/schema';
import { env } from '@/lib/env';
import { todayInTimeZone, type FinancialDate } from '@/lib/dates';
import { computeNetWorth, type NetWorth } from './compute';
import { netWorthWindow, type NetWorthWindow } from './history';

/**
 * Record today's balance for every account that reports one.
 *
 * Idempotent by (account, date): syncing five times in a day overwrites the
 * same row rather than accumulating five versions of today.
 *
 * These observed snapshots are what make history possible for accounts whose
 * balance cannot be back-computed — an investment account has no other source
 * of past value, so the record has to start the day Slope first sees it.
 */
export async function recordObservedSnapshots(now: Date = new Date()): Promise<number> {
  const date = todayInTimeZone(env().SLOPE_TZ, now);
  const rows = await db.select().from(accounts);

  let written = 0;
  for (const account of rows) {
    if (account.currentBalance === null || !account.currency) continue;

    await db
      .insert(accountSnapshots)
      .values({
        accountId: account.id,
        date,
        balance: account.currentBalance,
        currency: account.currency,
        source: 'observed',
      })
      .onConflictDoUpdate({
        target: [accountSnapshots.accountId, accountSnapshots.date],
        set: { balance: account.currentBalance, currency: account.currency, source: 'observed' },
      });
    written += 1;
  }

  return written;
}

export async function getNetWorth(): Promise<NetWorth> {
  const rows = await db
    .select({
      id: accounts.id,
      name: accounts.name,
      type: accounts.type,
      currentBalance: accounts.currentBalance,
      currency: accounts.currency,
    })
    .from(accounts);

  return computeNetWorth(rows);
}

/** How far back net worth can honestly be charted, and what limits it. */
export async function getNetWorthWindow(): Promise<NetWorthWindow> {
  const rows = await db
    .select({
      accountId: accounts.id,
      name: accounts.name,
      type: accounts.type,
      earliestTransactionDate: sql<FinancialDate | null>`min(${transactions.date})`,
      earliestObservedDate: sql<FinancialDate | null>`min(${accountSnapshots.date})`,
    })
    .from(accounts)
    .leftJoin(transactions, eq(transactions.accountId, accounts.id))
    .leftJoin(accountSnapshots, eq(accountSnapshots.accountId, accounts.id))
    .groupBy(accounts.id, accounts.name, accounts.type);

  return netWorthWindow(rows);
}

export { min };
