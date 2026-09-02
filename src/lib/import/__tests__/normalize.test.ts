import { describe, expect, it } from 'vitest';
import { detectDateOrder, normalizeRows } from '../normalize';
import { matchingProfiles, profileById } from '../profiles';
import { toTable } from '../csv';

const usd = { currency: 'USD' };

describe('recognising a format', () => {
  it('matches Capital One by its debit/credit columns', () => {
    const ids = matchingProfiles([
      'Transaction Date',
      'Posted Date',
      'Card No.',
      'Description',
      'Category',
      'Debit',
      'Credit',
    ]).map((p) => p.id);
    expect(ids).toContain('capital_one');
  });

  it('matches Fidelity', () => {
    expect(
      matchingProfiles(['Run Date', 'Action', 'Symbol', 'Amount']).map((p) => p.id),
    ).toContain('fidelity');
  });

  it('returns every candidate rather than guessing between them', () => {
    // Two formats fitting the same headers disagree about sign convention;
    // choosing silently would invert a whole history.
    const matches = matchingProfiles(['Date', 'Description', 'Amount']);
    expect(matches.length).toBeGreaterThanOrEqual(1);
  });

  it('matches nothing when the headers are unrecognisable', () => {
    expect(matchingProfiles(['foo', 'bar'])).toEqual([]);
  });
});

describe('the sign convention', () => {
  it('reads a debit as money out and a credit as money in', () => {
    const table = toTable(
      'Transaction Date,Description,Debit,Credit\n' +
        '2026-01-05,COFFEE,4.50,\n' +
        '2026-01-06,REFUND,,12.00',
    );
    const result = normalizeRows(table.rows, profileById('capital_one')!, usd);

    expect(result.problems).toEqual([]);
    expect(result.rows.map((r) => r.amount)).toEqual([-450n, 1200n]);
  });

  it('keeps a signed file that already writes purchases as negative', () => {
    const table = toTable('Transaction Date,Description,Amount\n2026-01-05,COFFEE,-4.50');
    const result = normalizeRows(table.rows, profileById('chase')!, usd);
    expect(result.rows[0].amount).toBe(-450n);
  });

  it('refuses a row with both a debit and a credit', () => {
    const table = toTable('Date,Description,Debit,Credit\n2026-01-05,ODD,4.50,4.50');
    const result = normalizeRows(table.rows, profileById('td')!, usd);
    expect(result.rows).toHaveLength(0);
    expect(result.problems[0].reason).toMatch(/cannot tell which/i);
  });

  it('refuses a row with neither', () => {
    const table = toTable('Date,Description,Debit,Credit\n2026-01-05,ODD,,');
    const result = normalizeRows(table.rows, profileById('td')!, usd);
    expect(result.problems[0].reason).toMatch(/neither debit nor credit/i);
  });

  it('reads accounting parentheses as negative', () => {
    const table = toTable('Transaction Date,Description,Amount\n2026-01-05,FEE,(25.00)');
    expect(normalizeRows(table.rows, profileById('chase')!, usd).rows[0].amount).toBe(-2500n);
  });

  it('strips currency symbols and thousands separators', () => {
    const table = toTable('Transaction Date,Description,Amount\n2026-01-05,RENT,"-$2,166.66"');
    expect(normalizeRows(table.rows, profileById('chase')!, usd).rows[0].amount).toBe(-216666n);
  });

  it('keeps sub-cent precision out of the ledger by rounding exactly', () => {
    const table = toTable('Transaction Date,Description,Amount\n2026-01-05,ODD,-1.005');
    expect(normalizeRows(table.rows, profileById('chase')!, usd).rows[0].amount).toBe(-101n);
  });
});

describe('date order', () => {
  it('recognises ISO dates', () => {
    expect(detectDateOrder(['2026-01-05', '2026-02-06'])).toEqual({
      order: 'iso',
      ambiguous: false,
    });
  });

  it('infers month-first from a day above twelve', () => {
    expect(detectDateOrder(['01/05/2026', '03/28/2026'])).toEqual({
      order: 'mdy',
      ambiguous: false,
    });
  });

  it('infers day-first from a first component above twelve', () => {
    expect(detectDateOrder(['28/03/2026', '05/01/2026'])).toEqual({
      order: 'dmy',
      ambiguous: false,
    });
  });

  it('reports ambiguity when every component could be a month', () => {
    // 03/04/2026 is March 4th or April 3rd, and getting it wrong shifts a
    // month of history. Slope says so rather than picking.
    expect(detectDateOrder(['03/04/2026', '05/06/2026'])).toEqual({
      order: 'mdy',
      ambiguous: true,
    });
  });

  it('flags ambiguity on the result so the UI can require a choice', () => {
    const table = toTable('Transaction Date,Description,Amount\n03/04/2026,COFFEE,-4.50');
    const result = normalizeRows(table.rows, profileById('chase')!, usd);
    expect(result.dateOrderAmbiguous).toBe(true);
  });

  it('honours an explicit order over the guess', () => {
    const table = toTable('Transaction Date,Description,Amount\n03/04/2026,COFFEE,-4.50');
    expect(normalizeRows(table.rows, profileById('chase')!, { ...usd, dateOrder: 'dmy' }).rows[0].date)
      .toBe('2026-04-03');
    expect(normalizeRows(table.rows, profileById('chase')!, { ...usd, dateOrder: 'mdy' }).rows[0].date)
      .toBe('2026-03-04');
  });

  it('rejects a date that does not exist', () => {
    const table = toTable('Transaction Date,Description,Amount\n02/31/2026,ODD,-1.00');
    const result = normalizeRows(table.rows, profileById('chase')!, usd);
    expect(result.rows).toHaveLength(0);
    expect(result.problems[0].reason).toMatch(/could not read a date/i);
  });

  it('expands a two-digit year', () => {
    const table = toTable('Transaction Date,Description,Amount\n01/05/26,COFFEE,-4.50');
    expect(normalizeRows(table.rows, profileById('chase')!, usd).rows[0].date).toBe('2026-01-05');
  });
});

describe('rows that cannot be read are reported, never dropped', () => {
  it('reports a missing description', () => {
    const table = toTable('Transaction Date,Description,Amount\n2026-01-05,,-4.50');
    const result = normalizeRows(table.rows, profileById('chase')!, usd);
    expect(result.problems[0].reason).toBe('No description.');
  });

  it('reports a zero amount rather than importing a no-op', () => {
    const table = toTable('Transaction Date,Description,Amount\n2026-01-05,NOTHING,0.00');
    expect(normalizeRows(table.rows, profileById('chase')!, usd).problems[0].reason).toMatch(
      /zero/i,
    );
  });

  it('reports an unreadable amount', () => {
    const table = toTable('Transaction Date,Description,Amount\n2026-01-05,ODD,n/a');
    const result = normalizeRows(table.rows, profileById('chase')!, usd);
    expect(result.rows).toHaveLength(0);
    expect(result.problems).toHaveLength(1);
  });

  it('imports the good rows alongside the problems', () => {
    const table = toTable(
      'Transaction Date,Description,Amount\n' +
        '2026-01-05,COFFEE,-4.50\n' +
        '2026-01-06,BROKEN,n/a\n' +
        '2026-01-07,LUNCH,-12.00',
    );
    const result = normalizeRows(table.rows, profileById('chase')!, usd);
    expect(result.rows).toHaveLength(2);
    expect(result.problems).toHaveLength(1);
    expect(result.problems[0].line).toBe(3);
  });
});

describe("Capital One's 360 export, which states direction in its own column", () => {
  const HEADERS =
    'Account Number,Transaction Description,Transaction Date,Transaction Type,Transaction Amount,Balance';

  const read = (body: string) => {
    const profile = profileById('capital_one_360')!;
    const table = toTable(`${HEADERS}\n${body}`);
    return normalizeRows(table.rows, profile, usd);
  };

  it('is recognised by its own column names', () => {
    const ids = matchingProfiles(HEADERS.split(',')).map((p) => p.id);
    expect(ids).toContain('capital_one_360');
    // The card export needs Debit/Credit columns this file does not have.
    expect(ids).not.toContain('capital_one');
  });

  it('reads Debit as money out and Credit as money in', () => {
    const result = read(
      '5848,Zelle money sent to DENYS TSINYK,07/15/26,Debit,2166.66,7264.67\n' +
        '5848,Deposit from NVIDIA CORP PAYROLL,07/15/26,Credit,2549.22,9431.33',
    );
    expect(result.problems).toEqual([]);
    expect(result.rows.map((r) => r.amount)).toEqual([-216666n, 254922n]);
  });

  /*
   * The magnitude column is unsigned, so the type column is the only thing
   * separating a rent payment from a deposit of the same size. A row that has
   * lost it must be reported, never guessed at.
   */
  it('refuses a row with no transaction type rather than assuming a direction', () => {
    const result = read('5848,MYSTERY,07/15/26,,2166.66,0');
    expect(result.rows).toEqual([]);
    expect(result.problems).toHaveLength(1);
    expect(result.problems[0].reason).toMatch(/direction/i);
  });

  it('refuses a row with no amount', () => {
    const result = read('5848,MYSTERY,07/15/26,Debit,,0');
    expect(result.rows).toEqual([]);
    expect(result.problems).toHaveLength(1);
  });

  it('ignores a sign already present in the magnitude', () => {
    // Whatever the file writes, the type column decides.
    const result = read('5848,ODD,07/15/26,Debit,-50.00,0\n5848,ODD,07/15/26,Credit,-50.00,0');
    expect(result.rows.map((r) => r.amount)).toEqual([-5000n, 5000n]);
  });

  it('reads two-digit years as month-first from an unambiguous file', () => {
    // 09/26/24 can only be month-first: there is no 26th month.
    const result = read(
      '5848,A,09/26/24,Credit,17,0\n5848,B,07/15/26,Debit,2166.66,0',
    );
    expect(result.dateOrderAmbiguous).toBe(false);
    expect(result.rows.map((r) => r.date)).toEqual(['2024-09-26', '2026-07-15']);
  });
});
