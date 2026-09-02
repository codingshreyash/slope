import { describe, expect, it } from 'vitest';
import {
  PROJECTION_MIN_DAY,
  PROJECTION_MIN_MONTHS,
  completeMonths,
  daysInMonth,
  median,
  monthKeyOf,
  monthlyTotals,
  projectMonthEnd,
  typicalSpending,
  type DatedTransaction,
  type MonthKey,
  type MonthTotals,
} from '../monthly';

let seq = 0;
const t = (date: string, amount: bigint, o: Partial<DatedTransaction> = {}): DatedTransaction => ({
  id: `t${++seq}`,
  date,
  amount,
  currency: 'USD',
  categoryKind: 'spending',
  excludedFromSpending: false,
  ...o,
});

const usd = (minor: bigint) => ({ minor, currency: 'USD' });

describe('grouping by month', () => {
  it('totals each month separately', () => {
    const result = monthlyTotals(
      [
        t('2026-07-05', -10000n),
        t('2026-07-20', -5000n),
        t('2026-08-01', -2000n),
        t('2026-08-15', 500000n, { categoryKind: 'income' }),
      ],
      'USD',
    );

    expect(result.map((m) => m.month)).toEqual(['2026-07', '2026-08']);
    expect(result[0].spending.minor).toBe(15000n);
    expect(result[1].spending.minor).toBe(2000n);
    expect(result[1].income.minor).toBe(500000n);
  });

  it('carries the exclusion and transfer rules into every month', () => {
    const result = monthlyTotals(
      [
        t('2026-07-05', -10000n),
        t('2026-07-06', -99999n, { excludedFromSpending: true }),
        t('2026-07-07', -100000n, { categoryKind: 'transfer' }),
        t('2026-07-08', 70000n, { categoryKind: 'uncategorized' }),
      ],
      'USD',
    );

    expect(result[0].spending.minor).toBe(10000n);
    expect(result[0].income.minor).toBe(0n);
    expect(result[0].uncategorizedIn.minor).toBe(70000n);
  });

  it('knows month keys and lengths', () => {
    expect(monthKeyOf('2026-09-01')).toBe('2026-09');
    expect(daysInMonth('2026-02')).toBe(28);
    expect(daysInMonth('2028-02')).toBe(29);
    expect(daysInMonth('2026-09')).toBe(30);
    expect(daysInMonth('2026-12')).toBe(31);
  });
});

describe('which months are complete', () => {
  const months: MonthKey[] = ['2026-06', '2026-07', '2026-08', '2026-09'];

  it('excludes the current month and any month data starts inside', () => {
    // This deployment exactly: history begins 2026-06-08, so June is partial.
    expect(completeMonths(months, '2026-06-08', '2026-09-01')).toEqual(['2026-07', '2026-08']);
  });

  it('includes the first month when data covers it from day one', () => {
    expect(completeMonths(months, '2026-06-01', '2026-09-01')).toEqual([
      '2026-06',
      '2026-07',
      '2026-08',
    ]);
  });

  it('never counts the current month, even on its last day', () => {
    expect(completeMonths(months, '2026-06-01', '2026-09-30')).not.toContain('2026-09');
  });
});

describe('typical spending refuses to guess (spec §8)', () => {
  const month = (m: MonthKey, spending: bigint): MonthTotals => ({
    month: m,
    income: usd(0n),
    spending: usd(spending),
    net: usd(-spending),
    excludedCount: 0,
    transferCount: 0,
    reimbursementIn: usd(0n),
    reimbursementOut: usd(0n),
    uncategorizedIn: usd(0n),
    uncategorizedOut: usd(0n),
  });

  it('declines with fewer than six complete months', () => {
    // A two-month median presented as "typical" is a claim about a year
    // nobody measured.
    const result = typicalSpending(
      [month('2026-07', 300000n), month('2026-08', 400000n)],
      ['2026-07', '2026-08'],
      'USD',
    );
    expect(result.status).toBe('unavailable');
    if (result.status !== 'unavailable') return;
    expect(result.monthsAvailable).toBe(2);
    expect(result.monthsRequired).toBe(6);
  });

  it('takes the median of the last six complete months', () => {
    const months = [
      month('2026-01', 100000n),
      month('2026-02', 200000n),
      month('2026-03', 300000n),
      month('2026-04', 400000n),
      month('2026-05', 500000n),
      month('2026-06', 600000n),
    ];
    const result = typicalSpending(
      months,
      months.map((m) => m.month),
      'USD',
    );
    expect(result.status).toBe('ok');
    if (result.status !== 'ok') return;
    // Median of an even count: the middle two averaged.
    expect(result.typical.minor).toBe(350000n);
    expect(result.monthsUsed).toBe(6);
  });

  it('ignores incomplete months even when they are present', () => {
    const months = [
      month('2026-06', 50n), // partial, must not drag the baseline down
      month('2026-07', 300000n),
    ];
    const result = typicalSpending(months, ['2026-07'], 'USD', 1);
    expect(result.status).toBe('ok');
    if (result.status !== 'ok') return;
    expect(result.typical.minor).toBe(300000n);
  });

  it('resists a single outlier month, which is why median beats mean', () => {
    const months = [
      month('2026-01', 300000n),
      month('2026-02', 310000n),
      month('2026-03', 305000n),
      month('2026-04', 295000n),
      month('2026-05', 300000n),
      month('2026-06', 5000000n), // a holiday
    ];
    const result = typicalSpending(
      months,
      months.map((m) => m.month),
      'USD',
    );
    expect(result.status).toBe('ok');
    if (result.status !== 'ok') return;
    // Mean would be ~$11,850. The median stays where ordinary months live.
    expect(result.typical.minor).toBe(302500n);
  });
});

describe('median', () => {
  it('handles odd and even counts exactly', () => {
    expect(median([usd(100n), usd(300n), usd(200n)], 'USD').minor).toBe(200n);
    expect(median([usd(100n), usd(200n)], 'USD').minor).toBe(150n);
    expect(median([usd(101n), usd(200n)], 'USD').minor).toBe(151n); // 150.5 rounds away from zero
    expect(median([], 'USD').minor).toBe(0n);
  });
});

describe('month-end projection refuses to guess (spec §8)', () => {
  const daily = (entries: [number, bigint][]) => new Map(entries);

  const threeMonths = new Map<MonthKey, Map<number, bigint>>([
    ['2026-05', daily([[1, 200000n], [15, 100000n], [28, 100000n]])],
    ['2026-06', daily([[2, 180000n], [16, 120000n], [27, 100000n]])],
    ['2026-07', daily([[1, 220000n], [14, 90000n], [29, 90000n]])],
  ]);

  it('declines with too few complete months', () => {
    const result = projectMonthEnd({
      monthToDateSpending: usd(100000n),
      today: '2026-09-15',
      monthly: [],
      complete: ['2026-07', '2026-08'],
      dailyByMonth: new Map(),
      currency: 'USD',
    });
    expect(result.status).toBe('unavailable');
    if (result.status !== 'unavailable') return;
    expect(result.reason).toContain(String(PROJECTION_MIN_MONTHS));
  });

  it('declines early in the month, when one purchase would become a habit', () => {
    const result = projectMonthEnd({
      monthToDateSpending: usd(1209n),
      today: '2026-09-01',
      monthly: [],
      complete: ['2026-05', '2026-06', '2026-07'],
      dailyByMonth: threeMonths,
      currency: 'USD',
    });
    expect(result.status).toBe('unavailable');
    if (result.status !== 'unavailable') return;
    expect(result.reason).toMatch(/day 1/);
    expect(PROJECTION_MIN_DAY).toBeGreaterThan(1);
  });

  it('scales by the share usually spent by this day, not by a straight line', () => {
    // By day 15, roughly half of a typical month has been spent here — not
    // 15/30ths of it, which is the naive answer spec §8 warns against.
    const result = projectMonthEnd({
      monthToDateSpending: usd(300000n),
      today: '2026-09-15',
      monthly: [],
      complete: ['2026-05', '2026-06', '2026-07'],
      dailyByMonth: threeMonths,
      currency: 'USD',
    });

    expect(result.status).toBe('ok');
    if (result.status !== 'ok') return;
    // Median share by day 15 is 300000/400000 = 0.75, so $3,000 projects to $4,000.
    expect(result.projected.minor).toBe(400000n);
  });

  it('projects higher when spending is usually back-loaded', () => {
    const backLoaded = new Map<MonthKey, Map<number, bigint>>([
      ['2026-05', daily([[10, 100000n], [25, 300000n]])],
      ['2026-06', daily([[12, 100000n], [26, 300000n]])],
      ['2026-07', daily([[10, 100000n], [27, 300000n]])],
    ]);
    const result = projectMonthEnd({
      monthToDateSpending: usd(100000n),
      today: '2026-09-15',
      monthly: [],
      complete: ['2026-05', '2026-06', '2026-07'],
      dailyByMonth: backLoaded,
      currency: 'USD',
    });

    expect(result.status).toBe('ok');
    if (result.status !== 'ok') return;
    // Median share by day 15 is 0.25, so $1,000 projects to $4,000.
    expect(result.projected.minor).toBe(400000n);
  });

  it('declines when nothing has typically been spent by this day', () => {
    const lateOnly = new Map<MonthKey, Map<number, bigint>>([
      ['2026-05', daily([[28, 400000n]])],
      ['2026-06', daily([[28, 400000n]])],
      ['2026-07', daily([[28, 400000n]])],
    ]);
    const result = projectMonthEnd({
      monthToDateSpending: usd(0n),
      today: '2026-09-10',
      monthly: [],
      complete: ['2026-05', '2026-06', '2026-07'],
      dailyByMonth: lateOnly,
      currency: 'USD',
    });
    expect(result.status).toBe('unavailable');
  });
});
