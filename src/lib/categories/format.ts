/**
 * Display formatting helpers for transaction merchant names and descriptions.
 */

const US_STATES =
  'AL|AK|AZ|AR|CA|CO|CT|DE|FL|GA|HI|ID|IL|IN|IA|KS|KY|LA|ME|MD|MA|MI|MN|MS|MO|MT|NE|NV|NH|NJ|NM|NY|NC|ND|OH|OK|OR|PA|RI|SC|SD|TN|TX|UT|VT|VA|WA|WV|WI|WY|DC';

const TRAILING_STATE_RE = new RegExp(`(?:,\\s*|\\s+)(?:${US_STATES})$`);

/**
 * Strip noisy bank/card-network prefixes (`VISA DDA PUR/REF/DB/CR`,
 * `AP/REF <digits>`, `POS`, `DEBIT CARD`, `ACH`, `TST`/`SQ`/`DD`/`PP` with or
 * without `*`, leading card/reference numbers) and trailing noise (trailing `*`,
 * store numbers + city/state) so transaction rows and triage cards show a clean
 * merchant label.
 */
export function stripBankPrefix(raw: string): string {
  const cleaned = raw
    .trim()
    .replace(/\s+/g, ' ')
    .replace(/^(?:visa\s+)?dda\s+(?:(?:pur|ref|db|cr)\s+)?(?:(?:ap|ref)\s+)?(?:\d+\s+)*/i, '')
    .replace(
      /^(?:pos|debit\s+card|debit|card\s+purchase|purchase|recurring\s+payment|checkcard|ach\s+(?:debit|credit|withdrawal|deposit))\s+(?:\d+\s+)*/i,
      '',
    )
    .replace(/^(?:ap|ref)\s+\d+\s+/i, '')
    .replace(/^(?:sq|tst|sp|py|dd|pp|paypal|pos|ic|bt|wpy)\s*\*\s*/i, '')
    .replace(/^(?:tst|sq|dd|pp)\s+/i, '')
    .replace(/^(?:\d{4,}\s+)+/, '')
    .replace(/\s*\*+\s*$/, '')
    .replace(TRAILING_STATE_RE, '')
    .replace(/\s+(?:#?\d{2,}|OA|0A)\s+[A-Za-z][A-Za-z.'-]*(?:\s+[A-Za-z][A-Za-z.'-]*){0,2}$/, '')
    .replace(/\s+#\d+$/, '')
    .replace(/\s*\*+\s*$/, '')
    .trim();
  return cleaned || raw.trim();
}
