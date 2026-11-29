import { describe, expect, it } from 'vitest';
import { scoreKeywordSignal } from '../keywords';

describe('scoreKeywordSignal', () => {
  it('matches grocery stores even with bank prefixes and store numbers', () => {
    const votes = scoreKeywordSignal({
      merchantName: null,
      originalDescription: 'VISA DDA PUR AP 494300 TRADER JOE S #552 BROOKLYN NY',
      providerCategoryPrimary: null,
      providerCategoryDetailed: null,
      amount: -4510n,
    });
    expect(votes.some((v) => v.categorySlug === 'groceries')).toBe(true);
  });

  it('distinguishes Uber rides from Uber Eats', () => {
    const ride = scoreKeywordSignal({
      merchantName: 'Uber',
      originalDescription: 'UBER *TRIP HELP.UBER.COM',
      providerCategoryPrimary: null,
      providerCategoryDetailed: null,
      amount: -2450n,
    });
    expect(ride.map((v) => v.categorySlug)).toContain('transportation');
    expect(ride.map((v) => v.categorySlug)).not.toContain('dining');

    const eats = scoreKeywordSignal({
      merchantName: 'Uber Eats',
      originalDescription: 'UBER EATS *ORDER',
      providerCategoryPrimary: null,
      providerCategoryDetailed: null,
      amount: -3120n,
    });
    expect(eats.map((v) => v.categorySlug)).toContain('dining');
    expect(eats.map((v) => v.categorySlug)).not.toContain('transportation');
  });

  it('normalizes whitespace and casing', () => {
    const votes = scoreKeywordSignal({
      merchantName: null,
      originalDescription: '   SQ  *   BLUE   BOTTLE   COFFEE  ',
      providerCategoryPrimary: null,
      providerCategoryDetailed: null,
      amount: -650n,
    });
    expect(votes.map((v) => v.categorySlug)).toContain('dining');
  });
});
