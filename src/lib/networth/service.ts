/**
 * Net worth, backed by the database.
 *
 * Thin on purpose: it loads rows and hands them to the pure functions in
 * compute.ts and history.ts, which are where the decisions live and where the
 * tests point.
 */

import 'server-only';
import { gte, min } from 'drizzle-orm';
import { db } from '@/db';
import { accountSnapshots, accounts, transactions } from '@/db/schema';
import { env } from '@/lib/env';
import { todayInTimeZone } from '@/lib/dates';
import { computeNetWorth, roleOf, type NetWorth } from './compute';
import { canDeriveHistory, deriveBalanceHistory } from './history';
import {
  netWorthSeries,
  rangeStart,
  type AccountBalanceHistory,
  type RangeKey,
  type Series,
} from './series';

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

/**
 * Assemble every account's balance history, then reduce it to a net-worth
 * series over the requested range.
 *
 * Two sources, applied in order of trustworthiness:
 *
 *   derived  — for depository and credit accounts, walked back from today's
 *              balance through their transactions. Valid to the earliest
 *              transaction Slope holds, and no further.
 *   observed — recorded balances. Authoritative, so they overwrite a derived
 *              value for the same day.
 *
 * Investment accounts get observed points only. Their value moves without any
 * transaction, so back-computation would draw a flat line through real market
 * movement and call it history.
 */
export async function getNetWorthSeries(
  range: RangeKey,
  /**
   * Optional filter, so a single group can be charted on its own. Cash has
   * months of derivable history while investments have days, and a Cash line
   * is honest as long as it is labelled Cash — it is only net worth that has
   * to wait for every account.
   */
  include?: (account: { type: string }) => boolean,
): Promise<Series & { today: string }> {
  const today = todayInTimeZone(env().SLOPE_TZ);

  const accountRows = await db.select().from(accounts);
  const snapshots = await db.select().from(accountSnapshots);

  /*
   * Only the window being drawn.
   *
   * Every screen that shows a line used to transfer the whole ledger to build
   * it — fine at the few hundred rows this was written for, less so at a few
   * thousand and growing, and paid again on every render now that opening the
   * app refreshes by itself.
   *
   * The bound is exact rather than cautious: deriveBalanceHistory walks
   * backwards from today and subtracts each day's activity, so it reads only
   * dates between the window's start and today. Nothing earlier can change a
   * balance inside the window. ALL has no start, so it still loads everything,
   * which is the honest cost of asking for everything.
   *
   * The aggregation itself stays where it was, in the pure functions below —
   * this narrows which rows arrive, not who decides what they mean.
   */
  const windowStart = rangeStart(range, today);
  const txns = await db
    .select({ accountId: transactions.accountId, date: transactions.date, amount: transactions.amount })
    .from(transactions)
    .where(windowStart ? gte(transactions.date, windowStart) : undefined);

  /*
   * Push into the existing array rather than rebuilding it.
   *
   * Spreading into a fresh array per row is O(n²): at a few hundred
   * transactions nobody notices, and importing two years of history took this
   * to roughly two million array copies on every render of Home and the
   * net-worth page. The screen went from instant to visibly slow the moment
   * the data got real.
   */
  const txnsByAccount = new Map<string, { date: string; amount: bigint }[]>();
  for (const t of txns) {
    const bucket = txnsByAccount.get(t.accountId);
    if (bucket) bucket.push(t);
    else txnsByAccount.set(t.accountId, [t]);
  }

  const snapshotsByAccount = new Map<string, { date: string; balance: bigint }[]>();
  for (const s of snapshots) {
    const entry = { date: s.date, balance: s.balance };
    const bucket = snapshotsByAccount.get(s.accountId);
    if (bucket) bucket.push(entry);
    else snapshotsByAccount.set(s.accountId, [entry]);
  }

  const histories: AccountBalanceHistory[] = [];

  for (const account of accountRows) {
    const role = roleOf(account.type);
    if (!role || account.currentBalance === null || !account.currency) continue;
    if (include && !include(account)) continue;

    const balances = new Map<string, bigint>();
    const accountTxns = txnsByAccount.get(account.id) ?? [];

    if (canDeriveHistory(account.type) && accountTxns.length > 0) {
      const earliest = accountTxns.reduce((min, t) => (t.date < min ? t.date : min), today);
      for (const point of deriveBalanceHistory({
        currentBalance: account.currentBalance,
        asOf: today,
        from: earliest,
        transactions: accountTxns,
        balanceIs: role === 'liability' ? 'owed' : 'asset',
      })) {
        balances.set(point.date, point.balance);
      }
    }

    // Observed balances win: they were measured, not inferred.
    for (const snapshot of snapshotsByAccount.get(account.id) ?? []) {
      balances.set(snapshot.date, snapshot.balance);
    }

    if (balances.size === 0) continue;

    histories.push({
      accountId: account.id,
      name: account.name,
      role,
      currency: account.currency,
      balances,
    });
  }

  const earliestKnown = histories.reduce<string>((min, h) => {
    for (const date of h.balances.keys()) if (date < min) min = date;
    return min;
  }, today);

  const from = rangeStart(range, today) ?? earliestKnown;
  const series = netWorthSeries(histories, {
    from: from < earliestKnown ? earliestKnown : from,
    to: today,
  });

  return { ...series, today };
}

export { min };
