/**
 * Classifying one transaction.
 *
 * Pure: given a transaction and the rule set, produce a category slug and the
 * reason it was chosen. No database, no ordering surprises, fully testable.
 *
 * Precedence, highest first (spec §10):
 *   1. manual   — the owner said so. Never overridden, including by a resync.
 *   2. rule     — an owner-defined rule matched.
 *   3. transfer — a payment-app transfer naming the owner (see transfers/self),
 *                 or a matched pair of legs across two of the owner's accounts.
 *   4. provider — Plaid's category, mapped through the taxonomy.
 *   5. uncategorized.
 */

import { TRANSFER, UNCATEGORIZED, mapProviderCategory } from './taxonomy';
import { isPaymentApp, isPaymentToSelf } from '@/lib/transfers/self';

/**
 * 'history' and 'split' are set by applyClassification, not here: history
 * needs the whole ledger (see history.ts), and a split pins its category.
 */
export type CategorySource = 'manual' | 'rule' | 'transfer' | 'provider' | 'history' | 'split';

export interface ClassifiableTransaction {
  merchantName: string | null;
  originalDescription: string;
  providerCategoryPrimary: string | null;
  providerCategoryDetailed: string | null;
  /** Slope sign. Optional: only the payment-app fallback needs a direction. */
  amount?: bigint;
}

export interface Rule {
  matcherType: string;
  matcherValue: string;
  categorySlug: string;
  priority: number;
}

export interface Classification {
  categorySlug: string;
  source: CategorySource;
  /** The rule that matched, when one did. Useful for showing the user why. */
  ruleValue?: string;
}

/**
 * Compare on collapsed whitespace.
 *
 * Statement lines are column-padded — "UBER   EATS  HELP", "H  M  0104" — so a
 * rule written the way a person reads the merchant misses every row. Rules for
 * these were being written with the padding baked in, which is unmaintainable
 * and silently specific to one bank's column widths.
 */
function normalize(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, ' ');
}

/**
 * Does one rule match?
 *
 * `description_contains` exists because Plaid leaves `merchant_name` null on
 * precisely the transactions it could not categorize — the raw
 * `VISA DDA PUR AP 494300 NTH ST CAFE` strings. A rules engine that only saw
 * merchant names would be unable to fix the half of the ledger that most needs
 * fixing.
 */
export function ruleMatches(rule: Rule, txn: ClassifiableTransaction): boolean {
  const needle = normalize(rule.matcherValue);
  if (!needle) return false;

  const merchant = txn.merchantName ? normalize(txn.merchantName) : '';
  const description = normalize(txn.originalDescription);

  switch (rule.matcherType) {
    case 'merchant_equals':
      return merchant === needle;
    case 'merchant_contains':
      return merchant.includes(needle);
    case 'description_contains':
      // Also matches the merchant, so a rule the owner wrote while looking at
      // a merchant name still works on rows that have none.
      return description.includes(needle) || merchant.includes(needle);
    default:
      return false;
  }
}

/**
 * Classify a transaction.
 *
 * `manualSlug` short-circuits everything: if the owner has categorized this
 * transaction, a resync must not quietly move it back.
 */
export function classify(
  txn: ClassifiableTransaction,
  rules: readonly Rule[],
  manualSlug?: string | null,
  /** How the owner's name appears on payments, for recognising self-transfers. */
  ownerNames: readonly string[] = [],
): Classification {
  if (manualSlug) return { categorySlug: manualSlug, source: 'manual' };

  // Lowest priority number wins; ties broken by the longer, more specific
  // matcher so "nvidia cafe" beats "cafe" regardless of insertion order.
  const ordered = [...rules].sort(
    (a, b) => a.priority - b.priority || b.matcherValue.length - a.matcherValue.length,
  );

  for (const rule of ordered) {
    if (ruleMatches(rule, txn)) {
      return { categorySlug: rule.categorySlug, source: 'rule', ruleValue: rule.matcherValue };
    }
  }

  if (isPaymentToSelf(txn.originalDescription, txn.merchantName, ownerNames)) {
    return { categorySlug: TRANSFER, source: 'transfer' };
  }

  const mapped = mapProviderCategory(txn.providerCategoryPrimary, txn.providerCategoryDetailed);

  /*
   * Money sent to someone else through a payment app, where the bank said
   * nothing more specific: the owner's choice is to count it as spending.
   * It was paid to another person and is gone, so leaving it out would
   * understate spending. Money arriving the same way stays unplaced — a
   * friend paying you back is not income.
   *
   * Only once the owner's name is known. Without it a Zelle to their own
   * account cannot be told apart, and calling that spending is the costly
   * mistake; it waits, and Home asks for the name.
   */
  if (
    mapped === UNCATEGORIZED &&
    ownerNames.some((n) => n.trim().length > 0) &&
    txn.amount !== undefined &&
    txn.amount < 0n &&
    isPaymentApp(txn.originalDescription, txn.merchantName)
  ) {
    return { categorySlug: 'other_spending', source: 'provider' };
  }

  /*
   * Cash taken out at an ATM leaves the accounts Slope can see and is spent
   * as cash. Counting it as spending is the ordinary reading; leaving it out
   * would make every cash-heavy month look frugal. An ATM fee is a fee.
   */
  if (
    mapped === UNCATEGORIZED &&
    txn.amount !== undefined &&
    txn.amount < 0n &&
    isCashWithdrawal(txn.originalDescription)
  ) {
    return { categorySlug: 'cash', source: 'provider' };
  }

  return mapped === UNCATEGORIZED
    ? { categorySlug: UNCATEGORIZED, source: 'provider' }
    : { categorySlug: mapped, source: 'provider' };
}

/**
 * Cash taken out, and nothing else an ATM line can mean: a fee, a deposit or
 * its return, or a transfer between accounts all mention the machine too.
 */
function isCashWithdrawal(description: string): boolean {
  if (/\b(fee|deposit|return|returned|transfer|xfer|reversal|adjustment)\b/i.test(description)) return false;
  return /\b(atm|cash)\b.*\bw(ith)?d(ra)?w(al)?\b|\bw(ith)?d(ra)?w(al)?\b.*\b(atm|cash)\b|\batm\s+w\/d\b/i.test(description);
}
