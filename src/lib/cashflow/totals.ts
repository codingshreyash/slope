/**
 * Summing a ledger into income and spending.
 *
 * Phase 4 builds the Cash Flow screen on this; the function exists now because
 * the invariants it enforces are Phase 2's (spec §25) and an invariant with no
 * summation to enforce it is just a comment.
 *
 * Four things are counted as neither income nor spending, for four different
 * reasons:
 *
 *   transfers       — the owner's own money moving; counting either leg
 *                     invents income or spending that did not happen.
 *   reimbursements  — money that was never the owner's: someone else's share
 *                     of a bill, and the payment settling it.
 *   exclusions      — the owner said to leave it out. Still in history.
 *   uncategorized   — nobody knows what it was. Reported separately so it is
 *                     visible rather than quietly dropped.
 *   zero amounts    — nothing moved.
 *
 * A positive amount in a spending category is a refund and REDUCES spending,
 * which needs no special case: the sign does it.
 */

import { CurrencyMismatchError, add, subtract, zero, type Money } from '@/lib/money';
import type { CategoryKind } from '@/lib/categories/taxonomy';

export interface CountableSplit {
  categoryKind: CategoryKind;
  amount: bigint;
}

export interface CountableTransaction {
  id: string;
  amount: bigint;
  currency: string;
  categoryKind: CategoryKind;
  excludedFromSpending: boolean;
  /** When present, these replace the transaction's own category entirely. */
  splits?: readonly CountableSplit[];
}

export interface Totals {
  income: Money;
  /** Positive magnitude: $100 spent reads as 100, not -100. */
  spending: Money;
  /** income − spending. */
  net: Money;
  excludedCount: number;
  transferCount: number;
  /** Someone else's share of the owner's outgoings, reclaimed or awaiting it. */
  reimbursementOut: Money;
  reimbursementIn: Money;
  /** Amounts nobody has classified, kept visible instead of assumed to be zero. */
  uncategorizedIn: Money;
  uncategorizedOut: Money;
}

export class SplitReconciliationError extends Error {
  constructor(transactionId: string, expected: bigint, actual: bigint) {
    super(
      `Splits for transaction ${transactionId} sum to ${actual} but the transaction is ` +
        `${expected}. Slope will not count a transaction whose parts do not add up.`,
    );
    this.name = 'SplitReconciliationError';
  }
}

/**
 * Splits must reconcile to the cent (spec §25).
 *
 * Refusing to count a transaction whose parts disagree with its total is the
 * whole point: a split that loses a cent would understate spending forever,
 * silently, in a way no one would ever notice.
 */
export function assertSplitsReconcile(txn: CountableTransaction): void {
  if (!txn.splits || txn.splits.length === 0) return;
  const total = txn.splits.reduce((acc, s) => acc + s.amount, 0n);
  if (total !== txn.amount) throw new SplitReconciliationError(txn.id, txn.amount, total);
}

export function totals(
  transactions: readonly CountableTransaction[],
  currency: string,
): Totals {
  let income = zero(currency);
  let spending = zero(currency);
  let uncategorizedIn = zero(currency);
  let uncategorizedOut = zero(currency);
  let reimbursementIn = zero(currency);
  let reimbursementOut = zero(currency);
  let excludedCount = 0;
  let transferCount = 0;

  for (const txn of transactions) {
    if (txn.currency !== currency) {
      throw new CurrencyMismatchError(currency, txn.currency);
    }

    if (txn.excludedFromSpending) {
      excludedCount += 1;
      continue;
    }

    assertSplitsReconcile(txn);

    const parts: CountableSplit[] =
      txn.splits && txn.splits.length > 0
        ? [...txn.splits]
        : [{ categoryKind: txn.categoryKind, amount: txn.amount }];

    for (const part of parts) {
      const amount: Money = { minor: part.amount, currency };

      switch (part.categoryKind) {
        case 'income':
          income = add(income, amount);
          break;
        case 'spending':
          // Negate so spending reads as a positive magnitude; a refund is
          // positive here and therefore subtracts, which is correct.
          spending = add(spending, { minor: -part.amount, currency });
          break;
        case 'transfer':
          transferCount += 1;
          break;
        case 'reimbursement':
          // Neither spending nor income, in either direction. Reported so the
          // owner can see how much is owed to them or already settled.
          if (part.amount > 0n) reimbursementIn = add(reimbursementIn, amount);
          else if (part.amount < 0n)
            reimbursementOut = add(reimbursementOut, { minor: -part.amount, currency });
          break;
        case 'uncategorized':
          if (part.amount > 0n) uncategorizedIn = add(uncategorizedIn, amount);
          else if (part.amount < 0n)
            uncategorizedOut = add(uncategorizedOut, { minor: -part.amount, currency });
          break;
      }
    }
  }

  return {
    income,
    spending,
    net: subtract(income, spending),
    excludedCount,
    transferCount,
    reimbursementIn,
    reimbursementOut,
    uncategorizedIn,
    uncategorizedOut,
  };
}
