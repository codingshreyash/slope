/**
 * Reconciling an import against what Slope already holds.
 *
 * Imported history overlaps Plaid history — a statement covering June will
 * repeat transactions already synced. Importing them again would double
 * someone's spending for that month (spec §25).
 *
 * Matching is deliberately conservative in one direction only: a row that
 * *might* already exist is held back for the owner to decide, never imported
 * on the assumption that it is new. A missed import is visible and fixable; a
 * duplicated one silently inflates every total that touches it.
 */

import { daysBetween, type FinancialDate } from '@/lib/dates';

export interface ExistingTransaction {
  id: string;
  date: FinancialDate;
  amount: bigint;
  description: string;
  merchantName: string | null;
}

export interface ImportCandidate {
  line: number;
  date: FinancialDate;
  amount: bigint;
  description: string;
}

export type Verdict =
  | { kind: 'new' }
  | { kind: 'duplicate'; existingId: string; reason: string }
  | { kind: 'possible'; existingId: string; reason: string };

export interface ReconciledRow {
  candidate: ImportCandidate;
  verdict: Verdict;
}

/** Settlement can shift a posted date by a day or two between sources. */
const DATE_WINDOW_DAYS = 3;

/**
 * Compare two descriptions loosely enough to survive different renderings of
 * the same merchant, and strictly enough not to equate two different ones.
 *
 * Statements and Plaid write the same purchase very differently — "AMAZON
 * MKTPLACE PMTS AMZN.COM/BILL" against "Amazon" — so this compares reduced
 * alphanumeric forms and asks whether one contains the other.
 */
export function descriptionsAlike(a: string, b: string): boolean {
  const reduce = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
  const left = reduce(a);
  const right = reduce(b);
  if (!left || !right) return false;
  if (left === right) return true;

  const [shorter, longer] = left.length <= right.length ? [left, right] : [right, left];
  // Require a meaningful overlap; "a" inside "amazon" proves nothing.
  return shorter.length >= 4 && longer.includes(shorter);
}

/**
 * Decide, for each candidate, whether Slope already has it.
 *
 * An exact amount on the exact date is treated as a duplicate. The same amount
 * within a few days, or on the same day with a merchant that reads alike, is a
 * *possible* duplicate and needs a human. Everything else is new.
 *
 * Each existing transaction can only absorb one candidate, so a statement
 * listing two identical $4.00 coffees against one synced $4.00 coffee imports
 * the second rather than discarding it.
 */
export function reconcile(
  candidates: readonly ImportCandidate[],
  existing: readonly ExistingTransaction[],
): ReconciledRow[] {
  const claimed = new Set<string>();

  return candidates.map((candidate) => {
    const sameAmount = existing.filter(
      (e) => e.amount === candidate.amount && !claimed.has(e.id),
    );

    const exact = sameAmount.find((e) => e.date === candidate.date);
    if (exact) {
      claimed.add(exact.id);
      return {
        candidate,
        verdict: {
          kind: 'duplicate',
          existingId: exact.id,
          reason: 'Same amount on the same date.',
        },
      };
    }

    const nearby = sameAmount.find(
      (e) => Math.abs(daysBetween(e.date, candidate.date)) <= DATE_WINDOW_DAYS,
    );
    if (nearby) {
      const alike = descriptionsAlike(
        candidate.description,
        nearby.merchantName ?? nearby.description,
      );
      claimed.add(nearby.id);
      return {
        candidate,
        verdict: {
          kind: 'possible',
          existingId: nearby.id,
          reason: alike
            ? `Same amount and a similar description on ${nearby.date}.`
            : `Same amount within ${DATE_WINDOW_DAYS} days, on ${nearby.date}.`,
        },
      };
    }

    return { candidate, verdict: { kind: 'new' } };
  });
}

export interface ReconcileSummary {
  total: number;
  neu: number;
  duplicates: number;
  possible: number;
}

export function summarize(rows: readonly ReconciledRow[]): ReconcileSummary {
  return {
    total: rows.length,
    neu: rows.filter((r) => r.verdict.kind === 'new').length,
    duplicates: rows.filter((r) => r.verdict.kind === 'duplicate').length,
    possible: rows.filter((r) => r.verdict.kind === 'possible').length,
  };
}
