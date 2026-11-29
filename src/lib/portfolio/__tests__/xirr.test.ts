import { describe, expect, it } from 'vitest';
import { investmentReturn, xirr, type DatedCashFlow } from '../xirr';

const flow = (date: string, amount: bigint): DatedCashFlow => ({ date, amount });

/** Present value of the flows at a rate — zero at the true XIRR. */
function npvAt(flows: DatedCashFlow[], rate: number): number {
  const origin = [...flows].sort((a, b) => a.date.localeCompare(b.date))[0].date;
  return flows.reduce((sum, f) => {
    const years =
      (Date.parse(`${f.date}T00:00:00Z`) - Date.parse(`${origin}T00:00:00Z`)) /
      (86_400_000 * 365);
    return sum + Number(f.amount) / (1 + rate) ** years;
  }, 0);
}

describe('the case spec §7 names explicitly', () => {
  it('does NOT report 40% when $50k becomes $70k with $15k contributed', () => {
    // The naive answer — (70000 − 50000) / 50000 — is 40%, and it is wrong:
    // most of the gain is the owner's own money arriving.
    const flows = [
      flow('2026-01-01', -5000000n), // opening value
      flow('2026-07-02', -1500000n), // contribution
      flow('2027-01-01', 7000000n), // closing value
    ];

    const result = xirr(flows);
    expect(result.status).toBe('ok');
    if (result.status !== 'ok') return;

    expect(result.rate).toBeLessThan(0.4);
    expect(result.rate).toBeGreaterThan(0.08);
    expect(result.rate).toBeLessThan(0.09);
    expect(npvAt(flows, result.rate)).toBeCloseTo(0, 4);
  });

  it('reports a $5,000 contribution as no gain at all', () => {
    // Spec §25: "A $5,000 contribution must not appear as a $5,000 gain."
    const gain = investmentReturn({
      startValue: 1000000n,
      endValue: 1500000n,
      contributions: 500000n,
      withdrawals: 0n,
    });
    expect(gain).toBe(0n);
  });

  it('measures a real gain net of contributions', () => {
    const gain = investmentReturn({
      startValue: 5000000n,
      endValue: 7000000n,
      contributions: 1500000n,
      withdrawals: 0n,
    });
    expect(gain).toBe(500000n); // $20,000 of movement, $15,000 of it deposits
  });

  it('adds withdrawals back when measuring the return', () => {
    // Taking $1,000 out does not make performance worse.
    const gain = investmentReturn({
      startValue: 1000000n,
      endValue: 1000000n,
      contributions: 0n,
      withdrawals: 100000n,
    });
    expect(gain).toBe(100000n);
  });
});

describe('known rates', () => {
  it('solves a simple one-year 10% return', () => {
    const result = xirr([flow('2026-01-01', -100000n), flow('2027-01-01', 110000n)]);
    expect(result.status).toBe('ok');
    if (result.status !== 'ok') return;
    expect(result.rate).toBeCloseTo(0.1, 6);
  });

  it('annualizes a half-year return', () => {
    // +10% over roughly half a year annualizes to about 21%.
    const result = xirr([flow('2026-01-01', -100000n), flow('2026-07-02', 110000n)]);
    expect(result.status).toBe('ok');
    if (result.status !== 'ok') return;
    expect(result.rate).toBeGreaterThan(0.2);
    expect(result.rate).toBeLessThan(0.22);
  });

  it('solves a loss', () => {
    const result = xirr([flow('2026-01-01', -100000n), flow('2027-01-01', 80000n)]);
    expect(result.status).toBe('ok');
    if (result.status !== 'ok') return;
    expect(result.rate).toBeCloseTo(-0.2, 6);
  });

  it('handles a near-total loss without diverging', () => {
    const result = xirr([flow('2026-01-01', -100000n), flow('2027-01-01', 100n)]);
    expect(result.status).toBe('ok');
    if (result.status !== 'ok') return;
    expect(result.rate).toBeLessThan(-0.98);
  });

  it('handles an extraordinary gain', () => {
    const result = xirr([flow('2026-01-01', -10000n), flow('2027-01-01', 1000000n)]);
    expect(result.status).toBe('ok');
    if (result.status !== 'ok') return;
    expect(result.rate).toBeCloseTo(99, 2);
  });

  it('is unaffected by the order flows are given in', () => {
    const flows = [
      flow('2026-07-02', -1500000n),
      flow('2027-01-01', 7000000n),
      flow('2026-01-01', -5000000n),
    ];
    const forward = xirr(flows);
    const reversed = xirr([...flows].reverse());
    expect(forward.status).toBe('ok');
    if (forward.status !== 'ok' || reversed.status !== 'ok') return;
    expect(reversed.rate).toBeCloseTo(forward.rate, 9);
  });

  it('handles many irregular flows', () => {
    const flows = [
      flow('2024-09-25', -1000000n),
      flow('2024-11-01', -50000n),
      flow('2025-02-14', -75000n),
      flow('2025-06-30', 20000n),
      flow('2025-09-25', -50000n),
      flow('2026-03-01', -100000n),
      flow('2026-09-01', 1450000n),
    ];
    const result = xirr(flows);
    expect(result.status).toBe('ok');
    if (result.status !== 'ok') return;
    expect(npvAt(flows, result.rate)).toBeCloseTo(0, 3);
  });
});

describe('declining rather than inventing a rate', () => {
  it('needs at least two flows', () => {
    expect(xirr([]).status).toBe('unavailable');
    expect(xirr([flow('2026-01-01', -100000n)]).status).toBe('unavailable');
  });

  it('needs both money in and money out', () => {
    // Two contributions and no closing value describe no return at all.
    const result = xirr([flow('2026-01-01', -100000n), flow('2026-06-01', -100000n)]);
    expect(result.status).toBe('unavailable');
    if (result.status !== 'unavailable') return;
    expect(result.reason).toMatch(/money in and money out/i);
  });

  it('declines when every flow lands on one day', () => {
    const result = xirr([flow('2026-01-01', -100000n), flow('2026-01-01', 110000n)]);
    expect(result.status).toBe('unavailable');
    if (result.status !== 'unavailable') return;
    expect(result.reason).toMatch(/same day/i);
  });

  it('ignores zero-amount flows without breaking', () => {
    const result = xirr([
      flow('2026-01-01', -100000n),
      flow('2026-06-01', 0n),
      flow('2027-01-01', 110000n),
    ]);
    expect(result.status).toBe('ok');
    if (result.status !== 'ok') return;
    expect(result.rate).toBeCloseTo(0.1, 6);
  });
});

describe('timing matters, which is the whole point', () => {
  it('rates a late contribution higher than an early one for the same end value', () => {
    // Same money in, same money out. The account that had less of the owner's
    // money working for less time earned a better rate on it.
    const early = xirr([
      flow('2026-01-01', -100000n),
      flow('2026-02-01', -100000n),
      flow('2027-01-01', 220000n),
    ]);
    const late = xirr([
      flow('2026-01-01', -100000n),
      flow('2026-11-01', -100000n),
      flow('2027-01-01', 220000n),
    ]);

    expect(early.status).toBe('ok');
    expect(late.status).toBe('ok');
    if (early.status !== 'ok' || late.status !== 'ok') return;
    expect(late.rate).toBeGreaterThan(early.rate);
  });
});

describe('a contribution made before the opening value is not new money', () => {
  /*
   * The production failure. Three investment accounts worth $150,000.00 on
   * Sep 1, $149,000.00 on Sep 2, and $40,000.00 of contributions made between
   * January and August. Those contributions are already inside the Sep 1
   * balance; feeding them to the solver as well claims the owner put in
   * $190,000 and took out $149,000, and the annualised answer was -99.92%.
   */
  const OPEN = 15000000n;
  const CLOSE = 14900000n;

  it('reports a catastrophic loss when earlier contributions are double-counted', () => {
    const wrong = xirr([
      { date: '2026-01-02', amount: -1000000n },
      { date: '2026-02-26', amount: -1000000n },
      { date: '2026-04-21', amount: -2000000n },
      { date: '2026-09-01', amount: -OPEN },
      { date: '2026-09-02', amount: CLOSE },
    ]);
    expect(wrong.status).toBe('ok');
    if (wrong.status !== 'ok') throw new Error('unreachable');
    expect(wrong.rate).toBeLessThan(-0.9);
  });

  it('is close to the actual one-day move once the window is respected', () => {
    const right = xirr([
      { date: '2026-09-01', amount: -OPEN },
      { date: '2026-09-02', amount: CLOSE },
    ]);
    expect(right.status).toBe('ok');
    if (right.status !== 'ok') throw new Error('unreachable');
    // A -0.56% day, annualised, is a large negative number — but a knowable
    // one, not the -100% floor.
    expect(right.rate).toBeGreaterThan(-0.95);
    expect(right.rate).toBeLessThan(0);
  });

  it('counts a contribution that genuinely lands inside the window', () => {
    // $10,000 in on day two of a flat month is not a gain.
    const result = xirr([
      { date: '2026-09-01', amount: -1000000n },
      { date: '2026-09-02', amount: -1000000n },
      { date: '2026-09-30', amount: 2000000n },
    ]);
    expect(result.status).toBe('ok');
    if (result.status !== 'ok') throw new Error('unreachable');
    expect(Math.abs(result.rate)).toBeLessThan(0.02);
  });
});
