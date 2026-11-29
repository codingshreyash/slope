/**
 * When to ask "did you pay for other people?".
 *
 * A dinner over $100 is often shared, and if it was, the whole amount counts
 * as the owner's spending until it is split. Slope asks rather than assumes:
 * it cannot know who ate what, only that a charge this size in this category
 * is worth a question. One tap dismisses it for good.
 *
 * Only recent charges are raised. Being asked about a dinner from last spring
 * is nagging, not help.
 */

import { daysBetween, type FinancialDate } from '@/lib/dates';

/** $100, in minor units of a two-decimal currency. */
export const SPLIT_PROMPT_MIN_MINOR = 10_000n;
export const SPLIT_PROMPT_CATEGORIES: readonly string[] = ['dining'];
export const SPLIT_PROMPT_RECENT_DAYS = 60;

export interface SplitPromptCandidate {
  categorySlug: string | null;
  /** Slope sign: negative is money out. */
  amount: bigint;
  date: FinancialDate;
  dismissed: boolean;
  alreadySplit: boolean;
}

export function wantsSplitPrompt(txn: SplitPromptCandidate, today: FinancialDate): boolean {
  if (txn.dismissed || txn.alreadySplit) return false;
  if (!txn.categorySlug || !SPLIT_PROMPT_CATEGORIES.includes(txn.categorySlug)) return false;
  if (-txn.amount < SPLIT_PROMPT_MIN_MINOR) return false;
  const age = daysBetween(txn.date, today);
  return age >= 0 && age <= SPLIT_PROMPT_RECENT_DAYS;
}
