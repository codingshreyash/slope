import { describe, expect, it } from 'vitest';
import { CsvError, parseCsv, toTable } from '../csv';

describe('parsing what bank exports actually contain', () => {
  it('parses a plain file', () => {
    expect(parseCsv('a,b\n1,2')).toEqual([
      ['a', 'b'],
      ['1', '2'],
    ]);
  });

  it('keeps commas inside quoted descriptions', () => {
    // "AMAZON MKTPLACE, SEATTLE WA" must stay one field, or every amount after
    // it shifts a column.
    expect(parseCsv('date,description,amount\n2026-01-05,"AMAZON, SEATTLE WA",-12.34')).toEqual([
      ['date', 'description', 'amount'],
      ['2026-01-05', 'AMAZON, SEATTLE WA', '-12.34'],
    ]);
  });

  it('unescapes doubled quotes', () => {
    expect(parseCsv('a\n"say ""hi"""')).toEqual([['a'], ['say "hi"']]);
  });

  it('handles CRLF line endings', () => {
    expect(parseCsv('a,b\r\n1,2\r\n')).toEqual([
      ['a', 'b'],
      ['1', '2'],
    ]);
  });

  it('strips a UTF-8 BOM', () => {
    expect(parseCsv('﻿date,amount\n2026-01-05,-1.00')[0]).toEqual(['date', 'amount']);
  });

  it('ignores trailing blank lines', () => {
    expect(parseCsv('a,b\n1,2\n\n')).toHaveLength(2);
  });

  it('keeps an empty field rather than dropping it', () => {
    expect(parseCsv('a,b,c\n1,,3')).toEqual([
      ['a', 'b', 'c'],
      ['1', '', '3'],
    ]);
  });

  it('preserves newlines inside a quoted field', () => {
    expect(parseCsv('a\n"line one\nline two"')).toEqual([['a'], ['line one\nline two']]);
  });

  it('refuses a file that ends mid-quote', () => {
    expect(() => parseCsv('a,b\n1,"unterminated')).toThrow(CsvError);
  });
});

describe('turning rows into records', () => {
  it('keys cells by header and trims', () => {
    const table = toTable('Date, Amount \n2026-01-05, -12.34 ');
    expect(table.headers).toEqual(['Date', 'Amount']);
    expect(table.rows).toEqual([{ Date: '2026-01-05', Amount: '-12.34' }]);
  });

  it('reports a short row instead of shifting its columns', () => {
    // An unescaped comma in a description shortens the row. Padding it would
    // import a description as an amount.
    const table = toTable('Date,Description,Amount\n2026-01-05,COFFEE\n2026-01-06,TEA,-2.00');
    expect(table.rows).toHaveLength(1);
    expect(table.malformed).toEqual([{ line: 2, cells: 2 }]);
  });

  it('reports a long row too', () => {
    const table = toTable('Date,Amount\n2026-01-05,-1.00,extra');
    expect(table.rows).toHaveLength(0);
    expect(table.malformed).toHaveLength(1);
  });

  it('refuses an empty file', () => {
    expect(() => toTable('')).toThrow(CsvError);
    expect(() => toTable('   ')).toThrow(CsvError);
  });

  it('refuses a file with no usable header', () => {
    expect(() => toTable(',,\n1,2,3')).toThrow(CsvError);
  });
});
