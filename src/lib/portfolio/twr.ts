/**
 * Time-weighted return.
 *
 * Measures how the *investments* performed, deliberately stripping out the
 * effect of when money was added or removed. That makes it the only fair
 * comparison against an index: the S&P 500 has no deposits, so comparing it to
 * a money-weighted return would be comparing two different questions.
 *
 * Slope shows both, labelled (spec §7): XIRR answers "how did my money do",
 * TWR answers "how did my investments do". They differ, and the difference is
 * the timing of the owner's own contributions — not an error.
 *
 * Each sub-period between valuations uses Modified Dietz, which weights a
 * mid-period flow by the fraction of the period it was invested. The
 * sub-periods are then chain-linked. With daily valuations the weighting term
 * is negligible and this converges on exact TWR.
 */

import type { FinancialDate } from '@/lib/dates';
import { daysBetween } from '@/lib/dates';

export interface Valuation {
  date: FinancialDate;
  /**
   * Portfolio value at the END of that day, including any flow that landed on
   * it. This matches `account_snapshots`, which record a closing balance — and
   * the convention has to match the data, because a boundary that disagrees
   * with the source silently attributes a deposit to the wrong period.
   */
  value: bigint;
}

export interface ExternalFlow {
  date: FinancialDate;
  /** Positive into the account, negative out. Internal trades are excluded. */
  amount: bigint;
}

export type TwrResult =
  | { status: 'ok'; rate: number; subPeriods: number }
  | { status: 'unavailable'; reason: string };

/**
 * Chain-linked time-weighted return over the valuations given.
 *
 * Returns the cumulative return for the whole span, not an annualized figure —
 * it exists to sit beside a benchmark over the same dates, and annualizing a
 * three-week period would make a small move look dramatic.
 */
export function timeWeightedReturn(
  valuations: readonly Valuation[],
  flows: readonly ExternalFlow[],
): TwrResult {
  if (valuations.length < 2) {
    return {
      status: 'unavailable',
      reason: 'At least two portfolio valuations are needed to measure a return.',
    };
  }

  const points = [...valuations].sort((a, b) => a.date.localeCompare(b.date));
  let cumulative = 1;
  let subPeriods = 0;

  for (let i = 1; i < points.length; i++) {
    const start = points[i - 1];
    const end = points[i];
    const span = daysBetween(start.date, end.date);
    if (span <= 0) continue;

    /*
     * Valuations are end-of-day, so the opening value already contains any
     * flow from its own date, and a flow on the closing date is inside this
     * period — the closing value contains it too. Hence the half-open interval
     * (start, end].
     */
    const opening = Number(start.value);
    const within = flows.filter((f) => f.date > start.date && f.date <= end.date);
    const net = within.reduce((sum, f) => sum + f.amount, 0n);

    // Modified Dietz: each flow is weighted by how long it was invested.
    let weighted = 0;
    for (const flow of within) {
      const elapsed = daysBetween(start.date, flow.date);
      weighted += Number(flow.amount) * ((span - elapsed) / span);
    }

    const denominator = opening + weighted;
    if (denominator === 0) {
      // Nothing was at risk; the sub-period contributes no return rather than
      // a division by zero dressed up as infinity.
      continue;
    }

    const gain = Number(end.value) - opening - Number(net);
    cumulative *= 1 + gain / denominator;
    subPeriods += 1;

    // A total wipe-out makes every later period meaningless.
    if (cumulative <= 0) return { status: 'ok', rate: -1, subPeriods };
  }

  if (subPeriods === 0) {
    return { status: 'unavailable', reason: 'No period with a value at risk.' };
  }

  return { status: 'ok', rate: cumulative - 1, subPeriods };
}

/**
 * Cumulative return of a price series — the benchmark's side of the comparison.
 *
 * An index has no cash flows, so this is simply the change in level.
 */
export function priceReturn(prices: readonly { date: FinancialDate; close: bigint }[]):
  | { status: 'ok'; rate: number }
  | { status: 'unavailable'; reason: string } {
  if (prices.length < 2) {
    return { status: 'unavailable', reason: 'At least two prices are needed.' };
  }
  const sorted = [...prices].sort((a, b) => a.date.localeCompare(b.date));
  const first = Number(sorted[0].close);
  const last = Number(sorted[sorted.length - 1].close);
  if (first === 0) return { status: 'unavailable', reason: 'Opening price is zero.' };
  return { status: 'ok', rate: last / first - 1 };
}
