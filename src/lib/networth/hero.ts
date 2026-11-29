import 'server-only';
import { min } from 'drizzle-orm';
import { db } from '@/db';
import { accountSnapshots, accounts, transactions } from '@/db/schema';
import type { HeroProps } from '@/components/NetWorthHero';
import { roleOf } from './compute';
import { canDeriveHistory } from './history';
import { getNetWorth, getNetWorthSeries } from './service';
import {
  periodChange,
  rangeStart,
  selectableRanges,
  RANGE_KEYS,
  type RangeKey,
} from './series';

/**
 * Everything the hero needs, in one place, so Home and the Net Worth detail
 * page cannot drift apart on how the number is derived.
 *
 * bigint does not survive the server/client boundary, so amounts cross it as
 * decimal strings and are parsed back on the other side. They are never
 * converted to a Number on the way.
 */
export function parseRange(value: string | undefined): RangeKey {
  return RANGE_KEYS.includes(value as RangeKey) ? (value as RangeKey) : 'YTD';
}

export async function buildHero(
  range: RangeKey,
  basePath: string,
  linkToDetail: boolean,
): Promise<{ hero: HeroProps } | { unavailable: { reason: string; accounts: string[] } }> {
  const netWorth = await getNetWorth();
  if (netWorth.status === 'unavailable') {
    return { unavailable: { reason: netWorth.reason, accounts: netWorth.accounts } };
  }

  const series = await getNetWorthSeries(range);
  const change = periodChange(series.points);

  /*
   * Does the line actually reach back as far as the label claims?
   *
   * Two points are enough to compute a change and not enough to earn the name
   * "YTD". With only the last two days observed, the year-to-date figure was
   * a one-day move wearing a year's label — the reader has no way to tell, and
   * the number is not wrong so much as answering a different question than the
   * one asked. Where the history falls short, the covered dates are shown
   * instead of the range name.
   */
  const requestedStart = rangeStart(range, series.today);
  const firstPoint = series.points[0]?.date ?? null;
  const coversRange =
    firstPoint !== null && (requestedStart === null || firstPoint <= requestedStart);

  const fullValidFrom = range === 'ALL' ? series.validFrom : await getFullValidFrom();

  const selectable = selectableRanges(
    fullValidFrom,
    series.today,
    series.points[series.points.length - 1]?.date ?? null,
  );

  /*
   * When there is only one range, say when there will be more. A selector
   * that quietly disappears looks like a fault; the reason it is missing is
   * the same reason the line is short, and worth one sentence.
   */
  const rangesFrom =
    selectable.length <= 1 && fullValidFrom
      ? new Date(Date.parse(`${fullValidFrom}T00:00:00Z`) + 31 * 86_400_000)
          .toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })
      : null;
  // Honour the request only if it means something; otherwise show everything.
  const effectiveRange = selectable.includes(range) ? range : 'ALL';

  const spanDays =
    firstPoint && series.points.length > 0
      ? Math.round(
          (Date.parse(`${series.points[series.points.length - 1].date}T00:00:00Z`) -
            Date.parse(`${firstPoint}T00:00:00Z`)) /
            86_400_000,
        )
      : 0;

  return {
    hero: {
      netWorthMinor: netWorth.netWorth.minor.toString(),
      today: series.today,
      currency: netWorth.netWorth.currency,
      points: series.points.map((p) => ({ date: p.date, value: p.value.toString() })),
      range: effectiveRange,
      selectableRanges: selectable,
      rangesFrom,
      spanDays,
      changeAbsolute: change ? change.absolute.toString() : null,
      changeFraction: change?.fraction ?? null,
      trackingSince: fullValidFrom,
      coversRange,
      coveredFrom: firstPoint,
      coveredTo: series.points[series.points.length - 1]?.date ?? null,
      limitingAccounts: coversRange ? [] : series.limitingAccounts,
      basePath,
      linkToDetail,
    },
  };
}

/**
 * Earliest date where every account with history has a known balance,
 * computed across the full ledger rather than the currently filtered window.
 */
async function getFullValidFrom(): Promise<string | null> {
  const [accountRows, txMins, snapMins] = await Promise.all([
    db
      .select({
        id: accounts.id,
        type: accounts.type,
        currentBalance: accounts.currentBalance,
        currency: accounts.currency,
      })
      .from(accounts),
    db
      .select({ accountId: transactions.accountId, earliest: min(transactions.date) })
      .from(transactions)
      .groupBy(transactions.accountId),
    db
      .select({ accountId: accountSnapshots.accountId, earliest: min(accountSnapshots.date) })
      .from(accountSnapshots)
      .groupBy(accountSnapshots.accountId),
  ]);

  const txMinByAccount = new Map(txMins.map((r) => [r.accountId, r.earliest]));
  const snapMinByAccount = new Map(snapMins.map((r) => [r.accountId, r.earliest]));

  let validFrom: string | null = null;
  for (const account of accountRows) {
    if (!roleOf(account.type) || account.currentBalance === null || !account.currency) continue;
    const snapMin = snapMinByAccount.get(account.id) ?? null;
    const txMin = canDeriveHistory(account.type) ? (txMinByAccount.get(account.id) ?? null) : null;
    const earliest =
      snapMin && txMin ? (snapMin < txMin ? snapMin : txMin) : (snapMin ?? txMin);
    if (!earliest) continue;
    if (validFrom === null || earliest > validFrom) validFrom = earliest;
  }
  return validFrom;
}
