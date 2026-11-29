import { describe, expect, it } from 'vitest';
import { SplitError, reimbursementSplit } from '../splits';
import { totals, type CountableTransaction } from '@/lib/cashflow/totals';
import { kindOf } from '../taxonomy';

const parts = (amount: bigint, ownShare: bigint, slug = 'dining') =>
  reimbursementSplit({ amount, ownShare, ownCategorySlug: slug });

describe('the dinner case', () => {
  it('splits $120 into $40 mine and $80 reimbursable', () => {
    expect(parts(-12000n, 4000n)).toEqual([
      { categorySlug: 'dining', amount: -4000n },
      { categorySlug: 'reimbursement', amount: -8000n },
    ]);
  });

  it('reports only the owner’s share as spending', () => {
    const txn: CountableTransaction = {
      id: 'dinner',
      amount: -12000n,
      currency: 'USD',
      categoryKind: 'spending',
      excludedFromSpending: false,
      splits: parts(-12000n, 4000n).map((p) => ({
        categoryKind: kindOf(p.categorySlug),
        amount: p.amount,
      })),
    };

    const result = totals([txn], 'USD');
    expect(result.spending.minor).toBe(4000n);
    expect(result.reimbursementOut.minor).toBe(8000n);
    expect(result.income.minor).toBe(0n);
  });

  it('does not turn the repayment into income', () => {
    // The half people get wrong: marking the expense down AND letting the
    // repayment land in income overstates income by exactly the $80 reclaimed.
    const dinner: CountableTransaction = {
      id: 'dinner',
      amount: -12000n,
      currency: 'USD',
      categoryKind: 'spending',
      excludedFromSpending: false,
      splits: parts(-12000n, 4000n).map((p) => ({
        categoryKind: kindOf(p.categorySlug),
        amount: p.amount,
      })),
    };
    const repayment: CountableTransaction = {
      id: 'zelle',
      amount: 8000n,
      currency: 'USD',
      categoryKind: 'reimbursement',
      excludedFromSpending: false,
    };

    const result = totals([dinner, repayment], 'USD');
    expect(result.spending.minor).toBe(4000n);
    expect(result.income.minor).toBe(0n);
    expect(result.net.minor).toBe(-4000n);
    expect(result.reimbursementIn.minor).toBe(8000n);
  });

  it('overstates income if only the expense is split — the failure to avoid', () => {
    // Same dinner, but the repayment was left categorized as income.
    const dinner: CountableTransaction = {
      id: 'dinner',
      amount: -12000n,
      currency: 'USD',
      categoryKind: 'spending',
      excludedFromSpending: false,
      splits: parts(-12000n, 4000n).map((p) => ({
        categoryKind: kindOf(p.categorySlug),
        amount: p.amount,
      })),
    };
    const misfiled: CountableTransaction = {
      id: 'zelle',
      amount: 8000n,
      currency: 'USD',
      categoryKind: 'income',
      excludedFromSpending: false,
    };

    const result = totals([dinner, misfiled], 'USD');
    expect(result.income.minor).toBe(8000n); // exactly the amount reclaimed
    expect(result.net.minor).toBe(4000n); // a dinner that appears to make money
  });
});

describe('parts always reconcile to the original', () => {
  it('holds across awkward amounts and shares', () => {
    for (const amount of [-1n, -7n, -12000n, -9999n, -100000n, -8675309n]) {
      const magnitude = -amount;
      for (const share of [0n, 1n, magnitude / 3n, magnitude / 2n, magnitude - 1n, magnitude]) {
        const split = reimbursementSplit({
          amount,
          ownShare: share,
          ownCategorySlug: 'dining',
        });
        expect(split.reduce((sum, p) => sum + p.amount, 0n)).toBe(amount);
      }
    }
  });

  it('splits an odd amount without losing a cent', () => {
    const split = parts(-999n, 333n);
    expect(split.map((p) => p.amount)).toEqual([-333n, -666n]);
    expect(split.reduce((sum, p) => sum + p.amount, 0n)).toBe(-999n);
  });

  it('handles a positive transaction, keeping the sign', () => {
    // A refund partly owed onward.
    const split = parts(5000n, 2000n, 'shopping');
    expect(split).toEqual([
      { categorySlug: 'shopping', amount: 2000n },
      { categorySlug: 'reimbursement', amount: 3000n },
    ]);
  });
});

describe('degenerate shares', () => {
  it('produces a single part when the whole amount is the owner’s', () => {
    expect(parts(-12000n, 12000n)).toEqual([{ categorySlug: 'dining', amount: -12000n }]);
  });

  it('produces a single part when none of it is', () => {
    expect(parts(-12000n, 0n)).toEqual([
      { categorySlug: 'reimbursement', amount: -12000n },
    ]);
  });

  it('refuses a share larger than the transaction', () => {
    expect(() => parts(-12000n, 12001n)).toThrow(SplitError);
  });

  it('refuses a negative share', () => {
    expect(() => parts(-12000n, -1n)).toThrow(SplitError);
  });

  it('refuses to split a zero-amount transaction', () => {
    expect(() => parts(0n, 0n)).toThrow(SplitError);
  });
});
