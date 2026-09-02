/**
 * CSV rows → Slope transactions.
 *
 * Every row either normalizes cleanly or is reported as a problem. Nothing is
 * guessed, coerced, or dropped: an import that quietly skipped ten rows would
 * leave a hole in someone's history that nothing would ever reveal (spec §14).
 */

import { fromDecimal } from '@/lib/money';
import type { FinancialDate } from '@/lib/dates';
import type { ImportProfile } from './profiles';

export type DateOrder = 'iso' | 'mdy' | 'dmy';

export interface NormalizedRow {
  line: number;
  date: FinancialDate;
  description: string;
  /** Slope convention: negative out, positive in. */
  amount: bigint;
  currency: string;
}

export interface RowProblem {
  line: number;
  reason: string;
}

export interface NormalizeResult {
  rows: NormalizedRow[];
  problems: RowProblem[];
  /** True when the file's dates cannot distinguish MM/DD from DD/MM. */
  dateOrderAmbiguous: boolean;
}

/**
 * Work out how the file writes dates.
 *
 * A file containing 13/04/2026 can only be day-first; one containing
 * 04/13/2026 can only be month-first. A file where every day is 12 or lower is
 * genuinely ambiguous, and 03/04 meaning March or April shifts a month of
 * history — so that case is reported rather than assumed.
 */
export function detectDateOrder(samples: readonly string[]): {
  order: DateOrder;
  ambiguous: boolean;
} {
  let sawIso = false;
  let firstOverTwelve = false;
  let secondOverTwelve = false;

  for (const sample of samples) {
    const value = sample.trim();
    if (/^\d{4}-\d{2}-\d{2}/.test(value)) {
      sawIso = true;
      continue;
    }
    const parts = /^(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})$/.exec(value);
    if (!parts) continue;
    if (Number(parts[1]) > 12) firstOverTwelve = true;
    if (Number(parts[2]) > 12) secondOverTwelve = true;
  }

  if (sawIso && !firstOverTwelve && !secondOverTwelve) {
    return { order: 'iso', ambiguous: false };
  }
  if (firstOverTwelve && !secondOverTwelve) return { order: 'dmy', ambiguous: false };
  if (secondOverTwelve && !firstOverTwelve) return { order: 'mdy', ambiguous: false };
  if (firstOverTwelve && secondOverTwelve) {
    // Impossible under either reading — the file is not self-consistent.
    return { order: 'mdy', ambiguous: true };
  }
  // Every component is 12 or lower: 03/04 could be March or April.
  return { order: 'mdy', ambiguous: true };
}

function parseDate(value: string, order: DateOrder): FinancialDate | null {
  const trimmed = value.trim();

  const iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(trimmed);
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;

  const parts = /^(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})$/.exec(trimmed);
  if (!parts) return null;

  const [, a, b, rawYear] = parts;
  const month = order === 'dmy' ? b : a;
  const day = order === 'dmy' ? a : b;
  const year = rawYear.length === 2 ? `20${rawYear}` : rawYear;

  const m = Number(month);
  const d = Number(day);
  if (m < 1 || m > 12 || d < 1 || d > 31) return null;

  const padded = `${year}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  // Reject 2026-02-31 and similar, which a naive pad would accept.
  const check = new Date(`${padded}T00:00:00Z`);
  if (Number.isNaN(check.getTime()) || check.toISOString().slice(0, 10) !== padded) return null;

  return padded;
}

/** Strip currency symbols, thousands separators and accounting parentheses. */
function cleanAmount(value: string): { text: string; negated: boolean } | null {
  let text = value.trim().replace(/[$£€\s]/g, '').replace(/,/g, '');
  if (text === '') return null;

  let negated = false;
  if (/^\(.*\)$/.test(text)) {
    negated = true; // (12.34) is accounting notation for -12.34
    text = text.slice(1, -1);
  }
  return { text, negated };
}

export function normalizeRows(
  rows: readonly Record<string, string>[],
  profile: ImportProfile,
  opts: { currency: string; dateOrder?: DateOrder },
): NormalizeResult {
  const dateSamples = rows.map((r) => r[profile.dateColumn] ?? '').filter(Boolean);
  const detected = detectDateOrder(dateSamples);
  const order = opts.dateOrder ?? detected.order;

  const normalized: NormalizedRow[] = [];
  const problems: RowProblem[] = [];

  rows.forEach((row, index) => {
    const line = index + 2; // header is line 1

    const date = parseDate(row[profile.dateColumn] ?? '', order);
    if (!date) {
      problems.push({ line, reason: `Could not read a date from "${row[profile.dateColumn] ?? ''}".` });
      return;
    }

    const description =
      profile.descriptionColumns.map((c) => (row[c] ?? '').trim()).find((v) => v !== '') ?? '';
    if (!description) {
      problems.push({ line, reason: 'No description.' });
      return;
    }

    let amount: bigint;
    try {
      if (profile.amount.kind === 'signed') {
        const cleaned = cleanAmount(row[profile.amount.column] ?? '');
        if (!cleaned) {
          problems.push({ line, reason: 'No amount.' });
          return;
        }
        const parsed = fromDecimal(cleaned.text, opts.currency).minor;
        const signed = cleaned.negated ? -parsed : parsed;
        // Flip only if the file writes purchases as positive.
        amount = profile.amount.purchasesAre === 'negative' ? signed : -signed;
      } else if (profile.amount.kind === 'typed') {
        const cleaned = cleanAmount(row[profile.amount.column] ?? '');
        if (!cleaned) {
          problems.push({ line, reason: 'No amount.' });
          return;
        }
        const type = (row[profile.amount.typeColumn] ?? '').trim();
        if (!type) {
          problems.push({
            line,
            reason: 'No transaction type, so the direction of the money is unknown.',
          });
          return;
        }
        const magnitude = fromDecimal(cleaned.text, opts.currency).minor;
        const abs = magnitude < 0n ? -magnitude : magnitude;
        amount = type.toLowerCase() === profile.amount.debitValue.toLowerCase() ? -abs : abs;
      } else {
        const debit = cleanAmount(row[profile.amount.debit] ?? '');
        const credit = cleanAmount(row[profile.amount.credit] ?? '');

        if (debit && credit) {
          problems.push({
            line,
            reason: 'Both a debit and a credit are filled in; Slope cannot tell which applies.',
          });
          return;
        }
        if (!debit && !credit) {
          problems.push({ line, reason: 'Neither debit nor credit has a value.' });
          return;
        }

        const source = debit ?? credit;
        const magnitude = fromDecimal((source as { text: string }).text, opts.currency).minor;
        const abs = magnitude < 0n ? -magnitude : magnitude;
        amount = debit ? -abs : abs;
      }
    } catch (error) {
      problems.push({
        line,
        reason: error instanceof Error ? error.message : 'Could not read the amount.',
      });
      return;
    }

    if (amount === 0n) {
      problems.push({ line, reason: 'Amount is zero.' });
      return;
    }

    normalized.push({ line, date, description, amount, currency: opts.currency });
  });

  return { rows: normalized, problems, dateOrderAmbiguous: detected.ambiguous };
}
