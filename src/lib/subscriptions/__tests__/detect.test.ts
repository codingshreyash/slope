import { describe, expect, it } from 'vitest';
import {
  MIN_CHARGES,
  annualCost,
  detectPriceChange,
  detectRecurrence,
  detectWithinMerchant,
  isEligibleCategory,
  monthlyCost,
  nextExpectedDate,
  type Charge,
} from '../detect';

/** Charges every `everyDays`, at a fixed price. */
const series = (start: string, everyDays: number, amount: bigint, count: number): Charge[] =>
  Array.from({ length: count }, (_, i) => ({
    date: new Date(Date.parse(`${start}T00:00:00Z`) + i * everyDays * 86_400_000)
      .toISOString()
      .slice(0, 10),
    amount,
  }));

describe('real subscriptions are found', () => {
  it('detects a monthly streaming charge', () => {
    const result = detectRecurrence(series('2026-03-14', 30, -1099n, 5));
    expect(result.status).toBe('subscription');
    if (result.status !== 'subscription') return;
    expect(result.recurrence.cadence).toBe('monthly');
    expect(result.recurrence.expectedAmount).toBe(1099n);
  });

  it('tolerates real calendar months, which are not 30 days', () => {
    const result = detectRecurrence([
      { date: '2026-01-15', amount: -1599n },
      { date: '2026-02-15', amount: -1599n }, // 31
      { date: '2026-03-15', amount: -1599n }, // 28
      { date: '2026-04-15', amount: -1599n }, // 31
    ]);
    expect(result.status).toBe('subscription');
  });

  it('detects annual and weekly cadences', () => {
    expect(detectRecurrence(series('2024-03-14', 365, -9900n, 3)).status).toBe('subscription');
    expect(detectRecurrence(series('2026-03-01', 7, -500n, 6)).status).toBe('subscription');
  });

  it('survives a price increase within tolerance', () => {
    const result = detectRecurrence([
      { date: '2026-01-05', amount: -1099n },
      { date: '2026-02-05', amount: -1099n },
      { date: '2026-03-05', amount: -1199n },
      { date: '2026-04-05', amount: -1199n },
    ]);
    expect(result.status).toBe('subscription');
  });
});

describe('what must NOT become a subscription (spec §25)', () => {
  it('rejects two similarly priced transactions', () => {
    // The spec's exact wording: irregular merchant purchases must not become
    // subscriptions merely because two similarly priced ones exist.
    const result = detectRecurrence([
      { date: '2026-01-05', amount: -1099n },
      { date: '2026-02-05', amount: -1099n },
    ]);
    expect(result.status).toBe('rejected');
    if (result.status !== 'rejected') return;
    expect(result.reason).toContain(String(MIN_CHARGES));
  });

  it('rejects coffee bought at the same price on irregular days', () => {
    // Straight from this deployment: $2.25 at the same café, eight times.
    // Amount-based detection calls this a subscription. The days do not lie.
    const coffee: Charge[] = [
      { date: '2026-06-09', amount: -225n },
      { date: '2026-06-10', amount: -225n },
      { date: '2026-06-12', amount: -225n },
      { date: '2026-06-17', amount: -225n },
      { date: '2026-06-18', amount: -225n },
      { date: '2026-06-24', amount: -225n },
      { date: '2026-07-01', amount: -225n },
      { date: '2026-07-02', amount: -225n },
    ];
    const result = detectRecurrence(coffee);
    expect(result.status).toBe('rejected');
    if (result.status !== 'rejected') return;
    expect(result.reason).toMatch(/no billing cadence|outside a/i);
  });

  it('rejects a merchant visited roughly monthly but not on a schedule', () => {
    // Median gap looks monthly; the individual gaps do not.
    const result = detectRecurrence([
      { date: '2026-01-03', amount: -4200n },
      { date: '2026-02-01', amount: -4200n },
      { date: '2026-04-20', amount: -4200n },
      { date: '2026-05-19', amount: -4200n },
    ]);
    expect(result.status).toBe('rejected');
    if (result.status !== 'rejected') return;
    expect(result.reason).toMatch(/outside a monthly pattern/i);
  });

  it('rejects a regular schedule with wildly varying amounts', () => {
    const result = detectRecurrence([
      { date: '2026-01-05', amount: -100n },
      { date: '2026-02-05', amount: -1800n },
      { date: '2026-03-05', amount: -350n },
      { date: '2026-04-05', amount: -900n },
    ]);
    expect(result.status).toBe('rejected');
    if (result.status !== 'rejected') return;
    expect(result.reason).toMatch(/vary too much/i);
  });

  it('rejects several charges on the same day', () => {
    const result = detectRecurrence([
      { date: '2026-01-05', amount: -500n },
      { date: '2026-01-05', amount: -500n },
      { date: '2026-01-05', amount: -500n },
    ]);
    expect(result.status).toBe('rejected');
  });

  it('ignores refunds and inflows when judging a series', () => {
    const result = detectRecurrence([
      { date: '2026-01-05', amount: -1099n },
      { date: '2026-01-20', amount: 1099n },
      { date: '2026-02-05', amount: -1099n },
    ]);
    expect(result.status).toBe('rejected'); // only two real charges remain
  });
});

describe('categories that can never be a subscription (spec §11)', () => {
  it('rejects rent, however monthly and fixed it is', () => {
    // $2,166.66 on the same day every month passes every numeric test. It is
    // still not a subscription.
    const rent = detectRecurrence(series('2026-01-15', 30, -216666n, 4));
    expect(rent.status).toBe('subscription'); // numerically, yes
    expect(isEligibleCategory('bills_utilities', 'spending')).toBe(false); // but no
  });

  it('rejects loan payments, utilities and fees', () => {
    expect(isEligibleCategory('loan_payments', 'spending')).toBe(false);
    expect(isEligibleCategory('bills_utilities', 'spending')).toBe(false);
    expect(isEligibleCategory('fees', 'spending')).toBe(false);
  });

  it('rejects transfers, reimbursements and income outright', () => {
    expect(isEligibleCategory('shopping', 'transfer')).toBe(false);
    expect(isEligibleCategory('shopping', 'reimbursement')).toBe(false);
    expect(isEligibleCategory('income', 'income')).toBe(false);
    expect(isEligibleCategory('uncategorized', 'uncategorized')).toBe(false);
  });

  it('rejects food and travel, preferring a miss to a false alarm', () => {
    expect(isEligibleCategory('dining', 'spending')).toBe(false);
    expect(isEligibleCategory('groceries', 'spending')).toBe(false);
    expect(isEligibleCategory('transportation', 'spending')).toBe(false);
  });

  it('allows the categories subscriptions actually land in', () => {
    expect(isEligibleCategory('entertainment', 'spending')).toBe(true);
    expect(isEligibleCategory('other_spending', 'spending')).toBe(true);
    expect(isEligibleCategory('shopping', 'spending')).toBe(true);
  });
});

describe('cost and timing', () => {
  const monthly = detectRecurrence(series('2026-01-05', 30, -1099n, 4));

  it('normalizes cadences to a monthly figure', () => {
    if (monthly.status !== 'subscription') throw new Error('expected a subscription');
    expect(monthlyCost(monthly.recurrence)).toBe(1099n);
    expect(annualCost(monthly.recurrence)).toBe(13188n);
  });

  it('converts an annual plan to its monthly share', () => {
    const annual = detectRecurrence(series('2024-01-05', 365, -12000n, 3));
    if (annual.status !== 'subscription') throw new Error('expected a subscription');
    expect(monthlyCost(annual.recurrence)).toBe(1000n);
  });

  it('predicts the next charge from the observed interval, not the nominal one', () => {
    // A service billing every 28 days must not be predicted as monthly.
    const fourWeekly = detectRecurrence(series('2026-01-01', 28, -1000n, 4));
    if (fourWeekly.status !== 'subscription') throw new Error('expected a subscription');
    expect(fourWeekly.recurrence.intervalDays).toBe(28);
    // Jan 1 → Jan 29 → Feb 26 → Mar 26, so the next is Apr 23 — eight days
    // earlier than a nominal "monthly" prediction would have said.
    expect(fourWeekly.recurrence.lastCharge).toBe('2026-03-26');
    expect(nextExpectedDate(fourWeekly.recurrence)).toBe('2026-04-23');
  });
});

describe('price changes', () => {
  it('detects a rise that has settled', () => {
    const change = detectPriceChange([
      { date: '2026-01-05', amount: -1099n },
      { date: '2026-02-05', amount: -1099n },
      { date: '2026-03-05', amount: -1199n },
      { date: '2026-04-05', amount: -1199n },
    ]);
    expect(change).toEqual({ from: 1099n, to: 1199n, date: '2026-03-05' });
  });

  it('detects a decrease', () => {
    const change = detectPriceChange([
      { date: '2026-01-05', amount: -1599n },
      { date: '2026-02-05', amount: -1599n },
      { date: '2026-03-05', amount: -999n },
      { date: '2026-04-05', amount: -999n },
    ]);
    expect(change?.from).toBe(1599n);
    expect(change?.to).toBe(999n);
  });

  it('expects the new price once a rise has settled, not the historical median', () => {
    // Eight months at $15.49, then three at $17.99. The median of everything
    // is still $15.49, but that is no longer what the next charge will be.
    const charges = [
      ...series('2025-11-07', 30, -1549n, 8),
      ...series('2026-07-05', 30, -1799n, 3),
    ];
    const result = detectRecurrence(charges);
    expect(result.status).toBe('subscription');
    if (result.status !== 'subscription') return;
    expect(result.recurrence.expectedAmount).toBe(1799n);
    expect(monthlyCost(result.recurrence)).toBe(1799n);
  });

  it('ignores a one-off odd amount', () => {
    // A proration or partial refund is not a price change, and announcing one
    // would make the alert untrustworthy.
    expect(
      detectPriceChange([
        { date: '2026-01-05', amount: -1099n },
        { date: '2026-02-05', amount: -1099n },
        { date: '2026-03-05', amount: -550n },
      ]),
    ).toBeNull();
  });

  it('reports nothing when the price never moved', () => {
    expect(detectPriceChange(series('2026-01-05', 30, -1099n, 5))).toBeNull();
  });

  it('needs enough history to tell', () => {
    expect(detectPriceChange([{ date: '2026-01-05', amount: -1099n }])).toBeNull();
  });
});

describe('subscriptions inside a merchant that also sells one-off things', () => {
  // Apple, Amazon and Google bill subscriptions under the same name as their
  // stores, so the merchant's charges as a whole are never regular.
  const icloud = series('2026-01-22', 30, -299n, 8);
  const purchases: Charge[] = [
    { date: '2026-02-03', amount: -8999n },
    { date: '2026-03-17', amount: -1499n },
    { date: '2026-05-09', amount: -12900n },
    { date: '2026-06-30', amount: -499n },
  ];

  it('finds the subscription the store purchases were hiding', () => {
    const all = [...icloud, ...purchases];
    expect(detectRecurrence(all).status).toBe('rejected');
    const found = detectWithinMerchant(all);
    expect(found).toHaveLength(1);
    expect(found[0].recurrence.expectedAmount).toBe(299n);
    expect(found[0].recurrence.cadence).toBe('monthly');
    expect(found[0].charges).toHaveLength(8);
  });

  it('finds two subscriptions from the same merchant at different prices', () => {
    const music = series('2026-01-03', 30, -1099n, 6);
    const found = detectWithinMerchant([...icloud, ...music, ...purchases]);
    expect(found.map((f) => f.recurrence.expectedAmount).sort()).toEqual([1099n, 299n]);
  });

  it('does not call a same-price habit a subscription', () => {
    // The same $4.50 coffee three times a week is a habit, not a commitment.
    const coffee = Array.from({ length: 20 }, (_, i) => ({
      date: new Date(Date.parse('2026-03-02T00:00:00Z') + Math.floor(i * 2.4) * 86_400_000)
        .toISOString()
        .slice(0, 10),
      amount: -450n,
    }));
    expect(detectWithinMerchant(coffee)).toEqual([]);
  });

  it('needs the usual minimum of charges at one price', () => {
    expect(detectWithinMerchant([...series('2026-01-22', 30, -299n, 2), ...purchases])).toEqual([]);
  });
});
