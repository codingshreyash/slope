/**
 * Slope's category taxonomy and the mapping from Plaid's.
 *
 * Two principles shape every entry here.
 *
 * **"Unknown" is not a category.** Plaid returns `OTHER` for roughly half of
 * real transactions, meaning "we could not tell". That maps to `uncategorized`,
 * never to a category called Other. Presenting a guess as a fact is the failure
 * this whole application is built to avoid.
 *
 * **Only unambiguous own-account movement is a transfer.** Plaid's TRANSFER_IN
 * covers both "moved from my savings" and "a friend paid me back over Zelle".
 * The first nets to zero; the second is income. Where the subtype does not
 * distinguish them, the transaction stays uncategorized rather than being
 * guessed into a bucket that silently changes a cash-flow total.
 */

export type CategoryKind =
  | 'spending'
  | 'income'
  | 'transfer'
  | 'reimbursement'
  | 'uncategorized';

export interface CategorySeed {
  slug: string;
  name: string;
  kind: CategoryKind;
  sortOrder: number;
}

export const SYSTEM_CATEGORIES: readonly CategorySeed[] = [
  { slug: 'dining', name: 'Dining', kind: 'spending', sortOrder: 10 },
  { slug: 'groceries', name: 'Groceries', kind: 'spending', sortOrder: 20 },
  { slug: 'shopping', name: 'Shopping', kind: 'spending', sortOrder: 30 },
  { slug: 'transportation', name: 'Transportation', kind: 'spending', sortOrder: 40 },
  { slug: 'travel', name: 'Travel', kind: 'spending', sortOrder: 50 },
  { slug: 'entertainment', name: 'Entertainment', kind: 'spending', sortOrder: 60 },
  { slug: 'bills_utilities', name: 'Bills & Utilities', kind: 'spending', sortOrder: 70 },
  { slug: 'health', name: 'Health', kind: 'spending', sortOrder: 80 },
  { slug: 'loan_payments', name: 'Loan Payments', kind: 'spending', sortOrder: 90 },
  { slug: 'fees', name: 'Fees', kind: 'spending', sortOrder: 100 },
  // ATM withdrawals: money leaving the accounts Slope can see, to be spent.
  { slug: 'cash', name: 'Cash', kind: 'spending', sortOrder: 105 },
  { slug: 'other_spending', name: 'Other', kind: 'spending', sortOrder: 110 },
  { slug: 'income', name: 'Income', kind: 'income', sortOrder: 200 },
  { slug: 'transfer', name: 'Transfer', kind: 'transfer', sortOrder: 300 },
  /*
   * Money that is not the owner's to begin with, in either direction: the
   * share of a bill someone else owes, and the payment settling it.
   *
   * A separate kind from `transfer`, which spec §6 defines as movement between
   * the owner's OWN accounts. A friend paying their share is not that, and
   * conflating them would make the Transfers filter meaningless.
   *
   * Counted as neither spending nor income. Both halves must be marked: if the
   * expense is split down to the owner's share but the repayment still lands
   * in income, income is overstated by exactly the amount reclaimed — the same
   * double-count as counting both legs of a transfer.
   */
  { slug: 'reimbursement', name: 'Reimbursement', kind: 'reimbursement', sortOrder: 310 },
  { slug: 'uncategorized', name: 'Uncategorized', kind: 'uncategorized', sortOrder: 400 },
] as const;

export const UNCATEGORIZED = 'uncategorized';
export const TRANSFER = 'transfer';
export const REIMBURSEMENT = 'reimbursement';

const BY_SLUG = new Map(SYSTEM_CATEGORIES.map((c) => [c.slug, c]));

export function kindOf(slug: string): CategoryKind {
  return BY_SLUG.get(slug)?.kind ?? 'uncategorized';
}

/**
 * Plaid detailed category → Slope slug. Checked before the primary map, so a
 * subtype can override its parent.
 */
const DETAILED_MAP: Readonly<Record<string, string>> = {
  FOOD_AND_DRINK_GROCERIES: 'groceries',
  FOOD_AND_DRINK_BEER_WINE_AND_LIQUOR: 'groceries',

  /*
   * Movement whose destination is inherent in the subtype: a savings or
   * retirement transfer is between the owner's own accounts by definition.
   */
  TRANSFER_IN_SAVINGS: TRANSFER,
  TRANSFER_IN_INVESTMENT_AND_RETIREMENT_FUNDS: TRANSFER,
  TRANSFER_OUT_SAVINGS: TRANSFER,
  TRANSFER_OUT_INVESTMENT_AND_RETIREMENT_FUNDS: TRANSFER,

  /*
   * ACCOUNT_TRANSFER is NOT trusted, despite the name.
   *
   * Plaid applies it to person-to-person payments — real observed examples
   * include paying a flatmate, three Venmo payments, Apple Cash and an AWS
   * bill. Accepting the label hid $186.91 of genuine spending as "transfers".
   *
   * Pairing is what makes something a transfer, not a label. A real
   * own-account move still becomes one when both legs are found; anything
   * unproven stays uncategorized, where it is visible rather than quietly
   * netted to zero.
   */
  TRANSFER_IN_ACCOUNT_TRANSFER: UNCATEGORIZED,
  TRANSFER_OUT_ACCOUNT_TRANSFER: UNCATEGORIZED,

  /*
   * Ambiguous movement. A person-to-person payment may be a reimbursement, a
   * gift, or income; a deposit or withdrawal says nothing about which. These
   * stay uncategorized so the owner classifies them, rather than being guessed
   * into income or silently netted to zero.
   */
  TRANSFER_IN_TRANSFER_IN_FROM_APPS: UNCATEGORIZED,
  TRANSFER_IN_DEPOSIT: UNCATEGORIZED,
  TRANSFER_IN_OTHER_TRANSFER_IN: UNCATEGORIZED,
  TRANSFER_IN_CASH_ADVANCES_AND_LOANS: UNCATEGORIZED,
  TRANSFER_OUT_TRANSFER_OUT_TO_APPS: UNCATEGORIZED,
  TRANSFER_OUT_WITHDRAWAL: UNCATEGORIZED,
  TRANSFER_OUT_OTHER_TRANSFER_OUT: UNCATEGORIZED,

  /*
   * A credit-card payment is only a transfer if the card is also connected —
   * otherwise the card's purchases are invisible and dropping the payment too
   * would hide the spending entirely. It therefore starts as a real expense,
   * and transfer matching upgrades it to a transfer when it finds the other
   * leg. Pairing is what makes something a transfer, not a label.
   */
  LOAN_PAYMENTS_CREDIT_CARD_PAYMENT: 'loan_payments',
};

/** Plaid primary category → Slope slug. */
const PRIMARY_MAP: Readonly<Record<string, string>> = {
  FOOD_AND_DRINK: 'dining',
  GENERAL_MERCHANDISE: 'shopping',
  HOME_IMPROVEMENT: 'shopping',
  TRANSPORTATION: 'transportation',
  TRAVEL: 'travel',
  ENTERTAINMENT: 'entertainment',
  RENT_AND_UTILITIES: 'bills_utilities',
  MEDICAL: 'health',
  PERSONAL_CARE: 'health',
  LOAN_PAYMENTS: 'loan_payments',
  BANK_FEES: 'fees',
  INCOME: 'income',
  GENERAL_SERVICES: 'other_spending',
  GOVERNMENT_AND_NON_PROFIT: 'other_spending',

  // Plaid's own admission that it does not know.
  OTHER: UNCATEGORIZED,

  // Reached only when the detailed subtype is absent or unrecognised.
  TRANSFER_IN: UNCATEGORIZED,
  TRANSFER_OUT: UNCATEGORIZED,
};

/**
 * Map a Plaid category pair to a Slope slug. Unknown input is uncategorized,
 * never a fallback bucket that would look like a real answer.
 */
export function mapProviderCategory(
  primary: string | null | undefined,
  detailed: string | null | undefined,
): string {
  if (detailed && detailed in DETAILED_MAP) return DETAILED_MAP[detailed];
  if (primary && primary in PRIMARY_MAP) return PRIMARY_MAP[primary];
  return UNCATEGORIZED;
}
