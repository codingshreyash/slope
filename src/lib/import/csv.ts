/**
 * CSV parsing.
 *
 * Hand-written rather than a dependency: the format is small, the failure
 * modes are specific to financial exports, and a parser that quietly drops a
 * malformed row would lose money from someone's history without saying so.
 *
 * Handles what bank exports actually contain — quoted fields with embedded
 * commas, escaped quotes, CRLF, a UTF-8 BOM, and trailing blank lines — and
 * refuses anything whose rows do not agree with its header.
 */

export class CsvError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CsvError';
  }
}

/** Split CSV text into rows of raw string cells. */
export function parseCsv(text: string): string[][] {
  const input = text.replace(/^﻿/, ''); // Excel writes a BOM.
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;
  let i = 0;

  const endField = () => {
    row.push(field);
    field = '';
  };
  const endRow = () => {
    endField();
    // A trailing newline produces one empty cell, which is not a row.
    if (!(row.length === 1 && row[0] === '')) rows.push(row);
    row = [];
  };

  while (i < input.length) {
    const char = input[i];

    if (inQuotes) {
      if (char === '"') {
        if (input[i + 1] === '"') {
          field += '"'; // Escaped quote.
          i += 2;
          continue;
        }
        inQuotes = false;
        i += 1;
        continue;
      }
      field += char;
      i += 1;
      continue;
    }

    if (char === '"') {
      inQuotes = true;
      i += 1;
      continue;
    }
    if (char === ',') {
      endField();
      i += 1;
      continue;
    }
    if (char === '\r') {
      if (input[i + 1] === '\n') i += 1;
      endRow();
      i += 1;
      continue;
    }
    if (char === '\n') {
      endRow();
      i += 1;
      continue;
    }

    field += char;
    i += 1;
  }

  if (inQuotes) throw new CsvError('The file ends inside a quoted value.');
  if (field !== '' || row.length > 0) endRow();

  return rows;
}

export interface CsvTable {
  headers: string[];
  rows: Record<string, string>[];
  /** Rows whose cell count did not match the header, with their line numbers. */
  malformed: { line: number; cells: number }[];
}

/**
 * Turn parsed rows into records keyed by header.
 *
 * Malformed rows are reported rather than dropped or padded. A row with one
 * cell too few in a bank export usually means an unescaped comma inside a
 * description — silently shifting every value one column left would import
 * wrong amounts, which is exactly the failure this returns instead.
 */
export function toTable(text: string): CsvTable {
  const raw = parseCsv(text);
  if (raw.length === 0) throw new CsvError('The file is empty.');

  const headers = raw[0].map((h) => h.trim());
  if (headers.every((h) => h === '')) throw new CsvError('The file has no header row.');

  const rows: Record<string, string>[] = [];
  const malformed: { line: number; cells: number }[] = [];

  for (let i = 1; i < raw.length; i++) {
    const cells = raw[i];
    if (cells.length !== headers.length) {
      malformed.push({ line: i + 1, cells: cells.length });
      continue;
    }
    const record: Record<string, string> = {};
    headers.forEach((header, index) => {
      record[header] = cells[index].trim();
    });
    rows.push(record);
  }

  return { headers, rows, malformed };
}
