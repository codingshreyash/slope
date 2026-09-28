/**
 * Financial dates.
 *
 * A financial date is a calendar day, not an instant. Slope stores them as
 * 'YYYY-MM-DD' strings and never converts them to a Date, because converting
 * is exactly how a transaction at 11:58pm moves to the following day.
 *
 * `SLOPE_TZ` decides which day "today" is, and therefore what "this month"
 * means when Slope aggregates. It does NOT reinterpret a transaction's own
 * date, which the institution already resolved (docs/engineering-principles.md invariant #3).
 */

export type FinancialDate = string;

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

export function assertFinancialDate(value: string): FinancialDate {
  if (!ISO_DATE.test(value)) {
    throw new Error(`Not a financial date (expected YYYY-MM-DD): ${JSON.stringify(value)}`);
  }
  return value;
}

/**
 * The calendar day it currently is in the given zone.
 *
 * en-CA formats as YYYY-MM-DD, which sidesteps hand-rolled padding and any
 * local-time round trip.
 */
export function todayInTimeZone(timeZone: string, now: Date = new Date()): FinancialDate {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}

/** Calendar arithmetic on the date itself, with no timezone in the loop. */
export function addDays(date: FinancialDate, days: number): FinancialDate {
  assertFinancialDate(date);
  const ms = Date.parse(`${date}T00:00:00Z`) + days * 86_400_000;
  return new Date(ms).toISOString().slice(0, 10);
}

/** Whole days from `a` to `b`. Negative when `b` precedes `a`. */
export function daysBetween(a: FinancialDate, b: FinancialDate): number {
  assertFinancialDate(a);
  assertFinancialDate(b);
  return Math.round(
    (Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000,
  );
}

export function minDate(a: FinancialDate, b: FinancialDate): FinancialDate {
  return a <= b ? a : b;
}

export function maxDate(a: FinancialDate, b: FinancialDate): FinancialDate {
  return a >= b ? a : b;
}

/** First and last day of the month containing `date`. */
export function monthBounds(date: FinancialDate): { start: FinancialDate; end: FinancialDate } {
  assertFinancialDate(date);
  const [year, month] = date.split('-').map(Number);
  const start = `${date.slice(0, 7)}-01`;
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return { start, end: `${date.slice(0, 7)}-${String(lastDay).padStart(2, '0')}` };
}
