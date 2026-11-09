/**
 * Deciding what is worth interrupting someone for.
 *
 * Slope is quiet by design (spec §13). Every rule here exists to produce
 * NOTHING in the ordinary case: no daily digest, no streaks, no nudge to open
 * the app. A notification that fires when nothing happened teaches its reader
 * to ignore the one that matters.
 *
 * Pure and deterministic. The caller supplies current state; this decides.
 */

import { format, type Money } from '@/lib/money';
import type { FinancialDate } from '@/lib/dates';

export type NotificationType =
  | 'new_subscription'
  | 'price_change'
  | 'large_transaction'
  | 'cash_flow_trajectory'
  | 'weekly_summary';

export const NOTIFICATION_TYPES: readonly NotificationType[] = [
  'new_subscription',
  'price_change',
  'large_transaction',
  'cash_flow_trajectory',
  'weekly_summary',
];

export const TYPE_LABELS: Record<NotificationType, string> = {
  new_subscription: 'New subscription',
  price_change: 'Subscription price change',
  large_transaction: 'Unusually large transaction',
  cash_flow_trajectory: 'Cash-flow trajectory',
  weekly_summary: 'Weekly summary',
};

export interface Notification {
  type: NotificationType;
  title: string;
  body: string;
  /** Stable per event, so the same thing is never announced twice. */
  dedupeKey: string;
}

// --- Thresholds, in one place so they can be argued with -------------------

/** A price change below this is rounding, not news. */
const PRICE_CHANGE_MIN = 50n; // 50 cents

/** Projected spending must exceed typical by this much to be worth saying. */
const TRAJECTORY_RATIO = 1.25;

/** A large transaction must clear both bars, not either. */
const LARGE_PERCENTILE = 0.95;
const LARGE_MULTIPLE_OF_MEDIAN = 3;

/** Below this many comparable transactions, "unusual" means nothing. */
const LARGE_MIN_SAMPLE = 30;

export interface SubscriptionSnapshot {
  id: string;
  merchant: string;
  expectedAmount: bigint;
  currency: string;
  cadence: string;
  previousAmount: bigint | null;
}

/**
 * A subscription Slope had not detected before.
 *
 * Keyed on the subscription, so re-running detection does not re-announce it.
 */
export function newSubscriptions(
  current: readonly SubscriptionSnapshot[],
  knownIds: ReadonlySet<string>,
): Notification[] {
  return current
    .filter((sub) => !knownIds.has(sub.id))
    .map((sub) => ({
      type: 'new_subscription' as const,
      title: `${sub.merchant} looks like a new subscription`,
      body: `${format({ minor: sub.expectedAmount, currency: sub.currency })} ${sub.cadence}.`,
      dedupeKey: `new_subscription:${sub.id}`,
    }));
}

/**
 * A subscription whose settled price moved.
 *
 * The dedupe key includes both prices, so a later change from the new price is
 * announced but the same change never is.
 */
export function priceChanges(current: readonly SubscriptionSnapshot[]): Notification[] {
  return current
    .filter((sub) => sub.previousAmount !== null)
    .filter((sub) => {
      const delta = sub.expectedAmount - (sub.previousAmount as bigint);
      return (delta < 0n ? -delta : delta) >= PRICE_CHANGE_MIN;
    })
    .map((sub) => {
      const from = sub.previousAmount as bigint;
      const rose = sub.expectedAmount > from;
      return {
        type: 'price_change' as const,
        title: `${sub.merchant} ${rose ? 'increased' : 'decreased'}`,
        body: `From ${format({ minor: from, currency: sub.currency })} to ${format({
          minor: sub.expectedAmount,
          currency: sub.currency,
        })}.`,
        dedupeKey: `price_change:${sub.id}:${from}:${sub.expectedAmount}`,
      };
    });
}

export interface TransactionSnapshot {
  id: string;
  date: FinancialDate;
  /** Magnitude of a spending transaction, in minor units. */
  magnitude: bigint;
  merchant: string;
  currency: string;
}

function percentile(sorted: readonly bigint[], p: number): bigint {
  if (sorted.length === 0) return 0n;
  const index = Math.min(sorted.length - 1, Math.floor(sorted.length * p));
  return sorted[index];
}

/**
 * A transaction that is genuinely out of character.
 *
 * Two bars, both of which must be cleared: above the 95th percentile of recent
 * spending AND at least three times the median. The percentile alone flags one
 * in twenty transactions — a weekly false alarm, which is how a notification
 * channel dies.
 *
 * With too few comparable transactions the question is unanswerable, so
 * nothing is sent rather than something guessed.
 */
export function largeTransactions(
  candidates: readonly TransactionSnapshot[],
  history: readonly bigint[],
): Notification[] {
  if (history.length < LARGE_MIN_SAMPLE) return [];

  const sorted = [...history].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const cutoff = percentile(sorted, LARGE_PERCENTILE);
  const median = percentile(sorted, 0.5);
  if (median <= 0n) return [];

  return candidates
    .filter(
      (txn) =>
        txn.magnitude > cutoff && txn.magnitude >= median * BigInt(LARGE_MULTIPLE_OF_MEDIAN),
    )
    .map((txn) => ({
      type: 'large_transaction' as const,
      title: `${format({ minor: txn.magnitude, currency: txn.currency })} at ${txn.merchant}`,
      body:
        `That is unusually large — your typical transaction is ` +
        `${format({ minor: median, currency: txn.currency })}.`,
      dedupeKey: `large_transaction:${txn.id}`,
    }));
}

/**
 * Spending on course to land well above a typical month.
 *
 * Requires BOTH a projection and a baseline. Cash flow declines to produce
 * either without enough history, and a trajectory warning built on a guess
 * would be worse than silence.
 *
 * Keyed by month, so it is said once per month rather than daily.
 */
export function cashFlowTrajectory(opts: {
  month: string;
  projected: Money | null;
  typical: Money | null;
}): Notification[] {
  const { month, projected, typical } = opts;
  if (!projected || !typical || typical.minor <= 0n) return [];

  const ratio = Number(projected.minor) / Number(typical.minor);
  if (ratio < TRAJECTORY_RATIO) return [];

  return [
    {
      type: 'cash_flow_trajectory',
      title: `On course to spend ${format(projected)} this month`,
      body: `${Math.round((ratio - 1) * 100)}% above your typical ${format(typical)}.`,
      dedupeKey: `cash_flow_trajectory:${month}`,
    },
  ];
}

export interface WeeklyFacts {
  weekKey: string;
  netWorthChange: Money | null;
  spent: Money | null;
  portfolioChangeFraction: number | null;
}

/**
 * The weekly summary.
 *
 * Sent only when there is something to report. A week in which Slope learned
 * nothing produces nothing — this is a summary, not an attendance record.
 */
export function weeklySummary(facts: WeeklyFacts): Notification[] {
  const parts: string[] = [];

  if (facts.netWorthChange) {
    parts.push(`Net worth ${format(facts.netWorthChange, { signed: true })}`);
  }
  if (facts.portfolioChangeFraction !== null) {
    const pct = facts.portfolioChangeFraction * 100;
    parts.push(`Portfolio ${pct >= 0 ? '+' : ''}${pct.toFixed(1)}%`);
  }
  if (facts.spent) parts.push(`Spent ${format(facts.spent)}`);

  if (parts.length === 0) return [];

  return [
    {
      type: 'weekly_summary',
      title: 'This week',
      body: parts.join(' · '),
      dedupeKey: `weekly_summary:${facts.weekKey}`,
    },
  ];
}

/** ISO week key, e.g. 2026-W36 — the natural dedupe period for a weekly note. */
export function isoWeekKey(date: FinancialDate): string {
  const d = new Date(`${date}T00:00:00Z`);
  const day = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - day);
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  const week = Math.ceil(((d.getTime() - yearStart.getTime()) / 86_400_000 + 1) / 7);
  return `${d.getUTCFullYear()}-W${String(week).padStart(2, '0')}`;
}
