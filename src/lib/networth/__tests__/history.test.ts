import { describe, expect, it } from 'vitest';
import {
  accountHistoryWindow,
  canDeriveHistory,
  deriveBalanceHistory,
  netWorthWindow,
  type AccountHistoryInput,
} from '../history';

describe('back-computing a balance', () => {
  it('walks a known balance backwards through its transactions', () => {
    // $656.80 today; yesterday there was a -$100 charge and a +$50 credit,
    // so the day before closed at $706.80.
    const points = deriveBalanceHistory({
      currentBalance: 65680n,
      asOf: '2026-03-14',
      from: '2026-03-12',
      transactions: [
        { date: '2026-03-14', amount: -10000n },
        { date: '2026-03-14', amount: 5000n },
      ],
    });

    expect(points).toEqual([
      { date: '2026-03-12', balance: 70680n },
      { date: '2026-03-13', balance: 70680n },
      { date: '2026-03-14', balance: 65680n },
    ]);
  });

  it('walks a credit card backwards as an amount owed, not an asset', () => {
    // $1,284.31 owed today. Today brought a $50 purchase (Slope: -50, money
    // out of the card) and yesterday a $500 payment (Slope: +500, into it).
    // Before the purchase, $1,234.31 was owed; before the payment, $1,734.31.
    const points = deriveBalanceHistory({
      currentBalance: 128431n,
      asOf: '2026-03-14',
      from: '2026-03-12',
      balanceIs: 'owed',
      transactions: [
        { date: '2026-03-14', amount: -5000n },
        { date: '2026-03-13', amount: 50000n },
      ],
    });

    expect(points).toEqual([
      { date: '2026-03-12', balance: 173431n },
      { date: '2026-03-13', balance: 123431n },
      { date: '2026-03-14', balance: 128431n },
    ]);
  });

  it('includes a day’s own activity in that day’s closing balance', () => {
    const points = deriveBalanceHistory({
      currentBalance: 1000n,
      asOf: '2026-03-14',
      from: '2026-03-13',
      transactions: [{ date: '2026-03-14', amount: -400n }],
    });
    expect(points[0]).toEqual({ date: '2026-03-13', balance: 1400n });
    expect(points[1]).toEqual({ date: '2026-03-14', balance: 1000n });
  });

  it('ignores transactions after the observation date', () => {
    // Nothing later can affect a balance already measured.
    const points = deriveBalanceHistory({
      currentBalance: 1000n,
      asOf: '2026-03-14',
      from: '2026-03-14',
      transactions: [{ date: '2026-03-20', amount: -99999n }],
    });
    expect(points).toEqual([{ date: '2026-03-14', balance: 1000n }]);
  });

  it('reproduces the current balance at the end of the walk', () => {
    const transactions = [
      { date: '2026-03-02', amount: -1234n },
      { date: '2026-03-05', amount: 250000n },
      { date: '2026-03-05', amount: -9900n },
      { date: '2026-03-11', amount: -45678n },
    ];
    const points = deriveBalanceHistory({
      currentBalance: 500000n,
      asOf: '2026-03-14',
      from: '2026-03-01',
      transactions,
    });

    expect(points).toHaveLength(14);
    expect(points.at(-1)).toEqual({ date: '2026-03-14', balance: 500000n });

    // Walking forward from the derived start reproduces the observed balance.
    const opening = points[0].balance;
    const net = transactions
      .filter((t) => t.date > '2026-03-01')
      .reduce((acc, t) => acc + t.amount, 0n);
    expect(opening + net).toBe(500000n);
  });

  it('handles a day with no activity', () => {
    const points = deriveBalanceHistory({
      currentBalance: 100n,
      asOf: '2026-03-14',
      from: '2026-03-10',
      transactions: [],
    });
    expect(points.every((p) => p.balance === 100n)).toBe(true);
    expect(points).toHaveLength(5);
  });

  it('returns nothing when the window is inverted', () => {
    expect(
      deriveBalanceHistory({
        currentBalance: 100n,
        asOf: '2026-03-10',
        from: '2026-03-14',
        transactions: [],
      }),
    ).toEqual([]);
  });
});

describe('which accounts can be reconstructed at all', () => {
  it('allows depository and credit', () => {
    expect(canDeriveHistory('depository')).toBe(true);
    expect(canDeriveHistory('credit')).toBe(true);
  });

  it('refuses investment accounts', () => {
    // A market rally is not a deposit. Back-computing here would draw a flat
    // line through a year of gains and present it as fact.
    expect(canDeriveHistory('investment')).toBe(false);
    expect(canDeriveHistory('brokerage')).toBe(false);
    expect(canDeriveHistory('loan')).toBe(false);
  });
});

describe('how far back one account goes', () => {
  const account = (o: Partial<AccountHistoryInput> = {}): AccountHistoryInput => ({
    accountId: 'a',
    name: 'Checking',
    type: 'depository',
    earliestTransactionDate: '2026-06-08',
    earliestObservedDate: '2026-09-01',
    ...o,
  });

  it('starts a derivable account at its earliest transaction', () => {
    expect(accountHistoryWindow(account())).toMatchObject({
      validFrom: '2026-06-08',
      basis: 'transactions',
    });
  });

  it('starts an investment account at its first observed balance', () => {
    // Not at its earliest transaction: contributions do not explain market moves.
    expect(
      accountHistoryWindow(account({ type: 'investment', earliestTransactionDate: '2020-01-01' })),
    ).toMatchObject({ validFrom: '2026-09-01', basis: 'observed' });
  });

  it('has no window when nothing has been measured or recorded', () => {
    expect(
      accountHistoryWindow(
        account({ earliestTransactionDate: null, earliestObservedDate: null }),
      ),
    ).toMatchObject({ validFrom: null, basis: 'none' });
  });
});

describe('how far back NET WORTH goes (spec §6)', () => {
  const a = (o: Partial<AccountHistoryInput>): AccountHistoryInput => ({
    accountId: o.accountId ?? 'x',
    name: o.name ?? 'Account',
    type: o.type ?? 'depository',
    earliestTransactionDate: o.earliestTransactionDate ?? null,
    earliestObservedDate: o.earliestObservedDate ?? null,
  });

  it('takes the LATEST start across accounts, not the earliest', () => {
    // On a date where one account's balance is unknown, the sum is unknown.
    // Extending the chart would draw a line wrong by that account's balance.
    const result = netWorthWindow([
      a({ accountId: '1', name: 'Old Checking', earliestTransactionDate: '2024-03-01' }),
      a({ accountId: '2', name: 'New Savings', earliestTransactionDate: '2026-06-08' }),
    ]);
    expect(result.validFrom).toBe('2026-06-08');
    expect(result.limitedBy).toBe('New Savings');
  });

  it('shortens the whole chart when one account cannot be reconstructed', () => {
    const result = netWorthWindow([
      a({ accountId: '1', name: 'Checking', earliestTransactionDate: '2024-03-01' }),
      a({ accountId: '2', name: 'Mystery', type: 'investment' }),
    ]);
    expect(result.validFrom).toBeNull();
    expect(result.limitedBy).toBe('Mystery');
  });

  it('reports every account’s own window alongside the answer', () => {
    const result = netWorthWindow([
      a({ accountId: '1', name: 'Checking', earliestTransactionDate: '2024-03-01' }),
      a({ accountId: '2', name: '401k', type: 'investment', earliestObservedDate: '2026-09-01' }),
    ]);
    expect(result.validFrom).toBe('2026-09-01');
    expect(result.perAccount).toHaveLength(2);
    expect(result.perAccount.map((w) => w.basis)).toEqual(['transactions', 'observed']);
  });

  it('has no window with no accounts', () => {
    expect(netWorthWindow([])).toMatchObject({ validFrom: null, limitedBy: null });
  });

  it('matches this deployment: one TD account from 2026-06-08', () => {
    const result = netWorthWindow([
      a({ accountId: 'td', name: 'TD CONVENIENCE CHECKING', earliestTransactionDate: '2026-06-08' }),
    ]);
    expect(result.validFrom).toBe('2026-06-08');
  });
});
