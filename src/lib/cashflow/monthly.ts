/**
 * Monthly cash flow: aggregation, the historical baseline, and the month-end
 * projection.
 *
 * Every function here can decline. "Typical spending" from two months is not
 * typical of anything, and a month-end projection made on the first of the
 * month is a guess wearing a number's clothes. Both return an explicit
 * unavailable result naming what is missing, rather than a figure the owner
 * would reasonably believe.
 *
 * Deterministic throughout — no model, no LLM (spec §8).
 */

import { add, scale, zero, type Money } from '@/lib/money';
import { monthBounds, type FinancialDate } from '@/lib/dates';
import { totals, type CountableTransaction, type Totals } from './totals';

export type MonthKey = string; // 'YYYY-MM'

export function monthKeyOf(date: FinancialDate): MonthKey {
  return date.slice(0, 7);
}

export function daysInMonth(month: MonthKey): number {
  return Number(monthBounds(`${month}-01`).end.slice(8));
}

export interface DatedTransaction extends CountableTransaction {
  date: FinancialDate;
}

export interface MonthTotals extends Totals {
  month: MonthKey;
}

/** Group a ledger by calendar month and total each one. */
export function monthlyTotals(
  transactions: readonly DatedTransaction[],
  currency: string,
): MonthTotals[] {
  const byMonth = new Map<MonthKey, DatedTransaction[]>();
  for (const txn of transactions) {
    const key = monthKeyOf(txn.date);
    {
      const bucket = byMonth.get(key);
      if (bucket) bucket.push(txn);
      else byMonth.set(key, [txn]);
    }
  }

  return [...byMonth.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([month, rows]) => ({ month, ...totals(rows, currency) }));
}

/**
 * Months Slope holds start-to-finish.
 *
 * A month is complete only if data begins on or before its first day and the
 * month has already ended. The month history *starts* in is almost always
 * partial — this deployment's June begins on the 8th — and averaging a partial
 * month into a baseline understates it, permanently and invisibly.
 */
export function completeMonths(
  months: readonly MonthKey[],
  earliestData: FinancialDate,
  today: FinancialDate,
): MonthKey[] {
  const currentMonth = monthKeyOf(today);
  return months
    .filter((month) => month < currentMonth)
    .filter((month) => earliestData <= `${month}-01`)
    .sort();
}

export type Baseline =
  | { status: 'ok'; typical: Money; monthsUsed: number }
  | { status: 'unavailable'; monthsAvailable: number; monthsRequired: number };

/**
 * Typical monthly spending: the median of the last N complete months.
 *
 * Median rather than mean, because one holiday or one insurance renewal drags
 * a mean somewhere no ordinary month lives (spec §8).
 *
 * Below the required number of months it declines. Six is the spec's figure,
 * and the temptation to "just use what we have" is exactly the failure this
 * avoids: a two-month median presented as typical is a claim about a year
 * nobody measured.
 */
export function typicalSpending(
  monthly: readonly MonthTotals[],
  complete: readonly MonthKey[],
  currency: string,
  monthsRequired = 6,
): Baseline {
  const completeSet = new Set(complete);
  const values = monthly
    .filter((m) => completeSet.has(m.month))
    .sort((a, b) => a.month.localeCompare(b.month))
    .slice(-monthsRequired)
    .map((m) => m.spending);

  if (values.length < monthsRequired) {
    return { status: 'unavailable', monthsAvailable: values.length, monthsRequired };
  }

  return { status: 'ok', typical: median(values, currency), monthsUsed: values.length };
}

/** Exact median. An even count averages the middle two without floats. */
export function median(values: readonly Money[], currency: string): Money {
  if (values.length === 0) return zero(currency);
  const sorted = [...values].sort((a, b) => (a.minor < b.minor ? -1 : a.minor > b.minor ? 1 : 0));
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[mid];
  return scale(add(sorted[mid - 1], sorted[mid]), 1n, 2n);
}

export type Projection =
  | {
      status: 'ok';
      projected: Money;
      basis: 'profile';
      /**
       * The share of a whole month's spending that has typically landed by
       * this day of the month — the divisor the projection actually used.
       *
       * Surfaced so a screen can state the method rather than describe some
       * other one: "at your usual daily pace" would be a plain lie about a
       * figure that is deliberately not a straight-line extrapolation.
       */
      shareByNow: number;
      /** How many complete months that median was taken across. */
      monthsUsed: number;
      dayOfMonth: number;
    }
  | { status: 'unavailable'; reason: string };

/** Minimum complete months before a within-month shape means anything. */
export const PROJECTION_MIN_MONTHS = 3;
/** Minimum elapsed days before month-to-date says anything about the month. */
export const PROJECTION_MIN_DAY = 5;

/**
 * Project month-end spending from month-to-date.
 *
 * Not a straight-line extrapolation. Spending is not spread evenly — rent,
 * subscriptions and paydays cluster — so month-to-date is scaled by the share
 * of a typical month that has usually been spent by this day, taken as the
 * median across complete months.
 *
 * It declines in two situations, both of which produce confident nonsense:
 * too few complete months to know the shape, and too few elapsed days for
 * month-to-date to carry a signal. On the 1st of the month, one lunch would
 * imply a $600 dining habit.
 */
export function projectMonthEnd(opts: {
  monthToDateSpending: Money;
  today: FinancialDate;
  monthly: readonly MonthTotals[];
  complete: readonly MonthKey[];
  /** Spending per day for each complete month, used to build the shape. */
  dailyByMonth: ReadonlyMap<MonthKey, ReadonlyMap<number, bigint>>;
  currency: string;
}): Projection {
  const { monthToDateSpending, today, complete, dailyByMonth, currency } = opts;
  const dayOfMonth = Number(today.slice(8));

  if (complete.length < PROJECTION_MIN_MONTHS) {
    return {
      status: 'unavailable',
      reason:
        `A projection needs at least ${PROJECTION_MIN_MONTHS} complete months to know how ` +
        `spending is usually shaped within a month. Slope has ${complete.length}.`,
    };
  }

  if (dayOfMonth < PROJECTION_MIN_DAY) {
    return {
      status: 'unavailable',
      reason:
        `Too little of the month has passed. Projecting from day ${dayOfMonth} would turn a ` +
        `single purchase into a month-long habit.`,
    };
  }

  // What share of each complete month had been spent by this day of the month?
  const fractions: number[] = [];
  for (const month of complete) {
    const daily = dailyByMonth.get(month);
    if (!daily) continue;

    let toDate = 0n;
    let full = 0n;
    for (const [day, amount] of daily) {
      full += amount;
      if (day <= dayOfMonth) toDate += amount;
    }
    if (full > 0n) fractions.push(Number(toDate) / Number(full));
  }

  if (fractions.length < PROJECTION_MIN_MONTHS) {
    return {
      status: 'unavailable',
      reason: 'Not enough complete months with spending to establish a within-month shape.',
    };
  }

  const sorted = [...fractions].sort((a, b) => a - b);
  const fraction = sorted[Math.floor(sorted.length / 2)];

  if (fraction <= 0) {
    return { status: 'unavailable', reason: 'No spending has typically occurred by this day.' };
  }

  // projected = month-to-date ÷ the share usually spent by now.
  const scaled = scale(
    monthToDateSpending,
    BigInt(Math.round(1_000_000)),
    BigInt(Math.round(fraction * 1_000_000)),
  );

  return {
    status: 'ok',
    projected: { minor: scaled.minor, currency },
    basis: 'profile',
    shareByNow: fraction,
    monthsUsed: fractions.length,
    dayOfMonth,
  };
}
