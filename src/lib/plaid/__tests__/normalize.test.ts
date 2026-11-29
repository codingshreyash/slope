import { describe, expect, it } from 'vitest';
import {
  CurrencyUnknownError,
  currencyOf,
  normalizeAccount,
  normalizeHolding,
  normalizeSecurity,
  normalizeTransaction,
} from '../normalize';
import type { PlaidAccount, PlaidHolding, PlaidSecurity, PlaidTransaction } from '../client';

const txn = (overrides: Partial<PlaidTransaction> = {}): PlaidTransaction => ({
  transaction_id: 'txn_1',
  account_id: 'acc_1',
  name: 'ANTOONS PIZZA',
  merchant_name: "Antoon's",
  amount: 24.5,
  iso_currency_code: 'USD',
  date: '2026-03-14',
  pending: false,
  personal_finance_category: { primary: 'FOOD_AND_DRINK', detailed: 'FOOD_AND_DRINK_RESTAURANT' },
  ...overrides,
});

const account = (overrides: Partial<PlaidAccount> = {}): PlaidAccount => ({
  account_id: 'acc_1',
  name: 'Everyday Checking',
  type: 'depository',
  subtype: 'checking',
  mask: '4412',
  balances: { current: 2481.19, available: 2401.19, iso_currency_code: 'USD' },
  ...overrides,
});

describe('the sign flip (docs/engineering-principles.md invariant #2)', () => {
  it('turns a Plaid purchase into a negative Slope amount', () => {
    // Plaid: positive means money LEFT the account.
    expect(normalizeTransaction(txn({ amount: 24.5 })).amount).toBe(-2450n);
  });

  it('turns a Plaid credit into a positive Slope amount', () => {
    expect(normalizeTransaction(txn({ amount: -1500 })).amount).toBe(150000n);
  });

  it('leaves zero alone', () => {
    expect(normalizeTransaction(txn({ amount: 0 })).amount).toBe(0n);
  });

  it('converts without float error', () => {
    // 1.005 * 100 is 100.49999999999999 in IEEE 754.
    expect(normalizeTransaction(txn({ amount: 1.005 })).amount).toBe(-101n);
    expect(normalizeTransaction(txn({ amount: 8.165 })).amount).toBe(-817n);
  });
});

describe('dates', () => {
  it('stores Plaid’s financial date verbatim', () => {
    // Plaid has already resolved the date in the institution's terms.
    // Re-interpreting it in another timezone would shift it across midnight.
    expect(normalizeTransaction(txn({ date: '2026-01-01' })).date).toBe('2026-01-01');
    expect(normalizeTransaction(txn({ date: '2025-12-31' })).date).toBe('2025-12-31');
  });
});

describe('currency', () => {
  it('prefers the ISO code and falls back to the unofficial one', () => {
    expect(currencyOf({ iso_currency_code: 'USD' })).toBe('USD');
    expect(currencyOf({ iso_currency_code: null, unofficial_currency_code: 'CNH' })).toBe('CNH');
    expect(currencyOf({ iso_currency_code: null })).toBeNull();
  });

  it('refuses a transaction amount with no currency', () => {
    expect(() =>
      normalizeTransaction(txn({ iso_currency_code: null, unofficial_currency_code: null })),
    ).toThrow(CurrencyUnknownError);
  });

  it('refuses a balance with no currency', () => {
    expect(() =>
      normalizeAccount(
        account({ balances: { current: 100, available: null, iso_currency_code: null } }),
      ),
    ).toThrow(CurrencyUnknownError);
  });

  it('allows a missing currency when there is no amount to denominate', () => {
    const normalized = normalizeAccount(
      account({ balances: { current: null, available: null, iso_currency_code: null } }),
    );
    expect(normalized.currency).toBeNull();
    expect(normalized.currentBalance).toBeNull();
  });
});

describe('accounts', () => {
  it('keeps the institution’s own sign for balances', () => {
    // A credit-card balance is a positive amount owed. Turning it into a
    // negative asset is net worth's decision, made in one visible place.
    const card = normalizeAccount(
      account({
        type: 'credit',
        subtype: 'credit card',
        balances: { current: 1284.31, available: 3715.69, iso_currency_code: 'USD' },
      }),
    );
    expect(card.currentBalance).toBe(128431n);
    expect(card.type).toBe('credit');
  });

  it('maps the fields Slope uses and drops the rest', () => {
    const normalized = normalizeAccount(account({ official_name: 'Everyday Checking Account' }));
    expect(normalized).toEqual({
      providerAccountId: 'acc_1',
      name: 'Everyday Checking',
      officialName: 'Everyday Checking Account',
      type: 'depository',
      subtype: 'checking',
      mask: '4412',
      currentBalance: 248119n,
      availableBalance: 240119n,
      currency: 'USD',
    });
  });

  it('tolerates a missing available balance', () => {
    const normalized = normalizeAccount(
      account({ balances: { current: 100, available: null, iso_currency_code: 'USD' } }),
    );
    expect(normalized.availableBalance).toBeNull();
    expect(normalized.currentBalance).toBe(10000n);
  });
});

describe('transactions', () => {
  it('keeps Plaid’s category untouched', () => {
    const normalized = normalizeTransaction(txn());
    expect(normalized.providerCategoryPrimary).toBe('FOOD_AND_DRINK');
    expect(normalized.providerCategoryDetailed).toBe('FOOD_AND_DRINK_RESTAURANT');
  });

  it('tolerates an absent category', () => {
    expect(normalizeTransaction(txn({ personal_finance_category: null })).providerCategoryPrimary)
      .toBeNull();
  });

  it('carries the pending link that prevents double-counting', () => {
    expect(
      normalizeTransaction(txn({ pending_transaction_id: 'txn_pending' }))
        .providerPendingTransactionId,
    ).toBe('txn_pending');
  });

  it('falls back to the raw description when there is no merchant', () => {
    const normalized = normalizeTransaction(txn({ merchant_name: null }));
    expect(normalized.merchantName).toBeNull();
    expect(normalized.originalDescription).toBe('ANTOONS PIZZA');
  });
});

describe('securities and holdings', () => {
  const security = (overrides: Partial<PlaidSecurity> = {}): PlaidSecurity => ({
    security_id: 'sec_1',
    ticker_symbol: 'VTI',
    name: 'Vanguard Total Stock Market ETF',
    type: 'etf',
    close_price: 291.43,
    close_price_as_of: '2026-03-13',
    iso_currency_code: 'USD',
    ...overrides,
  });

  const holding = (overrides: Partial<PlaidHolding> = {}): PlaidHolding => ({
    account_id: 'acc_inv',
    security_id: 'sec_1',
    quantity: 42.7315,
    institution_price: 291.43,
    institution_value: 12453.44,
    cost_basis: 9800.12,
    iso_currency_code: 'USD',
    ...overrides,
  });

  it('converts prices to minor units', () => {
    expect(normalizeSecurity(security()).closePrice).toBe(29143n);
  });

  it('allows an unpriced security', () => {
    const normalized = normalizeSecurity(
      security({ close_price: null, iso_currency_code: null, ticker_symbol: null }),
    );
    expect(normalized.closePrice).toBeNull();
    expect(normalized.currency).toBeNull();
  });

  it('keeps share quantity exact, as a decimal string', () => {
    // A share count is not money. Rounding it to cents would be nonsense and a
    // float would drift on fractional shares.
    expect(normalizeHolding(holding()).quantity).toBe('42.7315');
    expect(normalizeHolding(holding({ quantity: 0.000123 })).quantity).toBe('0.000123');
  });

  it('converts holding amounts to minor units', () => {
    const normalized = normalizeHolding(holding());
    expect(normalized.institutionValue).toBe(1245344n);
    expect(normalized.institutionPrice).toBe(29143n);
    expect(normalized.costBasis).toBe(980012n);
  });

  it('rounds a sub-cent mark to the nearest cent', () => {
    // Plaid reports institution_value at more than two decimal places
    // (115.57268, 1855.875 are real sandbox values). Each is rounded on
    // ingestion so the stored figure is the one that gets displayed.
    expect(normalizeHolding(holding({ institution_value: 115.57268 })).institutionValue).toBe(11557n);
    expect(normalizeHolding(holding({ institution_value: 1855.875 })).institutionValue).toBe(185588n);
    expect(normalizeHolding(holding({ institution_value: 636.309 })).institutionValue).toBe(63631n);
  });

  it('rounds each position before summing, so the parts add up to the total', () => {
    // Rounding per position and then summing can differ by a cent from summing
    // the raw values and rounding once — and it is the right choice, because
    // the positions Slope displays must add up to the total Slope displays.
    // Real sandbox values from Plaid 401k.
    const raw = [2.11, 20.84, 115.57268, 430, 636.309, 948.08, 1373.6865, 1855.875, 7397.49, 12345.67];
    const perPosition = raw
      .map((v) => normalizeHolding(holding({ institution_value: v })).institutionValue!)
      .reduce((a, b) => a + b, 0n);

    expect(perPosition).toBe(2512564n);
    // Summing the floats first would have produced 2512563.
    expect(BigInt(Math.round(raw.reduce((a, b) => a + b, 0) * 100))).toBe(2512563n);
  });

  it('refuses a holding value with no currency', () => {
    expect(() =>
      normalizeHolding(holding({ iso_currency_code: null, unofficial_currency_code: null })),
    ).toThrow(CurrencyUnknownError);
  });
});
