/**
 * Reconstructing balance history.
 *
 * Plaid reports current balances, not history, so a past balance has to come
 * from somewhere. There are exactly three sources, and they are not equally
 * trustworthy (tasks/todo.md §1.1):
 *
 *   observed — recorded from a live balance. Authoritative.
 *   derived  — back-computed from transactions. Valid for depository and
 *              credit accounts ONLY.
 *   imported — from a statement (Phase 7).
 *
 * Back-computation is invalid for investment accounts because their value
 * moves without any transaction: a market rally is not a deposit. Deriving
 * history there would draw a flat line through a year of gains and call it
 * fact, which is precisely the fabrication docs/engineering-principles.md invariant #4 forbids.
 */

import { addDays, daysBetween, type FinancialDate } from '@/lib/dates';

/** Account types whose balance moves only when a transaction moves it. */
const DERIVABLE_TYPES = new Set(['depository', 'credit']);

export function canDeriveHistory(accountType: string): boolean {
  return DERIVABLE_TYPES.has(accountType);
}

export interface HistoryTransaction {
  date: FinancialDate;
  /** Slope convention: positive into the account, negative out. */
  amount: bigint;
}

export interface DerivedPoint {
  date: FinancialDate;
  balance: bigint;
}

/**
 * Walk a known balance backwards through the transactions that produced it.
 *
 * The balance at the end of day D is the current balance minus everything that
 * happened after D. Sign convention does the work: an outflow is negative, so
 * removing it from a later balance adds it back.
 *
 * A credit card is the exception to "sign convention does the work". Its
 * balance is stored as the institution reports it — a positive amount OWED —
 * so a purchase (money out, negative) makes the owed balance larger, not
 * smaller. Walking it back as if it were an asset mirrors the card's history
 * around today and moves net worth by twice the card's activity. `balanceIs:
 * 'owed'` walks the other way; the transaction amounts are never negated.
 *
 * Returns one point per day from `from` through `asOf`, oldest first.
 */
export function deriveBalanceHistory(opts: {
  currentBalance: bigint;
  asOf: FinancialDate;
  from: FinancialDate;
  transactions: readonly HistoryTransaction[];
  /** 'asset' (default): cash held. 'owed': a liability reported as positive. */
  balanceIs?: 'asset' | 'owed';
}): DerivedPoint[] {
  const { currentBalance, asOf, from, transactions, balanceIs = 'asset' } = opts;
  if (daysBetween(from, asOf) < 0) return [];

  // Net activity per day, so the walk is one pass rather than a scan per day.
  const byDate = new Map<string, bigint>();
  for (const txn of transactions) {
    byDate.set(txn.date, (byDate.get(txn.date) ?? 0n) + txn.amount);
  }

  const points: DerivedPoint[] = [];
  let balance = currentBalance;
  let date = asOf;

  points.push({ date, balance });

  while (daysBetween(from, date) > 0) {
    // Stepping back past day D removes day D's own activity.
    const activity = byDate.get(date) ?? 0n;
    balance = balanceIs === 'owed' ? balance + activity : balance - activity;
    date = addDays(date, -1);
    points.push({ date, balance });
  }

  return points.reverse();
}

export interface AccountHistoryInput {
  accountId: string;
  name: string;
  type: string;
  /** Earliest transaction Slope holds for this account, if any. */
  earliestTransactionDate: FinancialDate | null;
  /** Earliest observed balance snapshot, if any. */
  earliestObservedDate: FinancialDate | null;
}

export interface AccountHistoryWindow {
  accountId: string;
  name: string;
  validFrom: FinancialDate | null;
  /** Why the window starts where it does — shown to the owner, not logged. */
  basis: 'transactions' | 'observed' | 'none';
}

/**
 * How far back one account's balance can honestly be reconstructed.
 *
 * For a derivable account that is the earliest transaction Slope holds: before
 * it, there may have been activity nobody told us about, so any balance would
 * be invented. For everything else it is the first observed snapshot, because
 * nothing earlier was ever measured.
 */
export function accountHistoryWindow(account: AccountHistoryInput): AccountHistoryWindow {
  if (canDeriveHistory(account.type) && account.earliestTransactionDate) {
    return {
      accountId: account.accountId,
      name: account.name,
      validFrom: account.earliestTransactionDate,
      basis: 'transactions',
    };
  }
  if (account.earliestObservedDate) {
    return {
      accountId: account.accountId,
      name: account.name,
      validFrom: account.earliestObservedDate,
      basis: 'observed',
    };
  }
  return { accountId: account.accountId, name: account.name, validFrom: null, basis: 'none' };
}

export interface NetWorthWindow {
  validFrom: FinancialDate | null;
  /** The account that limits the window, for an honest explanation. */
  limitedBy: string | null;
  perAccount: AccountHistoryWindow[];
}

/**
 * How far back NET WORTH can be shown — the latest of every account's start,
 * not the earliest.
 *
 * This is the counter-intuitive rule from spec §6, and it is deliberate. Net
 * worth is a sum across all accounts; on a date where one account's balance is
 * unknown, the sum is unknown too. Extending the chart by treating the missing
 * account as zero would draw a line that is wrong by exactly that account's
 * balance. If one account cannot be reconstructed, the whole chart shortens.
 */
export function netWorthWindow(accounts: readonly AccountHistoryInput[]): NetWorthWindow {
  const perAccount = accounts.map(accountHistoryWindow);
  if (perAccount.length === 0) return { validFrom: null, limitedBy: null, perAccount };

  const unknown = perAccount.find((w) => w.validFrom === null);
  if (unknown) return { validFrom: null, limitedBy: unknown.name, perAccount };

  let latest = perAccount[0];
  for (const window of perAccount) {
    if ((window.validFrom as string) > (latest.validFrom as string)) latest = window;
  }
  return { validFrom: latest.validFrom, limitedBy: latest.name, perAccount };
}
