/**
 * Display formatting for dates, times and percentages.
 *
 * Money formatting lives in lib/money.ts, beside the arithmetic it must agree
 * with. Everything here is presentation only and safe in client components.
 *
 * Financial dates are 'YYYY-MM-DD' strings with no time zone, so they are
 * formatted in UTC: formatting one in the viewer's zone would move it a day.
 */

import type { FinancialDate } from './dates';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MONTHS_LONG = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

function parts(date: FinancialDate): { y: number; m: number; d: number } {
  return { y: Number(date.slice(0, 4)), m: Number(date.slice(5, 7)) - 1, d: Number(date.slice(8, 10)) };
}

/**
 * "Sep 28", or "Sep 28, 2025" outside the reference year. The year is noise
 * for this year's dates and essential for last year's.
 */
export function formatDay(date: FinancialDate, today?: FinancialDate): string {
  const { y, m, d } = parts(date);
  const sameYear = today ? Number(today.slice(0, 4)) === y : false;
  return sameYear ? `${MONTHS[m]} ${d}` : `${MONTHS[m]} ${d}, ${y}`;
}

/** "Today", "Yesterday", "Wednesday" within the week, otherwise formatDay. */
export function formatRelativeDay(date: FinancialDate, today: FinancialDate): string {
  const diff = Math.round(
    (Date.parse(`${today}T00:00:00Z`) - Date.parse(`${date}T00:00:00Z`)) / 86_400_000,
  );
  if (diff === 0) return 'Today';
  if (diff === 1) return 'Yesterday';
  if (diff > 1 && diff < 7) {
    return new Date(`${date}T00:00:00Z`).toLocaleDateString('en-US', {
      weekday: 'long',
      timeZone: 'UTC',
    });
  }
  return formatDay(date, today);
}

/** "Mar 2026". */
export function formatMonthYear(date: FinancialDate): string {
  const { y, m } = parts(date);
  return `${MONTHS[m]} ${y}`;
}

/** "September", from a date or a 'YYYY-MM' month key. */
export function formatMonthName(monthOrDate: string): string {
  return MONTHS_LONG[Number(monthOrDate.slice(5, 7)) - 1];
}

/**
 * How long ago an instant was, coarsely: "just now", "4m ago", "3h ago",
 * "2d ago". Sync freshness needs a glance, not a timestamp.
 */
export function formatAgo(instant: Date, now: Date = new Date()): string {
  const seconds = Math.max(0, Math.round((now.getTime() - instant.getTime()) / 1000));
  if (seconds < 60) return 'just now';
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  return `${days}d ago`;
}

/**
 * A fraction as a percentage with a real minus sign. One decimal is enough
 * for anything a person acts on; two suggests precision a return does not have.
 */
export function formatPercent(fraction: number, { signed = false } = {}): string {
  const pct = Math.abs(fraction * 100);
  const rounded = pct.toFixed(1);
  const isZero = Number(rounded) === 0;
  const sign = isZero ? '' : fraction < 0 ? '−' : signed ? '+' : '';
  return `${sign}${rounded}%`;
}

/**
 * What kind of account this is, in the words a person would use. Plaid's own
 * vocabulary ("depository", "brokerage") is for machines.
 */
export function accountKind(type: string, subtype: string | null): string {
  const sub = subtype?.toLowerCase() ?? '';
  const named: Record<string, string> = {
    checking: 'Checking',
    savings: 'Savings',
    'money market': 'Money market',
    cd: 'CD',
    'credit card': 'Credit card',
    paypal: 'PayPal',
    '401k': '401(k)',
    '403b': '403(b)',
    ira: 'IRA',
    roth: 'Roth IRA',
    'roth 401k': 'Roth 401(k)',
    hsa: 'HSA',
    '529': '529 plan',
    brokerage: 'Brokerage',
    mortgage: 'Mortgage',
    student: 'Student loan',
    auto: 'Auto loan',
  };
  if (named[sub]) return named[sub];
  const byType: Record<string, string> = {
    depository: 'Cash',
    credit: 'Credit',
    loan: 'Loan',
    investment: 'Investments',
    brokerage: 'Brokerage',
  };
  return byType[type] ?? 'Account';
}

/**
 * "Mon, Nov 9" — the dateline above Home's hero.
 *
 * The weekday earns its place on a screen opened most days: it is how someone
 * checks at a glance that they are looking at today and not at a tab left
 * open since Friday.
 */
export function formatWeekdayDay(date: FinancialDate, today?: FinancialDate): string {
  const weekday = new Date(`${date}T00:00:00Z`).toLocaleDateString('en-US', {
    weekday: 'short',
    timeZone: 'UTC',
  });
  return `${weekday}, ${formatDay(date, today)}`;
}

/** "Monday, November 9" — the same dateline where there is room for it. */
export function formatWeekdayDayLong(date: FinancialDate): string {
  const { m, d } = parts(date);
  const weekday = new Date(`${date}T00:00:00Z`).toLocaleDateString('en-US', {
    weekday: 'long',
    timeZone: 'UTC',
  });
  return `${weekday}, ${MONTHS_LONG[m]} ${d}`;
}

/**
 * A day heading in the ledger: "Today", "Yesterday", "Saturday, Nov 7".
 *
 * `formatRelativeDay` gives the bare weekday inside the week, which reads
 * fine in a sentence and badly as a heading — a column of "Saturday",
 * "Friday", "Thursday" with no dates leaves nothing to check a statement
 * against. The weekday still earns its place: it is how someone recognises
 * the weekend they are looking for.
 */
export function formatLedgerDay(date: FinancialDate, today: FinancialDate): string {
  const diff = Math.round(
    (Date.parse(`${today}T00:00:00Z`) - Date.parse(`${date}T00:00:00Z`)) / 86_400_000,
  );
  if (diff === 0) return 'Today';
  if (diff === 1) return 'Yesterday';
  if (diff > 1 && diff < 7) {
    const weekday = new Date(`${date}T00:00:00Z`).toLocaleDateString('en-US', {
      weekday: 'long',
      timeZone: 'UTC',
    });
    return `${weekday}, ${formatDay(date, today)}`;
  }
  return formatDay(date, today);
}

/** "November 2026", where there is room for the whole word. */
export function formatMonthYearLong(monthOrDate: string): string {
  return `${MONTHS_LONG[Number(monthOrDate.slice(5, 7)) - 1]} ${monthOrDate.slice(0, 4)}`;
}
