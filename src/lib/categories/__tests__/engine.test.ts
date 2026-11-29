import { describe, expect, it } from 'vitest';
import { evaluateTransaction } from '../engine';
import { learnMerchantCategories, learnMerchantDistributions } from '../history';
import type { SignalContext } from '../types';

function makeContext(overrides: Partial<SignalContext> = {}): SignalContext {
  return {
    rules: [],
    ownerNames: [],
    learned: new Map(),
    learnedDist: new Map(),
    subscriptionMerchants: new Map(),
    ...overrides,
  };
}

describe('evaluateTransaction', () => {
  it('gives manual > rule > transfer precedence', () => {
    const ctx = makeContext({
      rules: [
        {
          matcherType: 'description_contains',
          matcherValue: 'zelle',
          categorySlug: 'shopping',
          priority: 10,
        },
      ],
      ownerNames: ['Alex Morgan'],
    });

    const manual = evaluateTransaction(
      {
        merchantName: null,
        originalDescription: 'Zelle payment to Alex Morgan',
        providerCategoryPrimary: 'TRANSFER_OUT',
        providerCategoryDetailed: null,
        amount: -10000n,
      },
      ctx,
      'dining',
    );
    expect(manual).toMatchObject({ kind: 'confident', categorySlug: 'dining', source: 'manual' });

    const rule = evaluateTransaction(
      {
        merchantName: null,
        originalDescription: 'Zelle payment to Alex Morgan',
        providerCategoryPrimary: 'TRANSFER_OUT',
        providerCategoryDetailed: null,
        amount: -10000n,
      },
      ctx,
    );
    expect(rule).toMatchObject({ kind: 'confident', categorySlug: 'shopping', source: 'rule' });

    const selfTransfer = evaluateTransaction(
      {
        merchantName: null,
        originalDescription: 'Zelle payment to Alex Morgan',
        providerCategoryPrimary: 'TRANSFER_OUT',
        providerCategoryDetailed: null,
        amount: -10000n,
      },
      makeContext({ ownerNames: ['Alex Morgan'] }),
    );
    expect(selfTransfer).toMatchObject({
      kind: 'confident',
      categorySlug: 'transfer',
      source: 'transfer',
    });
  });

  it('produces an ambiguous top-2 pair for split-category merchants instead of guessing', () => {
    const known = [
      {
        merchantName: 'Target',
        description: 'TARGET T-1234',
        categorySlug: 'shopping',
        kind: 'spending',
        source: 'manual',
        amount: -5000n,
      },
      {
        merchantName: 'Target',
        description: 'TARGET T-1234',
        categorySlug: 'shopping',
        kind: 'spending',
        source: 'manual',
        amount: -4000n,
      },
      {
        merchantName: 'Target',
        description: 'TARGET T-1234',
        categorySlug: 'shopping',
        kind: 'spending',
        source: 'manual',
        amount: -3000n,
      },
      {
        merchantName: 'Target',
        description: 'TARGET T-1234',
        categorySlug: 'groceries',
        kind: 'spending',
        source: 'manual',
        amount: -6000n,
      },
      {
        merchantName: 'Target',
        description: 'TARGET T-1234',
        categorySlug: 'groceries',
        kind: 'spending',
        source: 'manual',
        amount: -2500n,
      },
    ];
    const ctx = makeContext({
      learned: learnMerchantCategories(known),
      learnedDist: learnMerchantDistributions(known),
    });

    const decision = evaluateTransaction(
      {
        merchantName: 'Target',
        originalDescription: 'TARGET T-1234',
        providerCategoryPrimary: 'GENERAL_MERCHANDISE',
        providerCategoryDetailed: null,
        amount: -4500n,
      },
      ctx,
    );

    expect(decision.kind).toBe('ambiguous');
    if (decision.kind === 'ambiguous') {
      const slugs = [decision.pair.primary.categorySlug, decision.pair.secondary.categorySlug];
      expect(slugs).toContain('shopping');
      expect(slugs).toContain('groceries');
    }
  });

  it('enforces the sign guard so inflows never receive spending candidates', () => {
    const ctx = makeContext();
    const decision = evaluateTransaction(
      {
        merchantName: 'Starbucks',
        originalDescription: 'STARBUCKS REFUND',
        providerCategoryPrimary: 'FOOD_AND_DRINK',
        providerCategoryDetailed: null,
        amount: 1250n,
      },
      ctx,
    );
    expect(decision.kind).toBe('unknown');
  });

  it('returns ambiguous reimbursement vs income for payment-app inflows', () => {
    const decision = evaluateTransaction(
      {
        merchantName: 'Venmo',
        originalDescription: 'VENMO PAYMENT',
        providerCategoryPrimary: 'TRANSFER_IN',
        providerCategoryDetailed: 'TRANSFER_IN_TRANSFER_IN_FROM_APPS',
        amount: 4500n,
      },
      makeContext(),
    );
    expect(decision.kind).toBe('ambiguous');
    if (decision.kind === 'ambiguous') {
      expect(decision.pair.primary.categorySlug).toBe('reimbursement');
      expect(decision.pair.secondary.categorySlug).toBe('income');
    }
  });

  it('uses subscription and bigint amount heuristics without floats', () => {
    const ctx = makeContext({
      subscriptionMerchants: new Map([['netflix', 'entertainment']]),
    });
    const decision = evaluateTransaction(
      {
        merchantName: 'Netflix',
        originalDescription: 'NETFLIX.COM',
        providerCategoryPrimary: 'OTHER',
        providerCategoryDetailed: null,
        amount: -1599n,
      },
      ctx,
    );
    expect(decision.kind).toBe('confident');
    if (decision.kind === 'confident') {
      expect(decision.categorySlug).toBe('entertainment');
    }
  });
});
