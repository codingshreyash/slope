/**
 * Subscription detection.
 *
 * Slope distinguishes a subscription from anything that merely repeats
 * (spec §11). The bias is explicit: a missed subscription is a small
 * annoyance, a false one is a lie about a recurring commitment the owner does
 * not have. So every rule here is chosen to reject rather than accept when
 * uncertain.
 *
 * The discriminator that does the real work is CADENCE REGULARITY, not price
 * repetition. Consider one real ledger: coffee at exactly $2.25, eight times.
 * Amount-based detection calls that a subscription. It is not — the purchases
 * fall on whatever days someone wanted coffee, so the intervals are 1, 2, 1,
 * 5, 3 days and match no cadence at all. Netflix arrives every 30 or 31 days,
 * without exception.
 *
 * A category filter then removes the things that ARE regular and fixed but are
 * not subscriptions: rent, loan payments, utilities, transfers.
 */

import { daysBetween, type FinancialDate } from '@/lib/dates';

export type Cadence = 'weekly' | 'biweekly' | 'monthly' | 'quarterly' | 'annual';

/** Accepted interval range per cadence, in days. Deliberately narrow. */
const CADENCE_WINDOWS: Record<Cadence, { min: number; max: number; days: number }> = {
  weekly: { min: 5, max: 9, days: 7 },
  biweekly: { min: 12, max: 17, days: 14 },
  monthly: { min: 25, max: 36, days: 30 },
  quarterly: { min: 80, max: 100, days: 91 },
  annual: { min: 350, max: 380, days: 365 },
};

/** At least this many charges before a pattern is a pattern (spec §25). */
export const MIN_CHARGES = 3;

/**
 * How far an individual charge may sit from the median before the series is
 * considered variable spending rather than a fixed commitment.
 *
 * Loose enough to survive a price rise, tight enough to reject a café where
 * charges run from $1.00 to $18.00.
 */
const AMOUNT_TOLERANCE = 0.25;

export interface Charge {
  date: FinancialDate;
  /** Slope convention: negative for money out. */
  amount: bigint;
}

/**
 * Categories that can never be a subscription, however regular they look.
 *
 * Rent is monthly and fixed and would otherwise pass every numeric test — this
 * list is what stops a $2,166.66 rent payment being reported as a Netflix-like
 * recurring charge (spec §11).
 */
const INELIGIBLE_CATEGORIES = new Set([
  'bills_utilities',
  'loan_payments',
  'fees',
  'cash',
  // Food and travel repeat constantly without being commitments. A meal-kit
  // service would be missed here; that is the preferred direction of error.
  'dining',
  'groceries',
  'transportation',
  'travel',
  'health',
]);

export function isEligibleCategory(slug: string | null, kind: string | null): boolean {
  if (kind !== 'spending') return false; // transfers, reimbursements, income
  if (!slug) return false;
  return !INELIGIBLE_CATEGORIES.has(slug);
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

export interface Recurrence {
  cadence: Cadence;
  /** Typical charge, in minor units, as a positive magnitude. */
  expectedAmount: bigint;
  /** Median gap actually observed, in days. */
  intervalDays: number;
  charges: number;
  firstCharge: FinancialDate;
  lastCharge: FinancialDate;
}

export type DetectionResult =
  | { status: 'subscription'; recurrence: Recurrence }
  | { status: 'rejected'; reason: string };

/**
 * Decide whether a merchant's charges form a subscription.
 *
 * Every condition must hold. Any one failing rejects the series outright —
 * there is no scoring and no benefit of the doubt.
 */
export function detectRecurrence(charges: readonly Charge[]): DetectionResult {
  const outflows = charges.filter((c) => c.amount < 0n);

  if (outflows.length < MIN_CHARGES) {
    return {
      status: 'rejected',
      reason: `Only ${outflows.length} charge(s); at least ${MIN_CHARGES} are needed.`,
    };
  }

  const sorted = [...outflows].sort((a, b) => a.date.localeCompare(b.date));

  // Two charges on one day is a coincidence, not a cadence.
  const intervals: number[] = [];
  for (let i = 1; i < sorted.length; i++) {
    intervals.push(daysBetween(sorted[i - 1].date, sorted[i].date));
  }
  if (intervals.some((d) => d === 0)) {
    return { status: 'rejected', reason: 'Multiple charges on the same day.' };
  }

  const medianInterval = median(intervals);
  const cadence = (Object.keys(CADENCE_WINDOWS) as Cadence[]).find((key) => {
    const window = CADENCE_WINDOWS[key];
    return medianInterval >= window.min && medianInterval <= window.max;
  });

  if (!cadence) {
    return {
      status: 'rejected',
      reason: `Charges arrive about every ${Math.round(medianInterval)} days, which matches no billing cadence.`,
    };
  }

  // Every gap must fit the cadence, not just the middle one. This is what
  // separates a monthly bill from a merchant visited roughly monthly.
  const window = CADENCE_WINDOWS[cadence];
  const irregular = intervals.filter((d) => d < window.min || d > window.max);
  if (irregular.length > 0) {
    return {
      status: 'rejected',
      reason: `${irregular.length} of ${intervals.length} gaps fall outside a ${cadence} pattern.`,
    };
  }

  const amounts = sorted.map((c) => Number(-c.amount));
  const medianAmount = median(amounts);
  if (medianAmount <= 0) {
    return { status: 'rejected', reason: 'No positive charge amount.' };
  }

  const outliers = amounts.filter(
    (a) => Math.abs(a - medianAmount) / medianAmount > AMOUNT_TOLERANCE,
  );
  if (outliers.length > 0) {
    return {
      status: 'rejected',
      reason: 'Charge amounts vary too much to be a fixed subscription.',
    };
  }

  /*
   * The median describes the series; it does not say what the next charge
   * will be. After a settled price change the old level can still be the
   * majority, and the median would keep quoting a price nobody is paying.
   */
  const change = detectPriceChange(sorted);

  return {
    status: 'subscription',
    recurrence: {
      cadence,
      expectedAmount: change ? change.to : BigInt(Math.round(medianAmount)),
      intervalDays: Math.round(medianInterval),
      charges: sorted.length,
      firstCharge: sorted[0].date,
      lastCharge: sorted[sorted.length - 1].date,
    },
  };
}

/**
 * Subscriptions hidden inside a merchant that also sells one-off things.
 *
 * Apple, Amazon and Google bill subscriptions under the same name as their
 * stores, so the merchant's charges taken together are never regular and the
 * subscription is never seen. Charges at one exact price are tried as their
 * own series, and each must pass every test a whole merchant would. Exact
 * price plus a strict cadence is a strong signal; a same-price habit still
 * fails on cadence, so the bias toward missing rather than inventing holds.
 *
 * Only for a merchant that was rejected as a whole. A price change breaks the
 * exact-price series, which is the accepted cost of the same bias.
 */
export function detectWithinMerchant(
  charges: readonly Charge[],
): { recurrence: Recurrence; charges: Charge[] }[] {
  const byAmount = new Map<bigint, Charge[]>();
  for (const charge of charges) {
    if (charge.amount >= 0n) continue;
    const bucket = byAmount.get(charge.amount);
    if (bucket) bucket.push(charge);
    else byAmount.set(charge.amount, [charge]);
  }

  const found: { recurrence: Recurrence; charges: Charge[] }[] = [];
  for (const series of byAmount.values()) {
    if (series.length < MIN_CHARGES) continue;
    const result = detectRecurrence(series);
    if (result.status === 'subscription') found.push({ recurrence: result.recurrence, charges: series });
  }
  return found;
}

/** Estimated cost per month, for the overview total. */
export function monthlyCost(recurrence: Recurrence): bigint {
  const perYear: Record<Cadence, number> = {
    weekly: 52,
    biweekly: 26,
    monthly: 12,
    quarterly: 4,
    annual: 1,
  };
  return BigInt(Math.round((Number(recurrence.expectedAmount) * perYear[recurrence.cadence]) / 12));
}

export function annualCost(recurrence: Recurrence): bigint {
  return monthlyCost(recurrence) * 12n;
}

/**
 * When the next charge is due — the last one plus the observed interval, not a
 * nominal cadence, so a subscription that bills every 28 days is not predicted
 * as if it billed monthly.
 */
export function nextExpectedDate(recurrence: Recurrence): FinancialDate {
  const last = Date.parse(`${recurrence.lastCharge}T00:00:00Z`);
  return new Date(last + recurrence.intervalDays * 86_400_000).toISOString().slice(0, 10);
}

export interface PriceChange {
  from: bigint;
  to: bigint;
  date: FinancialDate;
}

/**
 * Detect a price change: a lasting step from one settled level to another.
 *
 * Requires the new level to hold for at least two charges, so a single odd
 * amount — a proration, a partial refund — is not announced as a price rise
 * (spec §11 treats a price change as a high-value insight, which only holds if
 * it is reliable).
 */
export function detectPriceChange(charges: readonly Charge[]): PriceChange | null {
  const sorted = [...charges]
    .filter((c) => c.amount < 0n)
    .sort((a, b) => a.date.localeCompare(b.date));
  if (sorted.length < 3) return null;

  const amounts = sorted.map((c) => -c.amount);
  const latest = amounts[amounts.length - 1];

  // The new level must have held for the last two charges.
  if (amounts[amounts.length - 2] !== latest) return null;

  // Find the most recent different level before it.
  for (let i = amounts.length - 3; i >= 0; i--) {
    if (amounts[i] !== latest) {
      return { from: amounts[i], to: latest, date: sorted[i + 1].date };
    }
  }
  return null;
}
