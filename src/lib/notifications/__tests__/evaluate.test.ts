import { describe, expect, it } from 'vitest';
import {
  cashFlowTrajectory,
  isoWeekKey,
  largeTransactions,
  newSubscriptions,
  priceChanges,
  weeklySummary,
  type SubscriptionSnapshot,
  type TransactionSnapshot,
} from '../evaluate';

const usd = (minor: bigint) => ({ minor, currency: 'USD' });

const sub = (o: Partial<SubscriptionSnapshot> = {}): SubscriptionSnapshot => ({
  id: 's1',
  merchant: 'Spotify',
  expectedAmount: 1199n,
  currency: 'USD',
  cadence: 'monthly',
  previousAmount: null,
  ...o,
});

describe('new subscriptions', () => {
  it('announces one Slope had not seen', () => {
    const notes = newSubscriptions([sub({ merchant: 'Figma', expectedAmount: 1500n })], new Set());
    expect(notes).toHaveLength(1);
    expect(notes[0].title).toContain('Figma');
    expect(notes[0].body).toContain('$15.00');
  });

  it('says nothing about one already known', () => {
    expect(newSubscriptions([sub()], new Set(['s1']))).toEqual([]);
  });

  it('keys on the subscription so re-detection is silent', () => {
    expect(newSubscriptions([sub()], new Set())[0].dedupeKey).toBe('new_subscription:s1');
  });
});

describe('price changes', () => {
  it('announces a rise that has settled', () => {
    const notes = priceChanges([sub({ previousAmount: 1099n, expectedAmount: 1199n })]);
    expect(notes).toHaveLength(1);
    expect(notes[0].body).toBe('From $10.99 to $11.99.');
  });

  it('announces a decrease too', () => {
    const notes = priceChanges([sub({ previousAmount: 1599n, expectedAmount: 999n })]);
    expect(notes[0].title).toContain('decreased');
  });

  it('ignores a change too small to matter', () => {
    // A few cents is rounding or a tax tweak, not news.
    expect(priceChanges([sub({ previousAmount: 1099n, expectedAmount: 1119n })])).toEqual([]);
  });

  it('says nothing when the price never moved', () => {
    expect(priceChanges([sub({ previousAmount: null })])).toEqual([]);
  });

  it('keys on both prices, so a later change is still announced', () => {
    const first = priceChanges([sub({ previousAmount: 1099n, expectedAmount: 1199n })])[0];
    const second = priceChanges([sub({ previousAmount: 1199n, expectedAmount: 1399n })])[0];
    expect(first.dedupeKey).not.toBe(second.dedupeKey);
  });
});

describe('unusually large transactions', () => {
  // A typical ledger: lots of small spending, a few larger items.
  const history = [
    ...Array(30).fill(500n),
    ...Array(10).fill(2000n),
    ...Array(5).fill(5000n),
    12000n,
  ] as bigint[];

  const txn = (magnitude: bigint, id = 't1'): TransactionSnapshot => ({
    id,
    date: '2026-09-01',
    magnitude,
    merchant: 'Apple',
    currency: 'USD',
  });

  it('announces a genuine outlier', () => {
    const notes = largeTransactions([txn(84217n)], history);
    expect(notes).toHaveLength(1);
    expect(notes[0].title).toContain('$842.17');
    expect(notes[0].title).toContain('Apple');
  });

  it('stays silent on an ordinary transaction', () => {
    expect(largeTransactions([txn(500n)], history)).toEqual([]);
    expect(largeTransactions([txn(2000n)], history)).toEqual([]);
  });

  it('requires more than just clearing the 95th percentile', () => {
    // The percentile alone flags one transaction in twenty — a weekly false
    // alarm, which is how a notification channel stops being read.
    const justAbovePercentile = 12500n;
    expect(largeTransactions([txn(justAbovePercentile)], history)).toHaveLength(1);

    const flatHistory = Array(50).fill(10000n) as bigint[];
    // Above the percentile but nowhere near 3x the median.
    expect(largeTransactions([txn(10001n)], flatHistory)).toEqual([]);
  });

  it('says nothing when there is too little to compare against', () => {
    // "Unusual" is meaningless without a sense of usual.
    expect(largeTransactions([txn(84217n)], [500n, 600n, 700n])).toEqual([]);
  });

  it('keys on the transaction, so it is announced once', () => {
    expect(largeTransactions([txn(84217n)], history)[0].dedupeKey).toBe('large_transaction:t1');
  });
});

describe('cash-flow trajectory', () => {
  it('warns when spending is well above typical', () => {
    const notes = cashFlowTrajectory({
      month: '2026-09',
      projected: usd(484000n),
      typical: usd(384000n),
    });
    expect(notes).toHaveLength(1);
    expect(notes[0].title).toContain('$4,840.00');
    expect(notes[0].body).toContain('26%');
  });

  it('stays silent on an ordinary month', () => {
    expect(
      cashFlowTrajectory({ month: '2026-09', projected: usd(400000n), typical: usd(384000n) }),
    ).toEqual([]);
  });

  it('stays silent when spending is BELOW typical', () => {
    // Slope does not congratulate. There is no notification for a good month.
    expect(
      cashFlowTrajectory({ month: '2026-09', projected: usd(200000n), typical: usd(384000n) }),
    ).toEqual([]);
  });

  it('says nothing without both a projection and a baseline', () => {
    // Exactly this deployment's position: neither is computable yet.
    expect(cashFlowTrajectory({ month: '2026-09', projected: null, typical: usd(384000n) })).toEqual([]);
    expect(cashFlowTrajectory({ month: '2026-09', projected: usd(999999n), typical: null })).toEqual([]);
  });

  it('is keyed by month, not by day', () => {
    expect(
      cashFlowTrajectory({ month: '2026-09', projected: usd(484000n), typical: usd(384000n) })[0]
        .dedupeKey,
    ).toBe('cash_flow_trajectory:2026-09');
  });
});

describe('weekly summary', () => {
  it('reports what it knows', () => {
    const notes = weeklySummary({
      weekKey: '2026-W36',
      netWorthChange: usd(48100n),
      spent: usd(74200n),
      portfolioChangeFraction: 0.012,
    });
    expect(notes[0].body).toBe('Net worth +$481.00 · Portfolio +1.2% · Spent $742.00');
  });

  it('omits the parts it cannot compute', () => {
    const notes = weeklySummary({
      weekKey: '2026-W36',
      netWorthChange: null,
      spent: usd(74200n),
      portfolioChangeFraction: null,
    });
    expect(notes[0].body).toBe('Spent $742.00');
  });

  it('sends nothing in a week it learned nothing', () => {
    // A summary, not an attendance record.
    expect(
      weeklySummary({
        weekKey: '2026-W36',
        netWorthChange: null,
        spent: null,
        portfolioChangeFraction: null,
      }),
    ).toEqual([]);
  });

  it('is keyed by ISO week', () => {
    expect(isoWeekKey('2026-09-02')).toMatch(/^2026-W\d\d$/);
    expect(isoWeekKey('2026-09-02')).toBe(isoWeekKey('2026-09-04'));
    expect(isoWeekKey('2026-09-02')).not.toBe(isoWeekKey('2026-09-10'));
  });
});

describe('the quiet default', () => {
  it('produces nothing at all from an uneventful state', () => {
    const all = [
      ...newSubscriptions([], new Set()),
      ...priceChanges([]),
      ...largeTransactions([], []),
      ...cashFlowTrajectory({ month: '2026-09', projected: null, typical: null }),
      ...weeklySummary({
        weekKey: '2026-W36',
        netWorthChange: null,
        spent: null,
        portfolioChangeFraction: null,
      }),
    ];
    expect(all).toEqual([]);
  });
});
