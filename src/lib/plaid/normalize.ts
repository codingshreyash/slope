/**
 * Plaid → Slope normalization.
 *
 * Pure functions, no database, no network — which is the point. Every decision
 * that could silently produce a wrong number lives here and is tested directly:
 * the sign flip, the decimal-to-minor-units conversion, and what happens when
 * an amount arrives without a currency.
 *
 * This is the single boundary crossing described in docs/engineering-principles.md invariant #2.
 * Nothing downstream negates an amount again.
 */

import { fromDecimal, type Money } from '@/lib/money';
import type { PlaidAccount, PlaidHolding, PlaidSecurity, PlaidTransaction } from './client';

export class CurrencyUnknownError extends Error {
  constructor(what: string, id: string) {
    super(
      `${what} ${id} has an amount but no currency. Slope will not guess a ` +
        `unit for a number it is going to display as money.`,
    );
    this.name = 'CurrencyUnknownError';
  }
}

interface CurrencyFields {
  iso_currency_code?: string | null;
  unofficial_currency_code?: string | null;
}

/**
 * Plaid reports either an ISO code or, for a few institutions, an unofficial
 * one. Returns null when neither is present — which is only acceptable if
 * there is no amount to denominate.
 */
export function currencyOf(source: CurrencyFields): string | null {
  return source.iso_currency_code ?? source.unofficial_currency_code ?? null;
}

function requireCurrency(source: CurrencyFields, what: string, id: string): string {
  const currency = currencyOf(source);
  if (!currency) throw new CurrencyUnknownError(what, id);
  return currency;
}

/** Convert a Plaid decimal amount to minor units in the given currency. */
function toMinor(value: number, currency: string): bigint {
  return fromDecimal(value, currency).minor;
}

export interface NormalizedAccount {
  providerAccountId: string;
  name: string;
  officialName: string | null;
  type: string;
  subtype: string | null;
  mask: string | null;
  currentBalance: bigint | null;
  availableBalance: bigint | null;
  currency: string | null;
}

/**
 * Balances are stored exactly as the institution reports them: a credit-card
 * balance is a positive amount owed. Turning that into a signed contribution to
 * net worth is net worth's own decision, made once and visibly, rather than buried in
 * this adapter where nobody would find it.
 */
export function normalizeAccount(account: PlaidAccount): NormalizedAccount {
  const { balances } = account;
  const hasAmount = balances.current !== null || balances.available !== null;
  const currency = hasAmount
    ? requireCurrency(balances, 'Account', account.account_id)
    : currencyOf(balances);

  return {
    providerAccountId: account.account_id,
    name: account.name,
    officialName: account.official_name ?? null,
    type: account.type,
    subtype: account.subtype ?? null,
    mask: account.mask ?? null,
    currentBalance:
      balances.current === null ? null : toMinor(balances.current, currency as string),
    availableBalance:
      balances.available === null || balances.available === undefined
        ? null
        : toMinor(balances.available, currency as string),
    currency,
  };
}

export interface NormalizedTransaction {
  providerTransactionId: string;
  providerAccountId: string;
  providerPendingTransactionId: string | null;
  merchantName: string | null;
  originalDescription: string;
  amount: bigint;
  currency: string;
  date: string;
  pending: boolean;
  providerCategoryPrimary: string | null;
  providerCategoryDetailed: string | null;
}

/**
 * The sign flip.
 *
 * Plaid reports a purchase as a POSITIVE amount ("money left the account") and
 * a deposit as negative. Slope's convention is the opposite and matches how a
 * person reads a statement: money in is positive, money out is negative. One
 * negation, here, and never again.
 *
 * The date is Plaid's `date` verbatim. Plaid has already resolved the financial
 * date in the institution's terms; re-interpreting it in SLOPE_TZ would shift
 * transactions across day boundaries rather than fix anything. SLOPE_TZ governs
 * what "this month" means when Slope aggregates, not what day a transaction
 * happened on.
 */
export function normalizeTransaction(txn: PlaidTransaction): NormalizedTransaction {
  const currency = requireCurrency(txn, 'Transaction', txn.transaction_id);

  return {
    providerTransactionId: txn.transaction_id,
    providerAccountId: txn.account_id,
    providerPendingTransactionId: txn.pending_transaction_id ?? null,
    merchantName: txn.merchant_name ?? null,
    originalDescription: txn.name,
    amount: -toMinor(txn.amount, currency),
    currency,
    date: txn.date,
    pending: txn.pending,
    providerCategoryPrimary: txn.personal_finance_category?.primary ?? null,
    providerCategoryDetailed: txn.personal_finance_category?.detailed ?? null,
  };
}

export interface NormalizedSecurity {
  providerSecurityId: string;
  ticker: string | null;
  name: string | null;
  type: string | null;
  closePrice: bigint | null;
  closePriceAsOf: string | null;
  currency: string | null;
}

export function normalizeSecurity(security: PlaidSecurity): NormalizedSecurity {
  const hasPrice = security.close_price !== null && security.close_price !== undefined;
  const currency = hasPrice
    ? requireCurrency(security, 'Security', security.security_id)
    : currencyOf(security);

  return {
    providerSecurityId: security.security_id,
    ticker: security.ticker_symbol ?? null,
    name: security.name ?? null,
    type: security.type ?? null,
    closePrice: hasPrice ? toMinor(security.close_price as number, currency as string) : null,
    closePriceAsOf: security.close_price_as_of ?? null,
    currency,
  };
}

export interface NormalizedHolding {
  providerAccountId: string;
  providerSecurityId: string;
  quantity: string;
  institutionPrice: bigint | null;
  institutionValue: bigint | null;
  costBasis: bigint | null;
  currency: string | null;
}

/**
 * `quantity` is a share count, not money, so it stays a decimal string and goes
 * into a numeric column. Rounding it to cents would be nonsense, and turning it
 * into a float would drift on fractional shares.
 */
export function normalizeHolding(holding: PlaidHolding): NormalizedHolding {
  const amounts = [holding.institution_price, holding.institution_value, holding.cost_basis];
  const hasAmount = amounts.some((v) => v !== null && v !== undefined);
  const currency = hasAmount
    ? requireCurrency(holding, 'Holding', `${holding.account_id}/${holding.security_id}`)
    : currencyOf(holding);

  const minor = (v: number | null | undefined) =>
    v === null || v === undefined ? null : toMinor(v, currency as string);

  return {
    providerAccountId: holding.account_id,
    providerSecurityId: holding.security_id,
    quantity: String(holding.quantity),
    institutionPrice: minor(holding.institution_price),
    institutionValue: minor(holding.institution_value),
    costBasis: minor(holding.cost_basis),
    currency,
  };
}

/** Convenience for the UI: a stored minor-unit amount back into Money. */
export function asMoney(minor: bigint | null, currency: string | null): Money | null {
  if (minor === null || !currency) return null;
  return { minor, currency };
}
