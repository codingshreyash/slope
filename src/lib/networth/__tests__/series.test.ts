import { describe, expect, it } from 'vitest';
import {
  netWorthSeries,
  periodChange,
  rangeStart,
  selectableRanges,
  type AccountBalanceHistory,
} from '../series';
import { CurrencyMismatchError } from '@/lib/money';

const history = (
  name: string,
  role: 'asset' | 'liability',
  entries: [string, bigint][],
): AccountBalanceHistory => ({
  accountId: name,
  name,
  role,
  currency: 'USD',
  balances: new Map(entries),
});

describe('building the series', () => {
  it('sums accounts on each date', () => {
    const series = netWorthSeries(
      [
        history('Checking', 'asset', [
          ['2026-03-01', 10000n],
          ['2026-03-02', 12000n],
        ]),
        history('Savings', 'asset', [
          ['2026-03-01', 50000n],
          ['2026-03-02', 50000n],
        ]),
      ],
      { from: '2026-03-01', to: '2026-03-02' },
    );

    expect(series.points).toEqual([
      { date: '2026-03-01', value: 60000n },
      { date: '2026-03-02', value: 62000n },
    ]);
  });

  it('subtracts liabilities', () => {
    const series = netWorthSeries(
      [
        history('Checking', 'asset', [['2026-03-01', 100000n]]),
        history('Card', 'liability', [['2026-03-01', 30000n]]),
      ],
      { from: '2026-03-01', to: '2026-03-01' },
    );
    expect(series.points[0].value).toBe(70000n);
  });

  it('omits a date where any account is unknown, rather than inventing it', () => {
    // Treating the missing account as zero would draw a line wrong by exactly
    // that account's balance.
    const series = netWorthSeries(
      [
        history('Checking', 'asset', [
          ['2026-03-01', 10000n],
          ['2026-03-02', 10000n],
          ['2026-03-03', 10000n],
        ]),
        history('Brokerage', 'asset', [
          ['2026-03-01', 500000n],
          ['2026-03-03', 520000n],
        ]),
      ],
      { from: '2026-03-01', to: '2026-03-03' },
    );

    expect(series.points.map((p) => p.date)).toEqual(['2026-03-01', '2026-03-03']);
  });

  it('starts at the LATEST account start, not the earliest (spec §6)', () => {
    const series = netWorthSeries(
      [
        history('Old Checking', 'asset', [
          ['2026-01-01', 10000n],
          ['2026-06-01', 10000n],
        ]),
        history('New Brokerage', 'asset', [['2026-06-01', 500000n]]),
      ],
      { from: '2026-01-01', to: '2026-06-01' },
    );

    expect(series.validFrom).toBe('2026-06-01');
    expect(series.limitingAccounts).toEqual(['New Brokerage']);
    expect(series.points).toHaveLength(1);
  });

  it('reproduces this deployment: one point, limited by an investment account', () => {
    // Two checking accounts derivable to June, three investment accounts with
    // only today's snapshot. The honest chart is a single point.
    const series = netWorthSeries(
      [
        history('TD Checking', 'asset', [
          ['2026-06-08', 65680n],
          ['2026-09-01', 65680n],
        ]),
        history('Capital One Checking', 'asset', [
          ['2026-06-08', 1828033n],
          ['2026-09-01', 1828033n],
        ]),
        history('Roth IRA', 'asset', [['2026-09-01', 8188389n]]),
      ],
      { from: '2026-01-01', to: '2026-09-01' },
    );

    expect(series.points).toHaveLength(1);
    expect(series.validFrom).toBe('2026-09-01');
    expect(series.limitingAccounts).toEqual(['Roth IRA']);
  });

  it('names EVERY account tied at the latest start, not an arbitrary one', () => {
    // All three of this deployment's investment accounts began the same day.
    // Blaming one of them reads as though removing it would help; it would not.
    const series = netWorthSeries(
      [
        history('TD Checking', 'asset', [
          ['2026-06-08', 65680n],
          ['2026-09-01', 65680n],
        ]),
        history('Equity Awards', 'asset', [['2026-09-01', 652440n]]),
        history('Roth IRA', 'asset', [['2026-09-01', 8188389n]]),
        history('Brokerage', 'asset', [['2026-09-01', 5955164n]]),
      ],
      { from: '2026-01-01', to: '2026-09-01' },
    );

    expect(series.limitingAccounts).toEqual(['Brokerage', 'Equity Awards', 'Roth IRA']);
  });

  it('returns nothing when an account has no history at all', () => {
    const series = netWorthSeries(
      [
        history('Checking', 'asset', [['2026-03-01', 10000n]]),
        history('Mystery', 'asset', []),
      ],
      { from: '2026-03-01', to: '2026-03-01' },
    );
    expect(series.points).toEqual([]);
    expect(series.limitingAccounts).toEqual(['Mystery']);
  });

  it('clips to the requested range', () => {
    const series = netWorthSeries(
      [
        history('Checking', 'asset', [
          ['2026-03-01', 1n],
          ['2026-03-02', 2n],
          ['2026-03-03', 3n],
        ]),
      ],
      { from: '2026-03-02', to: '2026-03-03' },
    );
    expect(series.points.map((p) => p.date)).toEqual(['2026-03-02', '2026-03-03']);
  });

  it('handles no accounts', () => {
    expect(netWorthSeries([], { from: '2026-03-01', to: '2026-03-02' }).points).toEqual([]);
  });

  it('refuses to mix currencies', () => {
    const usd = history('US', 'asset', [['2026-03-01', 1n]]);
    const gbp = { ...history('UK', 'asset', [['2026-03-01', 1n]]), currency: 'GBP' };
    expect(() => netWorthSeries([usd, gbp], { from: '2026-03-01', to: '2026-03-01' })).toThrow(
      CurrencyMismatchError,
    );
  });
});

describe('period change', () => {
  it('reports absolute and fractional change', () => {
    const change = periodChange([
      { date: '2026-01-01', value: 100000n },
      { date: '2026-06-01', value: 125000n },
    ]);
    expect(change?.absolute).toBe(25000n);
    expect(change?.fraction).toBeCloseTo(0.25, 6);
  });

  it('handles a decline', () => {
    const change = periodChange([
      { date: '2026-01-01', value: 100000n },
      { date: '2026-06-01', value: 80000n },
    ]);
    expect(change?.absolute).toBe(-20000n);
    expect(change?.fraction).toBeCloseTo(-0.2, 6);
  });

  it('refuses to report a change from a single point', () => {
    // Showing 0% on day one is a claim about yesterday that cannot be made.
    expect(periodChange([{ date: '2026-09-01', value: 16689706n }])).toBeNull();
    expect(periodChange([])).toBeNull();
  });

  it('gives no percentage when the period starts at zero', () => {
    const change = periodChange([
      { date: '2026-01-01', value: 0n },
      { date: '2026-06-01', value: 50000n },
    ]);
    expect(change?.absolute).toBe(50000n);
    expect(change?.fraction).toBeNull();
  });

  it('measures a percentage against the magnitude when starting negative', () => {
    // From -$1,000 to -$500 is an improvement of $500, i.e. +50%, not -50%.
    const change = periodChange([
      { date: '2026-01-01', value: -100000n },
      { date: '2026-06-01', value: -50000n },
    ]);
    expect(change?.absolute).toBe(50000n);
    expect(change?.fraction).toBeCloseTo(0.5, 6);
  });

  it('survives values beyond Number.MAX_SAFE_INTEGER for the absolute figure', () => {
    const change = periodChange([
      { date: '2026-01-01', value: 9007199254740993n },
      { date: '2026-06-01', value: 9007199254740995n },
    ]);
    expect(change?.absolute).toBe(2n);
  });
});

describe('ranges', () => {
  it('computes each start relative to today', () => {
    expect(rangeStart('1M', '2026-09-01')).toBe('2026-08-02');
    expect(rangeStart('3M', '2026-09-01')).toBe('2026-06-02');
    expect(rangeStart('6M', '2026-09-01')).toBe('2026-03-03');
    expect(rangeStart('1Y', '2026-09-01')).toBe('2025-09-01');
    expect(rangeStart('YTD', '2026-09-01')).toBe('2026-01-01');
    expect(rangeStart('ALL', '2026-09-01')).toBeNull();
  });

  it('anchors YTD to the calendar year, not 365 days', () => {
    expect(rangeStart('YTD', '2026-01-03')).toBe('2026-01-01');
    expect(rangeStart('YTD', '2026-12-31')).toBe('2026-01-01');
  });
});

describe('a range label must not outrun the history behind it', () => {
  /*
   * The production case: two observed days, and the hero read "YTD −$829.90".
   * The arithmetic was right and the label was not — a one-day move presented
   * as a year. Slope shows the dates it actually covered instead.
   */
  const today = '2026-09-02';

  it('YTD is not covered by a series that starts in September', () => {
    const start = rangeStart('YTD', today);
    expect(start).toBe('2026-01-01');
    expect('2026-09-01' <= (start as string)).toBe(false);
  });

  it('a range is covered when the history reaches its start', () => {
    const start = rangeStart('1M', today) as string;
    expect('2026-07-01' <= start).toBe(true);
  });

  it('ALL is always covered, having no start to fall short of', () => {
    expect(rangeStart('ALL', today)).toBeNull();
  });
});

describe('only ranges that change the picture are offered', () => {
  const today = '2026-09-03';

  it('offers nothing but ALL when there are three days of history', () => {
    // The production case: every button drew the same two points, and the
    // reader had no way to know pressing them could not work.
    expect(selectableRanges('2026-09-01', today)).toEqual(['ALL']);
  });

  it('offers 1M once a month has accumulated, but not 3M', () => {
    expect(selectableRanges('2026-07-20', today)).toEqual(['1M', 'ALL']);
  });

  it('offers everything with two years behind it', () => {
    expect(selectableRanges('2024-09-03', today)).toEqual([
      '1M',
      '3M',
      '6M',
      'YTD',
      '1Y',
      'ALL',
    ]);
  });

  it('offers only ALL when there is no history at all', () => {
    expect(selectableRanges(null, today)).toEqual(['ALL']);
  });

  it('excludes a range starting exactly on the first observed day', () => {
    // That range holds the whole history, so it is ALL under another name.
    const start = rangeStart('1M', today) as string;
    expect(selectableRanges(start, today)).toEqual(['ALL']);
  });
});

describe('a range must contain data, not merely begin after it', () => {
  /*
   * A sync lapsed: the newest observation was 2 September and the app was
   * opened on 3 October. 1M starts 3 September — after the first day, so it
   * passed the old test — but after the last one too, so it drew nothing.
   */
  it('drops a range that begins after the newest observation', () => {
    // Data runs 8 Jun – 2 Sep, opened 3 Oct. 1M starts 3 Sep and holds
    // nothing; 3M starts 4 Jul and holds most of it.
    expect(selectableRanges('2026-06-08', '2026-10-03', '2026-09-02')).toEqual(['3M', 'ALL']);
  });

  it('keeps a range that straddles the data', () => {
    expect(selectableRanges('2026-06-08', '2026-10-03', '2026-10-03')).toContain('1M');
  });

  it('is unchanged when the data runs to today', () => {
    const upToDate = selectableRanges('2024-09-03', '2026-09-03', '2026-09-03');
    expect(upToDate).toEqual(['1M', '3M', '6M', 'YTD', '1Y', 'ALL']);
  });

  it('still drops a range starting on the first observed day', () => {
    expect(selectableRanges('2026-09-03', '2026-10-03', '2026-10-03')).toEqual(['ALL']);
  });
});
