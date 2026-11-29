import { describe, expect, it } from 'vitest';
import {
  descriptionKey,
  learnMerchantCategories,
  recallCategory,
  type KnownTransaction,
} from '../history';

const known = (o: Partial<KnownTransaction>): KnownTransaction => ({
  merchantName: 'Trader Joe’s',
  description: 'TRADER JOE S #0101 NEW YORK NY',
  categorySlug: 'groceries',
  kind: 'spending',
  source: 'provider',
  ...o,
});

describe('reading a merchant out of a statement line', () => {
  it('stops at the store number and ignores processor prefixes', () => {
    expect(descriptionKey('TRADER JOE S #552 BROOKLYN NY')).toBe('traderjoes');
    expect(descriptionKey('SQ *BLUE BOTTLE COFFEE 8812')).toBe('bluebottlecoffee');
    // Four words at most: enough to name the place, stable across lines.
    expect(descriptionKey('VISA DDA PUR AP 494300 NTH ST CAFE SANTA CLARA CA')).toBe('nthstcafesanta');
    expect(descriptionKey('PURCHASE AUTHORIZED ON 09/12 WHOLEFDS MKT 10231')).toBe('wholefdsmkt');
  });

  it('gives up on a line with nothing merchant-like in it', () => {
    expect(descriptionKey('CHECK 1043')).toBeNull();
    expect(descriptionKey('#88213')).toBeNull();
    expect(descriptionKey('ONLINE TRANSFER TO SAV')).not.toBeNull(); // "sav" is not generic
    expect(descriptionKey('MOBILE DEPOSIT')).toBeNull();
    expect(descriptionKey('ACH PAYMENT')).toBeNull();
  });
});

describe('filing a merchant the way it has been filed before', () => {
  it('categorizes an imported statement line from the bank’s own history', () => {
    const learned = learnMerchantCategories([known({}), known({ description: 'TRADER JOE S #0101 NEW YORK NY' })]);
    expect(recallCategory(null, 'TRADER JOE S #552 BROOKLYN NY', -1000n, learned)).toBe('groceries');
  });

  it('categorizes a transaction the bank called OTHER by its merchant name', () => {
    const learned = learnMerchantCategories([known({}), known({})]);
    expect(recallCategory('Trader Joe’s', 'POS 8812', -1000n, learned)).toBe('groceries');
  });

  it('needs more than one bank placement, but trusts one of the owner’s', () => {
    expect(recallCategory('Trader Joe’s', '', -1000n, learnMerchantCategories([known({})]))).toBeNull();
    expect(recallCategory('Trader Joe’s', '', -1000n, learnMerchantCategories([known({ source: 'manual' })]))).toBe(
      'groceries',
    );
  });

  it('declines when the merchant is filed several ways', () => {
    // Target sells groceries and everything else; history does not agree.
    const learned = learnMerchantCategories([
      known({ merchantName: 'Target', description: 'TARGET 00012', categorySlug: 'groceries' }),
      known({ merchantName: 'Target', description: 'TARGET 00012', categorySlug: 'shopping' }),
      known({ merchantName: 'Target', description: 'TARGET 00012', categorySlug: 'shopping' }),
    ]);
    expect(recallCategory('Target', 'TARGET 00012', -1000n, learned)).toBeNull();
  });

  it('lets the owner’s own choice outweigh the bank', () => {
    const learned = learnMerchantCategories([
      known({ categorySlug: 'dining' }),
      known({ categorySlug: 'groceries', source: 'manual' }),
      known({ categorySlug: 'groceries', source: 'manual' }),
      known({ categorySlug: 'groceries', source: 'manual' }),
      known({ categorySlug: 'groceries', source: 'manual' }),
    ]);
    expect(recallCategory('Trader Joe’s', '', -1000n, learned)).toBe('groceries');
  });

  it('never learns from transfers, its own guesses, or payment apps', () => {
    const learned = learnMerchantCategories([
      known({ categorySlug: 'transfer', kind: 'transfer', source: 'transfer' }),
      known({ source: 'history' }),
      known({ source: 'history' }),
      known({ merchantName: 'Venmo', description: 'VENMO PAYMENT', categorySlug: 'dining', source: 'manual' }),
    ]);
    expect(learned.size).toBe(0);
    expect(recallCategory('Venmo', 'VENMO PAYMENT 1043', -1000n, learned)).toBeNull();
  });
});

describe('review follow-ups', () => {
  it('lets one correction by the owner move the whole merchant', () => {
    // Two bank placements say dining; the owner says groceries once.
    const learned = learnMerchantCategories([
      known({ categorySlug: 'dining' }),
      known({ categorySlug: 'dining' }),
      known({ categorySlug: 'groceries', source: 'manual' }),
    ]);
    expect(recallCategory('Trader Joe’s', '', -1000n, learned)).toBe('groceries');
  });

  it('never files income onto money out, or spending onto money in', () => {
    const learned = learnMerchantCategories([
      known({ merchantName: 'Acme Corp', description: 'ACME CORP PAYROLL', categorySlug: 'income', kind: 'income', amount: 341218n }),
      known({ merchantName: 'Acme Corp', description: 'ACME CORP PAYROLL', categorySlug: 'income', kind: 'income', amount: 341218n }),
      known({ amount: -4000n }),
      known({ amount: -4000n }),
    ]);
    expect(recallCategory(null, 'ACME CORP PAYROLL', 341218n, learned)).toBe('income');
    expect(recallCategory(null, 'ACME CORP PAYROLL', -5000n, learned)).toBeNull();
    expect(recallCategory('Trader Joe’s', '', 1200n, learned)).toBeNull();
  });

  it('does not learn a merchant from its refunds', () => {
    const learned = learnMerchantCategories([known({ amount: 1200n }), known({ amount: 1200n })]);
    expect(learned.size).toBe(0);
  });

  it('recognises a merchant paid through PayPal', () => {
    const learned = learnMerchantCategories([
      known({ merchantName: null, description: 'PAYPAL *STEAMGAMES 4029357733', categorySlug: 'entertainment' }),
      known({ merchantName: null, description: 'PAYPAL *STEAMGAMES 4029357733', categorySlug: 'entertainment' }),
    ]);
    expect(recallCategory(null, 'PAYPAL *STEAMGAMES 4029357733 WA', -1999n, learned)).toBe('entertainment');
  });
});
