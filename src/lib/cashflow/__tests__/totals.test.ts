import { describe, expect, it } from 'vitest';
import {
  SplitReconciliationError,
  assertSplitsReconcile,
  totals,
  type CountableTransaction,
} from '../totals';
import { CurrencyMismatchError, allocate, splitEvenly } from '@/lib/money';

let seq = 0;
const t = (o: Partial<CountableTransaction> = {}): CountableTransaction => ({
  id: `t${++seq}`,
  amount: -5000n,
  currency: 'USD',
  categoryKind: 'spending',
  excludedFromSpending: false,
  ...o,
});

describe('income and spending', () => {
  it('reads spending as a positive magnitude', () => {
    const result = totals([t({ amount: -5000n }), t({ amount: -2500n })], 'USD');
    expect(result.spending.minor).toBe(7500n);
    expect(result.income.minor).toBe(0n);
    expect(result.net.minor).toBe(-7500n);
  });

  it('adds income', () => {
    const result = totals([t({ amount: 541000n, categoryKind: 'income' })], 'USD');
    expect(result.income.minor).toBe(541000n);
    expect(result.net.minor).toBe(541000n);
  });

  it('treats a refund as reduced spending, not income', () => {
    // A $91.61 purchase refunded in full nets to zero spending — and must not
    // appear as $91.61 of income.
    const result = totals(
      [t({ amount: -9161n }), t({ amount: 9161n, categoryKind: 'spending' })],
      'USD',
    );
    expect(result.spending.minor).toBe(0n);
    expect(result.income.minor).toBe(0n);
  });

  it('nets income against spending', () => {
    const result = totals(
      [t({ amount: 541000n, categoryKind: 'income' }), t({ amount: -356800n })],
      'USD',
    );
    expect(result.net.minor).toBe(184200n);
  });
});

describe('transfers count as neither (spec §25)', () => {
  it('ignores both legs of a transfer', () => {
    // Moving $1,000 between accounts must not appear as -1000 spending and
    // +1000 income.
    const result = totals(
      [
        t({ amount: -100000n, categoryKind: 'transfer' }),
        t({ amount: 100000n, categoryKind: 'transfer' }),
      ],
      'USD',
    );
    expect(result.spending.minor).toBe(0n);
    expect(result.income.minor).toBe(0n);
    expect(result.net.minor).toBe(0n);
    expect(result.transferCount).toBe(2);
  });

  it('leaves real activity alongside a transfer untouched', () => {
    const result = totals(
      [
        t({ amount: -100000n, categoryKind: 'transfer' }),
        t({ amount: 100000n, categoryKind: 'transfer' }),
        t({ amount: -1209n }),
      ],
      'USD',
    );
    expect(result.spending.minor).toBe(1209n);
  });
});

describe('exclusions (spec §25)', () => {
  it('removes an excluded transaction from the totals', () => {
    const result = totals(
      [t({ amount: -5000n }), t({ amount: -300000n, excludedFromSpending: true })],
      'USD',
    );
    expect(result.spending.minor).toBe(5000n);
    expect(result.excludedCount).toBe(1);
  });

  it('excludes income as well as spending', () => {
    const result = totals(
      [t({ amount: 100000n, categoryKind: 'income', excludedFromSpending: true })],
      'USD',
    );
    expect(result.income.minor).toBe(0n);
  });

  it('still counts the excluded row, so it can stay visible in history', () => {
    // Excluded means "not in the total", never "deleted".
    const rows = [t({ excludedFromSpending: true }), t({ excludedFromSpending: true })];
    expect(totals(rows, 'USD').excludedCount).toBe(2);
    expect(rows).toHaveLength(2);
  });
});

describe('uncategorized is reported, not assumed', () => {
  it('keeps unknown inflows out of income', () => {
    // This is the real case: $2,500.00 of Zelle credits Plaid could not
    // classify. Counting them as income would inflate every cash-flow number.
    const result = totals(
      [
        t({ amount: 70000n, categoryKind: 'uncategorized' }),
        t({ amount: 40000n, categoryKind: 'uncategorized' }),
      ],
      'USD',
    );
    expect(result.income.minor).toBe(0n);
    expect(result.uncategorizedIn.minor).toBe(110000n);
  });

  it('keeps unknown outflows out of spending, and reports them', () => {
    const result = totals([t({ amount: -11400n, categoryKind: 'uncategorized' })], 'USD');
    expect(result.spending.minor).toBe(0n);
    expect(result.uncategorizedOut.minor).toBe(11400n);
  });
});

describe('splits must reconcile exactly (spec §25)', () => {
  it('counts each part under its own category', () => {
    const result = totals(
      [
        t({
          amount: -10000n,
          splits: [
            { categoryKind: 'spending', amount: -6000n },
            { categoryKind: 'uncategorized', amount: -4000n },
          ],
        }),
      ],
      'USD',
    );
    expect(result.spending.minor).toBe(6000n);
    expect(result.uncategorizedOut.minor).toBe(4000n);
  });

  it('accepts splits produced by allocate, for any amount and part count', () => {
    for (const amount of [-1n, -7n, -1234n, -100000n, -8675309n]) {
      for (let n = 1; n <= 12; n++) {
        const parts = splitEvenly({ minor: amount, currency: 'USD' }, n);
        const txn = t({
          amount,
          splits: parts.map((p) => ({ categoryKind: 'spending' as const, amount: p.minor })),
        });
        expect(() => assertSplitsReconcile(txn)).not.toThrow();
        expect(totals([txn], 'USD').spending.minor).toBe(-amount);
      }
    }
  });

  it('accepts weighted splits', () => {
    const parts = allocate({ minor: -9999n, currency: 'USD' }, [3n, 5n, 91n]);
    const txn = t({
      amount: -9999n,
      splits: parts.map((p) => ({ categoryKind: 'spending' as const, amount: p.minor })),
    });
    expect(totals([txn], 'USD').spending.minor).toBe(9999n);
  });

  it('refuses a split that loses a cent', () => {
    // Silently absorbing this would understate spending forever, invisibly.
    const txn = t({
      amount: -10000n,
      splits: [
        { categoryKind: 'spending', amount: -6000n },
        { categoryKind: 'spending', amount: -3999n },
      ],
    });
    expect(() => assertSplitsReconcile(txn)).toThrow(SplitReconciliationError);
    expect(() => totals([txn], 'USD')).toThrow(SplitReconciliationError);
  });

  it('refuses a split that gains a cent', () => {
    const txn = t({
      amount: -10000n,
      splits: [
        { categoryKind: 'spending', amount: -6000n },
        { categoryKind: 'spending', amount: -4001n },
      ],
    });
    expect(() => assertSplitsReconcile(txn)).toThrow(SplitReconciliationError);
  });

  it('names the transaction and both figures in the error', () => {
    const txn = t({
      id: 'txn_abc',
      amount: -10000n,
      splits: [{ categoryKind: 'spending', amount: -9999n }],
    });
    expect(() => assertSplitsReconcile(txn)).toThrow(/txn_abc/);
    expect(() => assertSplitsReconcile(txn)).toThrow(/-9999/);
  });
});

describe('currency', () => {
  it('refuses to sum a ledger holding two currencies', () => {
    expect(() =>
      totals([t({ currency: 'USD' }), t({ currency: 'EUR' })], 'USD'),
    ).toThrow(CurrencyMismatchError);
  });

  it('returns zeroes for an empty ledger rather than failing', () => {
    const result = totals([], 'USD');
    expect(result.income.minor).toBe(0n);
    expect(result.spending.minor).toBe(0n);
    expect(result.net.minor).toBe(0n);
  });
});
