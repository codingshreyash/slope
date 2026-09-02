/**
 * Merchant grouping key.
 *
 * Split out of service.ts (which is server-only) so scripts and tests can use
 * it directly. Pure string handling, no data access.
 */
export function normalizeMerchant(merchantName: string | null, description: string): string {
  if (merchantName) return merchantName.trim().toLowerCase();
  return description
    .replace(/^(VISA\s+)?DDA\s+(PUR\s+)?(AP\s+)?\d*\s*/i, '')
    .replace(/\s*\*+\s*$/, '')
    .replace(/\s+\d{4,}\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}
