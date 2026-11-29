import 'server-only';
import { gte, lte } from 'drizzle-orm';
import { db } from '@/db';
import { accountSnapshots, accounts, transactions } from '@/db/schema';
import { addDays, type FinancialDate } from '@/lib/dates';
import { env } from '@/lib/env';
import { todayInTimeZone } from '@/lib/dates';

export interface TransitGap {
  /** Day D on which the lagging account stayed flat before jumping on D+1. */
  date: FinancialDate;
  outflowAccountId: string;
  outflowAccountName: string;
  outflowDate: FinancialDate;
  /** Negative minor units (<= -50000n). */
  outflowAmount: bigint;
  laggingAccountId: string;
  laggingAccountName: string;
  currency: string;
  /** Balance of the lagging account on D before adjustment. */
  currentBalanceOnD: bigint;
  /** Suggested balance on D (currentBalanceOnD + abs(outflowAmount)). */
  suggestedBalance: bigint;
}

const MIN_OUTFLOW_MINOR = -50000n;
const LOOKBACK_DAYS = 90;

/**
 * Detect 1-day ACH transit dips in net worth history.
 *
 * When a depository account records an outflow (<= -50000n) on day D-1 or D,
 * and an investment/brokerage/other account in the same currency stays flat
 * from D-1 to D and then jumps by ~the same amount on D+1, the transfer was
 * in flight on day D and artificially depressed net worth for that day.
 */
export async function detectTransitGaps(): Promise<TransitGap[]> {
  const today = todayInTimeZone(env().SLOPE_TZ);
  const cutoff = addDays(today, -LOOKBACK_DAYS);

  const [allAccounts, recentSnapshots, largeOutflows] = await Promise.all([
    db
      .select({
        id: accounts.id,
        name: accounts.name,
        type: accounts.type,
        currency: accounts.currency,
      })
      .from(accounts),
    db
      .select({
        accountId: accountSnapshots.accountId,
        date: accountSnapshots.date,
        balance: accountSnapshots.balance,
        currency: accountSnapshots.currency,
      })
      .from(accountSnapshots)
      .where(gte(accountSnapshots.date, cutoff)),
    db
      .select({
        accountId: transactions.accountId,
        date: transactions.date,
        amount: transactions.amount,
        currency: transactions.currency,
      })
      .from(transactions)
      .where(lte(transactions.amount, MIN_OUTFLOW_MINOR)),
  ]);

  const accountById = new Map(allAccounts.map((a) => [a.id, a]));
  const laggingAccounts = allAccounts.filter(
    (a) => a.type === 'investment' || a.type === 'brokerage' || a.type === 'other',
  );
  if (laggingAccounts.length === 0) return [];

  const snapshotsByAccount = new Map<string, Map<FinancialDate, { balance: bigint; currency: string }>>();
  for (const snap of recentSnapshots) {
    let byDate = snapshotsByAccount.get(snap.accountId);
    if (!byDate) {
      byDate = new Map();
      snapshotsByAccount.set(snap.accountId, byDate);
    }
    byDate.set(snap.date, { balance: snap.balance, currency: snap.currency });
  }

  const gaps: TransitGap[] = [];
  const seen = new Set<string>();

  for (const tx of largeOutflows) {
    if (tx.date < cutoff) continue;
    const outflowAccount = accountById.get(tx.accountId);
    if (!outflowAccount || outflowAccount.type !== 'depository') continue;

    const expected = -tx.amount;
    // Allow 5% tolerance on D+1 jump to absorb normal 1-day market movement.
    const maxDiff = expected / 20n;

    // Outflow on D-1 or D corresponds to dip day D = tx.date + 1 or D = tx.date.
    const candidateDays: FinancialDate[] = [tx.date, addDays(tx.date, 1)];

    for (const dayD of candidateDays) {
      const dayDMinus1 = addDays(dayD, -1);
      const dayDPlus1 = addDays(dayD, 1);

      for (const lagging of laggingAccounts) {
        if (lagging.currency !== tx.currency) continue;

        const key = `${lagging.id}:${dayD}`;
        if (seen.has(key)) continue;

        const snaps = snapshotsByAccount.get(lagging.id);
        if (!snaps) continue;

        const snapBefore = snaps.get(dayDMinus1);
        const snapD = snaps.get(dayD);
        const snapAfter = snaps.get(dayDPlus1);
        if (!snapBefore || !snapD || !snapAfter) continue;

        // Account stayed flat on D (unchanged from D-1).
        if (snapD.balance !== snapBefore.balance) continue;

        // Account jumped by ~the outflow amount on D+1.
        const jump = snapAfter.balance - snapD.balance;
        if (jump <= 0n) continue;
        const diff = jump > expected ? jump - expected : expected - jump;
        if (diff > maxDiff) continue;

        seen.add(key);
        gaps.push({
          date: dayD,
          outflowAccountId: outflowAccount.id,
          outflowAccountName: outflowAccount.name,
          outflowDate: tx.date,
          outflowAmount: tx.amount,
          laggingAccountId: lagging.id,
          laggingAccountName: lagging.name,
          currency: tx.currency,
          currentBalanceOnD: snapD.balance,
          suggestedBalance: snapD.balance + expected,
        });
      }
    }
  }

  return gaps.sort((a, b) => b.date.localeCompare(a.date));
}
