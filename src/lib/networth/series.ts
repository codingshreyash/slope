/**
 * Net worth over time.
 *
 * The rule that governs everything here: a point exists only on a date where
 * EVERY account's balance is known. Net worth is a sum across all accounts, so
 * a date missing one of them has an unknown total — and drawing it anyway,
 * treating the missing account as zero or as unchanged, produces a line that
 * is wrong by exactly that account's balance (docs/engineering-principles.md invariant #4).
 *
 * The practical consequence is worth stating plainly: connecting an investment
 * account SHORTENS the net-worth chart, because its balance cannot be
 * back-computed and its history therefore starts the day Slope first saw it.
 * A shorter honest chart beats a longer invented one.
 */

import { CurrencyMismatchError } from '@/lib/money';
import { addDays, daysBetween, type FinancialDate } from '@/lib/dates';
import type { AccountRole } from './compute';

export interface AccountBalanceHistory {
  accountId: string;
  name: string;
  role: AccountRole;
  currency: string;
  /** Known balances, keyed by financial date. */
  balances: ReadonlyMap<FinancialDate, bigint>;
}

export interface SeriesPoint {
  date: FinancialDate;
  /** Net worth in minor units. Liabilities already subtracted. */
  value: bigint;
}

export interface Series {
  points: SeriesPoint[];
  currency: string | null;
  /** First date every account is known. Null when no such date exists. */
  validFrom: FinancialDate | null;
  /**
   * EVERY account whose history starts at that latest date.
   *
   * Naming just one is misleading when several tie: it reads as though that
   * single account is the obstacle, when in this deployment all three
   * investment accounts began on the same day and removing any one would
   * change nothing.
   */
  limitingAccounts: string[];
}

/**
 * Build the series between two dates, inclusive.
 *
 * Dates where any account is unknown are omitted rather than interpolated.
 * With daily snapshots there are no gaps; when Slope has been switched off for
 * a week, the chart shows a gap, which is the truth.
 */
export function netWorthSeries(
  accounts: readonly AccountBalanceHistory[],
  range: { from: FinancialDate; to: FinancialDate },
): Series {
  if (accounts.length === 0) {
    return { points: [], currency: null, validFrom: null, limitingAccounts: [] };
  }

  const currencies = new Set(accounts.map((a) => a.currency));
  if (currencies.size > 1) {
    throw new CurrencyMismatchError([...currencies].sort()[0], [...currencies].sort()[1]);
  }
  const currency = [...currencies][0];

  // The earliest date every account knows about, and everyone who sets it.
  const unknown = accounts.filter((a) => earliestDate(a.balances) === null);
  if (unknown.length > 0) {
    return {
      points: [],
      currency,
      validFrom: null,
      limitingAccounts: unknown.map((a) => a.name),
    };
  }

  let validFrom: FinancialDate | null = null;
  for (const account of accounts) {
    const earliest = earliestDate(account.balances) as FinancialDate;
    if (validFrom === null || earliest > validFrom) validFrom = earliest;
  }

  const limitingAccounts = accounts
    .filter((a) => earliestDate(a.balances) === validFrom)
    .map((a) => a.name)
    .sort();

  const start = (validFrom as string) > range.from ? (validFrom as string) : range.from;
  const points: SeriesPoint[] = [];

  for (let date = start; daysBetween(date, range.to) >= 0; date = addDays(date, 1)) {
    let total = 0n;
    let complete = true;

    for (const account of accounts) {
      const balance = account.balances.get(date);
      if (balance === undefined) {
        complete = false;
        break;
      }
      total += account.role === 'liability' ? -balance : balance;
    }

    if (complete) points.push({ date, value: total });
  }

  return { points, currency, validFrom, limitingAccounts };
}

function earliestDate(balances: ReadonlyMap<FinancialDate, bigint>): FinancialDate | null {
  let earliest: FinancialDate | null = null;
  for (const date of balances.keys()) {
    if (earliest === null || date < earliest) earliest = date;
  }
  return earliest;
}

export interface PeriodChange {
  absolute: bigint;
  /** Fractional change, display-only. Null when the start value is zero. */
  fraction: number | null;
}

/**
 * Change across the series.
 *
 * Null when there are fewer than two points: a single observation says nothing
 * about a change, and showing 0% on day one would be a claim about yesterday
 * that Slope cannot make.
 *
 * A percentage against a starting net worth of zero — or one that crosses
 * through zero — is meaningless rather than infinite, so the fraction is null
 * and only the absolute change is shown.
 */
export function periodChange(points: readonly SeriesPoint[]): PeriodChange | null {
  if (points.length < 2) return null;

  const first = points[0].value;
  const last = points[points.length - 1].value;
  const absolute = last - first;

  if (first === 0n) return { absolute, fraction: null };

  const fraction = Number(absolute) / Math.abs(Number(first));
  return { absolute, fraction: Number.isFinite(fraction) ? fraction : null };
}

export type RangeKey = '1M' | '3M' | '6M' | 'YTD' | '1Y' | 'ALL';

export const RANGE_KEYS: readonly RangeKey[] = ['1M', '3M', '6M', 'YTD', '1Y', 'ALL'];

/**
 * Ranges that render something different from ALL.
 *
 * A range whose start falls on or before the earliest observable day clips to
 * the whole history, so it draws exactly what ALL draws. With three days
 * recorded that was true of every one: six buttons, one picture, and nothing
 * telling the reader that pressing them could not work.
 *
 * They come back on their own as history accumulates, so this needs no
 * revisiting — 1M becomes real a month after the first snapshot.
 */
export function selectableRanges(
  validFrom: FinancialDate | null,
  today: FinancialDate,
  /**
   * The newest day Slope actually holds. Without it a range can start after
   * every observation and draw nothing at all — which is what happened when a
   * sync lapsed: the data stopped on 2 September, the app offered 1M on
   * 3 October, and pressing it produced an empty chart.
   */
  validTo: FinancialDate | null = null,
): RangeKey[] {
  return RANGE_KEYS.filter((key) => {
    if (key === 'ALL') return true;
    const start = rangeStart(key, today);
    if (start === null || validFrom === null) return false;
    // Must begin inside the history: after the first day so it is not ALL
    // under another name, and before the last so it contains something.
    if (start <= validFrom) return false;
    return validTo === null || start < validTo;
  });
}

/** Start date for a range, relative to today. ALL is unbounded. */
export function rangeStart(range: RangeKey, today: FinancialDate): FinancialDate | null {
  switch (range) {
    case '1M':
      return addDays(today, -30);
    case '3M':
      return addDays(today, -91);
    case '6M':
      return addDays(today, -182);
    case 'YTD':
      return `${today.slice(0, 4)}-01-01`;
    case '1Y':
      return addDays(today, -365);
    case 'ALL':
      return null;
  }
}
