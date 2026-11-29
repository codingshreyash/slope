import { describe, expect, it } from 'vitest';
import {
  descriptionsAlike,
  reconcile,
  summarize,
  type ExistingTransaction,
  type ImportCandidate,
} from '../dedupe';

const existing = (
  id: string,
  date: string,
  amount: bigint,
  description = 'COFFEE',
  merchantName: string | null = null,
): ExistingTransaction => ({ id, date, amount, description, merchantName });

const candidate = (line: number, date: string, amount: bigint, description = 'COFFEE'): ImportCandidate =>
  ({ line, date, amount, description });

describe('importing the same file twice (spec §25)', () => {
  it('marks every row as a duplicate the second time', () => {
    const ledger = [
      existing('a', '2026-06-09', -450n, 'COFFEE'),
      existing('b', '2026-06-10', -1200n, 'LUNCH'),
      existing('c', '2026-06-11', 250000n, 'PAYCHECK'),
    ];
    const file = [
      candidate(2, '2026-06-09', -450n, 'COFFEE'),
      candidate(3, '2026-06-10', -1200n, 'LUNCH'),
      candidate(4, '2026-06-11', 250000n, 'PAYCHECK'),
    ];

    const summary = summarize(reconcile(file, ledger));
    expect(summary.duplicates).toBe(3);
    expect(summary.neu).toBe(0);
  });

  it('does not double spending when a statement overlaps synced history', () => {
    const ledger = [existing('a', '2026-06-09', -450n)];
    const rows = reconcile([candidate(2, '2026-06-09', -450n)], ledger);
    const imported = rows.filter((r) => r.verdict.kind === 'new');
    expect(imported).toEqual([]);
  });

  it('still imports genuinely new rows from an overlapping file', () => {
    const ledger = [existing('a', '2026-06-09', -450n)];
    const summary = summarize(
      reconcile(
        [candidate(2, '2026-06-09', -450n), candidate(3, '2026-05-01', -9900n, 'OLDER')],
        ledger,
      ),
    );
    expect(summary.duplicates).toBe(1);
    expect(summary.neu).toBe(1);
  });
});

describe('ambiguity is surfaced, never resolved silently (spec §14)', () => {
  it('flags a same-amount charge a couple of days apart as possible', () => {
    // Settlement dates differ between a statement and Plaid. This might be the
    // same purchase or a genuine repeat, and only the owner knows.
    const rows = reconcile(
      [candidate(2, '2026-06-11', -450n)],
      [existing('a', '2026-06-09', -450n)],
    );
    expect(rows[0].verdict.kind).toBe('possible');
  });

  it('says so when the descriptions also look alike', () => {
    const rows = reconcile(
      [candidate(2, '2026-06-11', -9161n, 'AMAZON MKTPLACE PMTS AMZN.COM/BILL')],
      [existing('a', '2026-06-09', -9161n, 'AMZN', 'Amazon')],
    );
    const verdict = rows[0].verdict;
    expect(verdict.kind).toBe('possible');
    if (verdict.kind !== 'possible') return;
    expect(verdict.reason).toMatch(/similar description/i);
  });

  it('treats a distant charge of the same amount as new', () => {
    const rows = reconcile(
      [candidate(2, '2026-07-20', -450n)],
      [existing('a', '2026-06-09', -450n)],
    );
    expect(rows[0].verdict.kind).toBe('new');
  });

  it('treats a different amount on the same day as new', () => {
    const rows = reconcile(
      [candidate(2, '2026-06-09', -451n)],
      [existing('a', '2026-06-09', -450n)],
    );
    expect(rows[0].verdict.kind).toBe('new');
  });
});

describe('one existing transaction absorbs at most one candidate', () => {
  it('imports the second of two identical coffees', () => {
    // Two $4.50 coffees on one day, one already synced. Discarding both would
    // lose real spending.
    const rows = reconcile(
      [candidate(2, '2026-06-09', -450n), candidate(3, '2026-06-09', -450n)],
      [existing('a', '2026-06-09', -450n)],
    );
    expect(rows[0].verdict.kind).toBe('duplicate');
    expect(rows[1].verdict.kind).toBe('new');
  });

  it('never claims one existing row for two candidates', () => {
    const rows = reconcile(
      [candidate(2, '2026-06-09', -450n), candidate(3, '2026-06-10', -450n)],
      [existing('a', '2026-06-09', -450n)],
    );
    const claimed = rows
      .map((r) => ('existingId' in r.verdict ? r.verdict.existingId : null))
      .filter(Boolean);
    expect(new Set(claimed).size).toBe(claimed.length);
  });
});

describe('comparing descriptions', () => {
  it('sees through punctuation and case', () => {
    expect(descriptionsAlike('AMAZON MKTPLACE', 'amazon.mktplace')).toBe(true);
    expect(descriptionsAlike('Amazon', 'AMAZON MKTPLACE PMTS')).toBe(true);
  });

  it('does not match on a trivial overlap', () => {
    expect(descriptionsAlike('TD', 'TD BANK STORE PURCHASE')).toBe(false);
    expect(descriptionsAlike('', 'ANYTHING')).toBe(false);
  });

  it('does not match unrelated merchants', () => {
    expect(descriptionsAlike('COSTCO GAS', 'CHIPOTLE')).toBe(false);
  });
});

describe('an empty ledger', () => {
  it('treats everything as new', () => {
    const summary = summarize(reconcile([candidate(2, '2026-06-09', -450n)], []));
    expect(summary.neu).toBe(1);
    expect(summary.duplicates).toBe(0);
  });
});
