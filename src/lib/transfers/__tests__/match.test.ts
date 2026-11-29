import { describe, expect, it } from 'vitest';
import { matchTransfers, type MatchableTransaction } from '../match';

let seq = 0;
const t = (o: Partial<MatchableTransaction> = {}): MatchableTransaction => ({
  id: `t${++seq}`,
  accountId: 'chase',
  amount: -100000n,
  currency: 'USD',
  date: '2026-03-14',
  ...o,
});

describe('the case from spec §25', () => {
  it('pairs $1,000 moved from Chase to Fidelity', () => {
    const out = t({ id: 'out', accountId: 'chase', amount: -100000n, date: '2026-03-14' });
    const inn = t({ id: 'in', accountId: 'fidelity', amount: 100000n, date: '2026-03-14' });

    expect(matchTransfers([out, inn])).toEqual([{ outflowId: 'out', inflowId: 'in' }]);
  });

  it('leaves neither leg counted as spending or income', () => {
    // The pairing is what lets the caller exclude both. Netting to zero is the
    // whole point: -1000 spending and +1000 income are each individually wrong.
    const out = t({ id: 'out', accountId: 'chase', amount: -100000n });
    const inn = t({ id: 'in', accountId: 'fidelity', amount: 100000n });
    const [pair] = matchTransfers([out, inn]);

    const excluded = new Set([pair.outflowId, pair.inflowId]);
    const counted = [out, inn].filter((x) => !excluded.has(x.id));
    expect(counted).toEqual([]);
  });

  it('tolerates settlement lag within the window', () => {
    const out = t({ id: 'out', accountId: 'chase', amount: -100000n, date: '2026-03-14' });
    const inn = t({ id: 'in', accountId: 'fidelity', amount: 100000n, date: '2026-03-16' });
    expect(matchTransfers([out, inn])).toHaveLength(1);
  });

  it('does not pair legs further apart than the window', () => {
    const out = t({ id: 'out', accountId: 'chase', amount: -100000n, date: '2026-03-01' });
    const inn = t({ id: 'in', accountId: 'fidelity', amount: 100000n, date: '2026-03-20' });
    expect(matchTransfers([out, inn])).toEqual([]);
  });
});

describe('what must NOT be paired', () => {
  it('does not pair within a single account', () => {
    // A refund against its own purchase is not a transfer.
    const out = t({ id: 'out', accountId: 'chase', amount: -5000n });
    const inn = t({ id: 'in', accountId: 'chase', amount: 5000n });
    expect(matchTransfers([out, inn])).toEqual([]);
  });

  it('does not pair different amounts', () => {
    const out = t({ id: 'out', accountId: 'chase', amount: -100000n });
    const inn = t({ id: 'in', accountId: 'fidelity', amount: 99999n });
    expect(matchTransfers([out, inn])).toEqual([]);
  });

  it('does not pair across currencies', () => {
    const out = t({ id: 'out', accountId: 'chase', amount: -100000n, currency: 'USD' });
    const inn = t({ id: 'in', accountId: 'barclays', amount: 100000n, currency: 'GBP' });
    expect(matchTransfers([out, inn])).toEqual([]);
  });

  it('does not pair two outflows or two inflows', () => {
    expect(
      matchTransfers([
        t({ id: 'a', accountId: 'chase', amount: -100000n }),
        t({ id: 'b', accountId: 'fidelity', amount: -100000n }),
      ]),
    ).toEqual([]);
  });
});

describe('one leg, one pair', () => {
  it('does not reuse a leg across two pairs', () => {
    const out = t({ id: 'out', accountId: 'chase', amount: -50000n, date: '2026-03-14' });
    const in1 = t({ id: 'in1', accountId: 'fidelity', amount: 50000n, date: '2026-03-14' });
    const in2 = t({ id: 'in2', accountId: 'ally', amount: 50000n, date: '2026-03-14' });

    const pairs = matchTransfers([out, in1, in2]);
    expect(pairs).toHaveLength(1);
    expect(new Set(pairs.flatMap((p) => [p.outflowId, p.inflowId])).size).toBe(2);
  });

  it('pairs two identical transfers on the same day without crossing them', () => {
    const pairs = matchTransfers([
      t({ id: 'out1', accountId: 'chase', amount: -25000n, date: '2026-03-14' }),
      t({ id: 'out2', accountId: 'chase', amount: -25000n, date: '2026-03-14' }),
      t({ id: 'in1', accountId: 'ally', amount: 25000n, date: '2026-03-14' }),
      t({ id: 'in2', accountId: 'ally', amount: 25000n, date: '2026-03-14' }),
    ]);
    expect(pairs).toHaveLength(2);
    const touched = pairs.flatMap((p) => [p.outflowId, p.inflowId]);
    expect(new Set(touched).size).toBe(4);
  });

  it('prefers the nearest inflow in time', () => {
    const out = t({ id: 'out', accountId: 'chase', amount: -30000n, date: '2026-03-14' });
    const far = t({ id: 'far', accountId: 'ally', amount: 30000n, date: '2026-03-17' });
    const near = t({ id: 'near', accountId: 'ally', amount: 30000n, date: '2026-03-15' });

    expect(matchTransfers([out, far, near])[0].inflowId).toBe('near');
  });
});

describe('determinism', () => {
  it('produces the same pairs regardless of input order', () => {
    const rows = [
      t({ id: 'a', accountId: 'chase', amount: -10000n, date: '2026-03-10' }),
      t({ id: 'b', accountId: 'ally', amount: 10000n, date: '2026-03-11' }),
      t({ id: 'c', accountId: 'chase', amount: -20000n, date: '2026-03-12' }),
      t({ id: 'd', accountId: 'ally', amount: 20000n, date: '2026-03-12' }),
      t({ id: 'e', accountId: 'chase', amount: -777n, date: '2026-03-13' }),
    ];
    const forward = matchTransfers(rows);
    const reversed = matchTransfers([...rows].reverse());
    expect(reversed).toEqual(forward);
    expect(forward).toHaveLength(2);
  });

  it('is idempotent — re-running finds the same pairs', () => {
    const rows = [
      t({ id: 'out', accountId: 'chase', amount: -100000n }),
      t({ id: 'in', accountId: 'fidelity', amount: 100000n }),
    ];
    expect(matchTransfers(rows)).toEqual(matchTransfers(rows));
  });

  it('handles an empty ledger', () => {
    expect(matchTransfers([])).toEqual([]);
  });
});
