import { describe, expect, it } from 'vitest';
import { classify, ruleMatches, type ClassifiableTransaction, type Rule } from '../classify';
import { SYSTEM_CATEGORIES, kindOf, mapProviderCategory } from '../taxonomy';

const txn = (o: Partial<ClassifiableTransaction> = {}): ClassifiableTransaction => ({
  merchantName: null,
  originalDescription: 'VISA DDA PUR AP 494300 NTH ST CAFE SANTA CLARA CA',
  providerCategoryPrimary: 'OTHER',
  providerCategoryDetailed: 'OTHER_OTHER',
  ...o,
});

const rule = (o: Partial<Rule> = {}): Rule => ({
  matcherType: 'description_contains',
  matcherValue: 'nth st cafe',
  categorySlug: 'dining',
  priority: 100,
  ...o,
});

describe('the taxonomy', () => {
  it('has a unique slug per category', () => {
    const slugs = SYSTEM_CATEGORIES.map((c) => c.slug);
    expect(new Set(slugs).size).toBe(slugs.length);
  });

  it('keeps "unknown" separate from a category called Other', () => {
    // Plaid returns OTHER for ~half of real transactions, meaning "we cannot
    // tell". Folding that into a real bucket presents a guess as a fact.
    expect(kindOf('uncategorized')).toBe('uncategorized');
    expect(kindOf('other_spending')).toBe('spending');
    expect(mapProviderCategory('OTHER', 'OTHER_OTHER')).toBe('uncategorized');
  });

  it('maps the categories Plaid gets right', () => {
    expect(mapProviderCategory('FOOD_AND_DRINK', 'FOOD_AND_DRINK_RESTAURANT')).toBe('dining');
    expect(mapProviderCategory('FOOD_AND_DRINK', 'FOOD_AND_DRINK_GROCERIES')).toBe('groceries');
    expect(mapProviderCategory('TRANSPORTATION', null)).toBe('transportation');
    expect(mapProviderCategory('RENT_AND_UTILITIES', null)).toBe('bills_utilities');
    expect(mapProviderCategory('INCOME', 'INCOME_WAGES')).toBe('income');
  });

  it('treats only unambiguous own-account movement as a transfer', () => {
    // Savings and retirement name their own destination.
    expect(mapProviderCategory('TRANSFER_IN', 'TRANSFER_IN_SAVINGS')).toBe('transfer');
    expect(mapProviderCategory('TRANSFER_OUT', 'TRANSFER_OUT_SAVINGS')).toBe('transfer');
    expect(
      mapProviderCategory('TRANSFER_OUT', 'TRANSFER_OUT_INVESTMENT_AND_RETIREMENT_FUNDS'),
    ).toBe('transfer');
  });

  it('does NOT trust ACCOUNT_TRANSFER, despite the name', () => {
    // Plaid applies it to person-to-person payments. Real examples from this
    // deployment: paying a flatmate, three Venmo payments, Apple Cash, and an
    // AWS bill — $186.91 of real spending that the label hid as "transfers".
    // Pairing proves a transfer; a label does not.
    expect(mapProviderCategory('TRANSFER_OUT', 'TRANSFER_OUT_ACCOUNT_TRANSFER')).toBe(
      'uncategorized',
    );
    expect(mapProviderCategory('TRANSFER_IN', 'TRANSFER_IN_ACCOUNT_TRANSFER')).toBe(
      'uncategorized',
    );
  });

  it('refuses to guess on person-to-person movement', () => {
    // A Zelle payment may be a reimbursement, a gift, or income. Guessing
    // either way silently moves a cash-flow total.
    expect(mapProviderCategory('TRANSFER_IN', 'TRANSFER_IN_TRANSFER_IN_FROM_APPS')).toBe(
      'uncategorized',
    );
    expect(mapProviderCategory('TRANSFER_IN', 'TRANSFER_IN_DEPOSIT')).toBe('uncategorized');
    expect(mapProviderCategory('TRANSFER_OUT', 'TRANSFER_OUT_WITHDRAWAL')).toBe('uncategorized');
  });

  it('starts a credit-card payment as an expense, not a transfer', () => {
    // It only becomes a transfer once the other leg is found. Otherwise the
    // card's purchases are invisible and dropping the payment too would hide
    // the spending entirely.
    expect(mapProviderCategory('LOAN_PAYMENTS', 'LOAN_PAYMENTS_CREDIT_CARD_PAYMENT')).toBe(
      'loan_payments',
    );
  });

  it('maps anything unrecognised to uncategorized', () => {
    expect(mapProviderCategory('SOMETHING_NEW', 'SOMETHING_NEW_DETAIL')).toBe('uncategorized');
    expect(mapProviderCategory(null, null)).toBe('uncategorized');
  });
});

describe('rule matching', () => {
  it('matches the raw description when there is no merchant name', () => {
    // This is the case that matters: Plaid leaves merchant_name null on
    // exactly the rows it could not categorize.
    expect(ruleMatches(rule(), txn())).toBe(true);
  });

  it('is case-insensitive and trims', () => {
    expect(ruleMatches(rule({ matcherValue: '  NTH ST CAFE  ' }), txn())).toBe(true);
  });

  it('matches on merchant when one exists', () => {
    const t = txn({ merchantName: 'Chipotle Mexican Grill', originalDescription: 'CHIPOTLE 1234' });
    expect(ruleMatches(rule({ matcherType: 'merchant_contains', matcherValue: 'chipotle' }), t)).toBe(true);
    expect(ruleMatches(rule({ matcherType: 'merchant_equals', matcherValue: 'chipotle' }), t)).toBe(false);
    expect(
      ruleMatches(rule({ matcherType: 'merchant_equals', matcherValue: 'Chipotle Mexican Grill' }), t),
    ).toBe(true);
  });

  it('does not match an unrelated transaction', () => {
    expect(ruleMatches(rule(), txn({ originalDescription: 'TARGET 00012345' }))).toBe(false);
  });

  it('ignores an empty matcher rather than matching everything', () => {
    expect(ruleMatches(rule({ matcherValue: '   ' }), txn())).toBe(false);
  });

  it('ignores an unknown matcher type', () => {
    expect(ruleMatches(rule({ matcherType: 'regex' }), txn())).toBe(false);
  });
});

describe('classification precedence', () => {
  it('never overrides a manual category', () => {
    // A resync quietly undoing the owner's own correction is the fastest way
    // to make the app untrustworthy.
    const result = classify(txn(), [rule()], 'groceries');
    expect(result).toEqual({ categorySlug: 'groceries', source: 'manual' });
  });

  it('prefers a rule over the provider category', () => {
    const t = txn({ providerCategoryPrimary: 'GENERAL_MERCHANDISE', providerCategoryDetailed: null });
    expect(classify(t, [rule()])).toMatchObject({ categorySlug: 'dining', source: 'rule' });
  });

  it('falls back to the provider category when no rule matches', () => {
    const t = txn({
      originalDescription: 'TARGET 00012345',
      providerCategoryPrimary: 'GENERAL_MERCHANDISE',
      providerCategoryDetailed: null,
    });
    expect(classify(t, [rule()])).toEqual({ categorySlug: 'shopping', source: 'provider' });
  });

  it('lands on uncategorized when nothing knows', () => {
    expect(classify(txn({ originalDescription: 'MYSTERY 991' }), [])).toEqual({
      categorySlug: 'uncategorized',
      source: 'provider',
    });
  });

  it('applies the lowest priority number first', () => {
    const rules = [
      rule({ matcherValue: 'cafe', categorySlug: 'shopping', priority: 200 }),
      rule({ matcherValue: 'cafe', categorySlug: 'dining', priority: 10 }),
    ];
    expect(classify(txn(), rules).categorySlug).toBe('dining');
  });

  it('breaks priority ties on specificity, not insertion order', () => {
    const specific = rule({ matcherValue: 'nth st cafe', categorySlug: 'dining', priority: 100 });
    const general = rule({ matcherValue: 'cafe', categorySlug: 'shopping', priority: 100 });
    expect(classify(txn(), [general, specific]).categorySlug).toBe('dining');
    expect(classify(txn(), [specific, general]).categorySlug).toBe('dining');
  });

  it('fixes the real-world case that motivated description matching', () => {
    // 79 of this owner's transactions are cafés at work, arriving as raw VISA
    // strings with no merchant name and Plaid category OTHER.
    const cafes = [
      'VISA DDA PUR AP 494300 NTH ST CAFE SANTA CLARA CA',
      'VISA DDA PUR AP 494300 NVIDIANTHSTCAFE * SANTA CLARA',
      'VISA DDA PUR AP 494300 VOYAGER CAFE SANTA CLARA CA',
      'VISA DDA PUR AP 494300 DON S CAFE SANTA CLARA CA',
    ];
    const cafeRule = rule({ matcherValue: 'cafe', categorySlug: 'dining' });
    for (const description of cafes) {
      const result = classify(txn({ originalDescription: description }), [cafeRule]);
      expect(result.categorySlug).toBe('dining');
      expect(result.source).toBe('rule');
    }
  });
});

describe('statement padding does not defeat a rule', () => {
  const rule = (value: string) => ({
    matcherType: 'description_contains' as const,
    matcherValue: value,
    categorySlug: 'dining',
    priority: 100,
  });
  const txn = (originalDescription: string) => ({
    merchantName: null,
    originalDescription,
    providerCategoryPrimary: null,
    providerCategoryDetailed: null,
  });

  it('matches across the column padding banks insert', () => {
    // The real row: "VISA DDA PUR AP 449215 UBER   EATS  HELP UBER COM".
    expect(ruleMatches(rule('UBER EATS'), txn('VISA DDA PUR AP 449215 UBER   EATS  HELP'))).toBe(
      true,
    );
    expect(ruleMatches(rule('H M 0'), txn('VISA DDA PUR AP 1 H  M  0104PITTSBURGH'))).toBe(true);
  });

  it('still refuses a merchant that merely looks similar', () => {
    expect(ruleMatches(rule('UBER EATS'), txn('UBER TRIP HELP'))).toBe(false);
  });

  it('tolerates padding in the rule as well as the row', () => {
    expect(ruleMatches(rule('UBER   EATS'), txn('UBER EATS HELP'))).toBe(true);
  });
});

describe('payments to yourself', () => {
  const zelle = {
    merchantName: null,
    originalDescription: 'Zelle payment to Alex Morgan JPM99b3kx2',
    providerCategoryPrimary: 'TRANSFER_OUT',
    providerCategoryDetailed: 'TRANSFER_OUT_ACCOUNT_TRANSFER',
  };

  it('are transfers when the name is the owner’s', () => {
    expect(classify(zelle, [], null, ['Alex Morgan'])).toEqual({ categorySlug: 'transfer', source: 'transfer' });
  });

  it('count as spending when the payment is to someone else', () => {
    const friend = { ...zelle, originalDescription: 'Zelle payment to Jamie Chen JPM99c', amount: -6000n };
    expect(classify(friend, [], null, ['Alex Morgan'])).toEqual({ categorySlug: 'other_spending', source: 'provider' });
    const venmo = { ...friend, originalDescription: 'VENMO PAYMENT 1043227', merchantName: 'Venmo' };
    expect(classify(venmo, [], null, ['Alex Morgan']).categorySlug).toBe('other_spending');
  });

  it('leave money from someone else for the owner to place', () => {
    // A friend paying you back is not income, and guessing would inflate it.
    const fromFriend = {
      ...zelle,
      originalDescription: 'Zelle payment from Jamie Chen WFCT0Q9',
      providerCategoryPrimary: 'TRANSFER_IN',
      providerCategoryDetailed: 'TRANSFER_IN_ACCOUNT_TRANSFER',
      amount: 4500n,
    };
    expect(classify(fromFriend, [], null, ['Alex Morgan']).categorySlug).toBe('uncategorized');
  });

  it('keep the bank’s category when it has a real one', () => {
    const rent = {
      ...zelle,
      originalDescription: 'ZELLE RENT 11 BEDFORD ST MGMT',
      providerCategoryPrimary: 'RENT_AND_UTILITIES',
      providerCategoryDetailed: 'RENT_AND_UTILITIES_RENT',
      amount: -215000n,
    };
    expect(classify(rent, [], null, ['Alex Morgan']).categorySlug).toBe('bills_utilities');
  });

  it('wait until the owner’s name is known', () => {
    // Without it, a Zelle to yourself would be counted as spending.
    const friend = { ...zelle, originalDescription: 'Zelle payment to Jamie Chen JPM99c', amount: -6000n };
    expect(classify(friend, [], null, []).categorySlug).toBe('uncategorized');
  });

  it('do not guess at an outflow without a payment app', () => {
    const unknown = { ...zelle, originalDescription: 'ONLINE TRANSFER 88123', amount: -6000n };
    expect(classify(unknown, [], null, ['Alex Morgan']).categorySlug).toBe('uncategorized');
  });

  it('yield to a rule and to the owner’s own choice', () => {
    const rule = { matcherType: 'description_contains', matcherValue: 'zelle', categorySlug: 'bills_utilities', priority: 1 };
    expect(classify(zelle, [rule], null, ['Alex Morgan']).categorySlug).toBe('bills_utilities');
    expect(classify(zelle, [], 'dining', ['Alex Morgan']).categorySlug).toBe('dining');
  });
});

describe('cash', () => {
  const atm = {
    merchantName: null,
    originalDescription: 'ATM WITHDRAWAL 0921 BLEECKER ST',
    providerCategoryPrimary: 'TRANSFER_OUT',
    providerCategoryDetailed: 'TRANSFER_OUT_WITHDRAWAL',
    amount: -12000n,
  };

  it('taken from an ATM is spending, as cash', () => {
    expect(classify(atm, []).categorySlug).toBe('cash');
  });

  it('is not what an ATM fee is', () => {
    expect(classify({ ...atm, originalDescription: 'ATM FEE NON-NETWORK', amount: -300n }, []).categorySlug).toBe(
      'uncategorized',
    );
  });

  it('is not a deposit returned, or a transfer between accounts', () => {
    for (const line of ['ATM CHECK DEPOSIT RETURN', 'ATM TRANSFER TO CHK 4411', 'ATM WITHDRAWAL REVERSAL FEE']) {
      expect(classify({ ...atm, originalDescription: line }, []).categorySlug).toBe('uncategorized');
    }
    expect(classify({ ...atm, originalDescription: 'CASH WITHDRAWAL BRANCH 0042' }, []).categorySlug).toBe('cash');
    expect(classify({ ...atm, originalDescription: 'ATM W/D 0921 BLEECKER' }, []).categorySlug).toBe('cash');
  });

  it('is not a deposit made at an ATM', () => {
    expect(classify({ ...atm, originalDescription: 'ATM DEPOSIT 0921', amount: 50000n }, []).categorySlug).toBe(
      'uncategorized',
    );
  });
});
