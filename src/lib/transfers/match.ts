/**
 * Transfer matching.
 *
 * Money moved between the owner's own accounts is neither income nor spending
 * (spec §25). Recognising it requires seeing both legs: an outflow from one
 * account and an inflow of the same size into another, close in time.
 *
 * Pairing — not a label — is what makes something a transfer. Plaid's
 * TRANSFER_* categories are a hint that the taxonomy already uses where the
 * subtype is unambiguous; this module handles the general case, including the
 * credit-card payment that is only a transfer when the card is also connected.
 *
 * Pure and deterministic: same input, same pairs, every time.
 */

export interface MatchableTransaction {
  id: string;
  accountId: string;
  /** Slope convention: positive into the account, negative out. */
  amount: bigint;
  currency: string;
  /** YYYY-MM-DD. */
  date: string;
}

export interface TransferPair {
  outflowId: string;
  inflowId: string;
}

export interface MatchOptions {
  /** How many days apart the two legs may be. Settlement is rarely instant. */
  windowDays?: number;
}

function daysBetween(a: string, b: string): number {
  const ms = Math.abs(Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`));
  return Math.round(ms / 86_400_000);
}

/**
 * Find transfer pairs.
 *
 * A pair requires all of: opposite signs, identical magnitude, identical
 * currency, different accounts, and dates within the window. Every condition
 * is necessary — dropping the amount check would pair unrelated activity, and
 * dropping the account check would pair a refund against its own purchase.
 *
 * Each transaction is used at most once. Candidates are considered nearest
 * first, so when several inflows could match an outflow, the closest in time
 * wins; ties break on id so the result never depends on input ordering.
 */
export function matchTransfers(
  transactions: readonly MatchableTransaction[],
  { windowDays = 3 }: MatchOptions = {},
): TransferPair[] {
  const outflows = transactions.filter((t) => t.amount < 0n);
  const inflows = transactions.filter((t) => t.amount > 0n);

  // Index inflows by the exact magnitude and currency they could offset.
  const byKey = new Map<string, MatchableTransaction[]>();
  for (const inflow of inflows) {
    const key = `${inflow.amount}:${inflow.currency}`;
    {
      const bucket = byKey.get(key);
      if (bucket) bucket.push(inflow);
      else byKey.set(key, [inflow]);
    }
  }

  const used = new Set<string>();
  const pairs: TransferPair[] = [];

  const orderedOutflows = [...outflows].sort(
    (a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id),
  );

  for (const outflow of orderedOutflows) {
    if (used.has(outflow.id)) continue;

    const candidates = byKey.get(`${-outflow.amount}:${outflow.currency}`) ?? [];

    const best = candidates
      .filter(
        (inflow) =>
          !used.has(inflow.id) &&
          inflow.accountId !== outflow.accountId &&
          daysBetween(inflow.date, outflow.date) <= windowDays,
      )
      .sort(
        (a, b) =>
          daysBetween(a.date, outflow.date) - daysBetween(b.date, outflow.date) ||
          a.id.localeCompare(b.id),
      )[0];

    if (!best) continue;

    used.add(outflow.id);
    used.add(best.id);
    pairs.push({ outflowId: outflow.id, inflowId: best.id });
  }

  return pairs;
}
