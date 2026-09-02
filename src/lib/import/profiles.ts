/**
 * Reading an institution's CSV into Slope's internal shape.
 *
 * Built around a normalized target, never around one bank's columns
 * (spec §14). A profile only says *where* the fields are and *which way the
 * signs run*; every calculation downstream is the same code that handles Plaid
 * data.
 *
 * The two things that silently corrupt an import are sign convention and date
 * order, so both are explicit here and both can refuse.
 */

export type AmountSource =
  | { kind: 'signed'; column: string; purchasesAre: 'negative' | 'positive' }
  | { kind: 'debitCredit'; debit: string; credit: string };

export interface ImportProfile {
  id: string;
  label: string;
  /** Header names that must all be present for this profile to apply. */
  requires: string[];
  dateColumn: string;
  /** First non-empty wins, so a profile can prefer merchant over memo. */
  descriptionColumns: string[];
  amount: AmountSource;
}

export const PROFILES: readonly ImportProfile[] = [
  {
    id: 'capital_one',
    label: 'Capital One',
    requires: ['Transaction Date', 'Description', 'Debit', 'Credit'],
    dateColumn: 'Transaction Date',
    descriptionColumns: ['Description'],
    amount: { kind: 'debitCredit', debit: 'Debit', credit: 'Credit' },
  },
  {
    id: 'chase',
    label: 'Chase',
    requires: ['Transaction Date', 'Description', 'Amount'],
    dateColumn: 'Transaction Date',
    descriptionColumns: ['Description'],
    // Chase already writes purchases as negative, matching Slope.
    amount: { kind: 'signed', column: 'Amount', purchasesAre: 'negative' },
  },
  {
    id: 'td',
    label: 'TD Bank',
    requires: ['Date', 'Description', 'Debit', 'Credit'],
    dateColumn: 'Date',
    descriptionColumns: ['Description'],
    amount: { kind: 'debitCredit', debit: 'Debit', credit: 'Credit' },
  },
  {
    id: 'fidelity',
    label: 'Fidelity',
    requires: ['Run Date', 'Action', 'Amount'],
    dateColumn: 'Run Date',
    descriptionColumns: ['Action', 'Description'],
    amount: { kind: 'signed', column: 'Amount', purchasesAre: 'negative' },
  },
  {
    id: 'generic_signed',
    label: 'Generic (Date, Description, Amount)',
    requires: ['Date', 'Description', 'Amount'],
    dateColumn: 'Date',
    descriptionColumns: ['Description'],
    amount: { kind: 'signed', column: 'Amount', purchasesAre: 'negative' },
  },
];

/**
 * Which profiles fit these headers.
 *
 * Returns every match rather than picking one: when a file fits two, the owner
 * chooses. Guessing between formats that disagree about sign convention would
 * invert an entire history.
 */
export function matchingProfiles(headers: readonly string[]): ImportProfile[] {
  const present = new Set(headers.map((h) => h.trim().toLowerCase()));
  return PROFILES.filter((profile) =>
    profile.requires.every((column) => present.has(column.toLowerCase())),
  );
}

export function profileById(id: string): ImportProfile | undefined {
  return PROFILES.find((p) => p.id === id);
}
