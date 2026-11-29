/**
 * Money-weighted return (XIRR).
 *
 * The rate that makes the present value of every cash flow sum to zero. It is
 * the honest answer to "how did *my* money do", because it accounts for when
 * money arrived: $10,000 added the day before a rally did not earn a year's
 * return, and a simple balance comparison cannot tell the difference.
 *
 * Sign convention, standard for XIRR: money leaving the owner's pocket into
 * the account is NEGATIVE, money coming back out — including the closing value
 * — is POSITIVE. So a period is:
 *
 *   -(value at start), -(each contribution), +(each withdrawal), +(value at end)
 *
 * This is what spec §7 demands: a $50,000 account that reaches $70,000 after
 * $15,000 of contributions returned about 8.7%, not 40%.
 *
 * Pure, deterministic, no dependencies.
 */

import type { FinancialDate } from '@/lib/dates';

export interface DatedCashFlow {
  date: FinancialDate;
  /** Minor units. Negative into the account, positive out of it. */
  amount: bigint;
}

const DAYS_PER_YEAR = 365;
const MAX_ITERATIONS = 128;
const TOLERANCE = 1e-9;

/** Years between two dates, actual/365. */
function yearsBetween(from: FinancialDate, to: FinancialDate): number {
  return (
    (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) /
    (86_400_000 * DAYS_PER_YEAR)
  );
}

function npv(flows: readonly { years: number; amount: number }[], rate: number): number {
  let total = 0;
  for (const flow of flows) total += flow.amount / (1 + rate) ** flow.years;
  return total;
}

function npvDerivative(flows: readonly { years: number; amount: number }[], rate: number): number {
  let total = 0;
  for (const flow of flows) {
    total -= (flow.years * flow.amount) / (1 + rate) ** (flow.years + 1);
  }
  return total;
}

export type XirrResult =
  | { status: 'ok'; rate: number }
  | { status: 'unavailable'; reason: string };

/**
 * Solve for the money-weighted rate of return.
 *
 * Newton-Raphson first, because it converges in a handful of steps for
 * well-behaved cash flows. It can diverge — the NPV curve has a pole at
 * r = -1 and multiple roots are possible with alternating flows — so a
 * bisection fallback runs over a bracketed range whenever Newton fails to
 * land. Returning a wrong rate would be worse than returning none.
 */
export function xirr(cashFlows: readonly DatedCashFlow[]): XirrResult {
  if (cashFlows.length < 2) {
    return { status: 'unavailable', reason: 'At least two cash flows are needed.' };
  }

  const hasNegative = cashFlows.some((f) => f.amount < 0n);
  const hasPositive = cashFlows.some((f) => f.amount > 0n);
  if (!hasNegative || !hasPositive) {
    // Without both an investment and a return there is no rate to find.
    return {
      status: 'unavailable',
      reason: 'Cash flows must include both money in and money out.',
    };
  }

  const sorted = [...cashFlows].sort((a, b) => a.date.localeCompare(b.date));
  const origin = sorted[0].date;
  const flows = sorted.map((f) => ({
    years: yearsBetween(origin, f.date),
    amount: Number(f.amount),
  }));

  if (flows[flows.length - 1].years === 0) {
    return { status: 'unavailable', reason: 'All cash flows fall on the same day.' };
  }

  const newton = solveNewton(flows);
  if (newton !== null) return { status: 'ok', rate: newton };

  const bisected = solveBisection(flows);
  if (bisected !== null) return { status: 'ok', rate: bisected };

  return { status: 'unavailable', reason: 'No rate of return could be solved for.' };
}

function solveNewton(flows: readonly { years: number; amount: number }[]): number | null {
  let rate = 0.1;

  for (let i = 0; i < MAX_ITERATIONS; i++) {
    const value = npv(flows, rate);
    if (Math.abs(value) < TOLERANCE) return rate;

    const slope = npvDerivative(flows, rate);
    if (!Number.isFinite(slope) || slope === 0) return null;

    const next = rate - value / slope;
    // Below -100% the discount factor is undefined; hand off to bisection.
    if (!Number.isFinite(next) || next <= -0.999999) return null;
    if (Math.abs(next - rate) < TOLERANCE) return next;
    rate = next;
  }
  return null;
}

function solveBisection(flows: readonly { years: number; amount: number }[]): number | null {
  let low = -0.999999;
  let high = 10;

  let atLow = npv(flows, low);
  let atHigh = npv(flows, high);

  // Widen once for extraordinary returns before giving up.
  if (atLow * atHigh > 0) {
    high = 1000;
    atHigh = npv(flows, high);
    if (atLow * atHigh > 0) return null;
  }

  for (let i = 0; i < MAX_ITERATIONS; i++) {
    const mid = (low + high) / 2;
    const atMid = npv(flows, mid);
    if (Math.abs(atMid) < TOLERANCE || (high - low) / 2 < TOLERANCE) return mid;

    if (atLow * atMid < 0) {
      high = mid;
      atHigh = atMid;
    } else {
      low = mid;
      atLow = atMid;
    }
  }
  return (low + high) / 2;
}

/**
 * The plain dollar return: end value − start value − net contributions.
 *
 * Exact, unlike the rate. This is the figure spec §7 insists on showing
 * alongside — and never instead of — the percentage, so a deposit can never be
 * mistaken for performance.
 */
export function investmentReturn(opts: {
  startValue: bigint;
  endValue: bigint;
  contributions: bigint;
  withdrawals: bigint;
}): bigint {
  return opts.endValue - opts.startValue - opts.contributions + opts.withdrawals;
}
