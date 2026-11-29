import { describe, expect, it } from 'vitest';
import { priceReturn, timeWeightedReturn, type ExternalFlow, type Valuation } from '../twr';
import { xirr } from '../xirr';

const v = (date: string, value: bigint): Valuation => ({ date, value });
const f = (date: string, amount: bigint): ExternalFlow => ({ date, amount });

describe('measuring investment performance, not deposit timing', () => {
  it('reports a simple gain with no flows', () => {
    const result = timeWeightedReturn([v('2026-01-01', 10000000n), v('2027-01-01', 11000000n)], []);
    expect(result.status).toBe('ok');
    if (result.status !== 'ok') return;
    expect(result.rate).toBeCloseTo(0.1, 6);
  });

  it('excludes a contribution from the return', () => {
    // $100k grows to $110k and $50k is deposited at the very end. The account
    // is worth $160k, but the investments returned 10%, not 60%.
    const result = timeWeightedReturn(
      [v('2026-01-01', 10000000n), v('2027-01-01', 16000000n)],
      [f('2027-01-01', 5000000n)],
    );
    expect(result.status).toBe('ok');
    if (result.status !== 'ok') return;
    expect(result.rate).toBeCloseTo(0.1, 6);
  });

  it('is unmoved by WHEN a contribution arrives — unlike XIRR', () => {
    // This is the property that makes TWR the fair benchmark comparison, and
    // it only shows when sub-period returns DIFFER: with a constant rate the
    // two measures coincide. Here the first half gains 10% and the second
    // loses 5%, so contribution timing genuinely matters to the owner's money.
    const twrOf = (valuations: Valuation[], flows: ExternalFlow[]) => {
      const r = timeWeightedReturn(valuations, flows);
      if (r.status !== 'ok') throw new Error('expected a rate');
      return r.rate;
    };
    const xirrOf = (flows: { date: string; amount: bigint }[]) => {
      const r = xirr(flows);
      if (r.status !== 'ok') throw new Error('expected a rate');
      return r.rate;
    };

    // $50k arrives late, after the gain and before the loss.
    const late = twrOf(
      [v('2026-01-01', 10000000n), v('2026-07-01', 16000000n), v('2027-01-01', 15200000n)],
      [f('2026-07-01', 5000000n)],
    );
    // The same $50k arrives on day two, exposed to both halves.
    const early = twrOf(
      [v('2026-01-01', 10000000n), v('2026-07-01', 16500000n), v('2027-01-01', 15675000n)],
      [f('2026-01-02', 5000000n)],
    );

    // The investments returned the same either way: +10% then −5%.
    expect(late).toBeCloseTo(0.045, 3);
    expect(Math.abs(late - early)).toBeLessThan(0.001);

    // The owner's money did not. XIRR reflects that; TWR deliberately does not.
    const lateMoney = xirrOf([
      { date: '2026-01-01', amount: -10000000n },
      { date: '2026-07-01', amount: -5000000n },
      { date: '2027-01-01', amount: 15200000n },
    ]);
    const earlyMoney = xirrOf([
      { date: '2026-01-01', amount: -10000000n },
      { date: '2026-01-02', amount: -5000000n },
      { date: '2027-01-01', amount: 15675000n },
    ]);
    expect(Math.abs(lateMoney - earlyMoney)).toBeGreaterThan(0.01);
  });

  it('weights a mid-period flow by how long it was invested', () => {
    // $100k, then $100k added halfway, ending at $210k. Only about $150k was
    // invested on average, so the return is nearer 6.7% than 5%.
    const result = timeWeightedReturn(
      [v('2026-01-01', 10000000n), v('2026-12-31', 21000000n)],
      [f('2026-07-01', 10000000n)],
    );
    expect(result.status).toBe('ok');
    if (result.status !== 'ok') return;
    expect(result.rate).toBeGreaterThan(0.06);
    expect(result.rate).toBeLessThan(0.07);
  });

  it('chains sub-periods rather than comparing endpoints', () => {
    // +10% then −10% is −1%, not 0%.
    const result = timeWeightedReturn(
      [v('2026-01-01', 10000000n), v('2026-07-01', 11000000n), v('2027-01-01', 9900000n)],
      [],
    );
    expect(result.status).toBe('ok');
    if (result.status !== 'ok') return;
    expect(result.rate).toBeCloseTo(-0.01, 6);
    expect(result.subPeriods).toBe(2);
  });

  it('handles a withdrawal', () => {
    const result = timeWeightedReturn(
      [v('2026-01-01', 10000000n), v('2027-01-01', 6000000n)],
      [f('2027-01-01', -5000000n)],
    );
    expect(result.status).toBe('ok');
    if (result.status !== 'ok') return;
    expect(result.rate).toBeCloseTo(0.1, 6);
  });

  it('reports a loss', () => {
    const result = timeWeightedReturn([v('2026-01-01', 10000000n), v('2027-01-01', 8000000n)], []);
    expect(result.status).toBe('ok');
    if (result.status !== 'ok') return;
    expect(result.rate).toBeCloseTo(-0.2, 6);
  });
});

describe('declining rather than inventing', () => {
  it('needs at least two valuations', () => {
    // Exactly this deployment's position today: one snapshot, no return.
    expect(timeWeightedReturn([v('2026-09-01', 14795993n)], []).status).toBe('unavailable');
    expect(timeWeightedReturn([], []).status).toBe('unavailable');
  });

  it('skips a sub-period where nothing was at risk instead of dividing by zero', () => {
    const result = timeWeightedReturn(
      [v('2026-01-01', 0n), v('2026-06-01', 0n), v('2027-01-01', 1100000n)],
      [f('2026-06-02', 1000000n)],
    );
    expect(result.status).toBe('ok');
    if (result.status !== 'ok') return;
    // Modified Dietz weights the flow by the 213 of 214 days it was invested,
    // so the answer is ~10.05% rather than exactly 10% — approximate by
    // construction, and disclosed rather than rounded away.
    expect(result.rate).toBeGreaterThan(0.1);
    expect(result.rate).toBeLessThan(0.101);
  });

  it('ignores duplicate valuations on one date', () => {
    const result = timeWeightedReturn(
      [v('2026-01-01', 10000000n), v('2026-01-01', 10000000n), v('2027-01-01', 11000000n)],
      [],
    );
    expect(result.status).toBe('ok');
    if (result.status !== 'ok') return;
    expect(result.rate).toBeCloseTo(0.1, 6);
  });
});

describe('the benchmark side', () => {
  it('is the change in index level', () => {
    const result = priceReturn([
      { date: '2026-01-01', close: 500000n },
      { date: '2026-06-01', close: 520000n },
      { date: '2027-01-01', close: 547000n },
    ]);
    expect(result.status).toBe('ok');
    if (result.status !== 'ok') return;
    expect(result.rate).toBeCloseTo(0.094, 3);
  });

  it('needs two prices', () => {
    expect(priceReturn([{ date: '2026-01-01', close: 500000n }]).status).toBe('unavailable');
  });
});
