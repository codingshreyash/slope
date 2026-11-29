/**
 * Categorizing from the owner's own history.
 *
 * Two sources leave transactions with no category at all: statement imports,
 * which carry no bank category, and Plaid's OTHER, which covered about half of
 * real transactions. Most of those are merchants the ledger has already seen
 * placed with confidence — by the owner, a rule, or the bank on another day.
 * The same merchant is filed the same way.
 *
 * What keeps this from becoming a guess:
 *   - It fills gaps only. A bank category, a rule and the owner's own choice
 *     all outrank it.
 *   - It learns only from confident placements, never from its own output, so
 *     one early mistake cannot compound across runs.
 *   - It needs a clear majority for the merchant. The owner's own choice
 *     counts for more than the bank's, a rule in between.
 *   - Payment apps are skipped both ways: "Venmo" says nothing about what was
 *     bought.
 *
 * Merchants are matched on two keys: the enriched merchant name, and the
 * statement description up to its first store number. Plaid rows usually
 * carry both, which is what lets an imported "TRADER JOE S #552 BROOKLYN NY"
 * find "TRADER JOE S #0101 NEW YORK NY" from last year.
 */

import { isPaymentApp } from '@/lib/transfers/self';

/** Card-processor and bank prefixes that say nothing about the merchant. */
const PREFIXES: readonly RegExp[] = [
  /^(visa\s+)?dda\s+(pur\s+)?(ap\s+)?\d*\s*/i,
  /^purchase\s+authorized\s+on\s+\d{1,2}\/\d{1,2}\s+/i,
  /^(pos|debit card|debit|card purchase|purchase|recurring payment|checkcard)\s+(\d{4}\s+)?/i,
  /^(sq|tst|sp|py|dd|pp|paypal|pos|ic|bt|wpy)\s?\*\s*/i,
];

/**
 * Words that describe the movement, not who received it. A line made only of
 * these ("CHECK 1043", "ONLINE TRANSFER", "MOBILE DEPOSIT") names no merchant,
 * and learning from one would file every cheque the way the first was filed.
 */
const GENERIC = new Set([
  'check', 'cheque', 'deposit', 'mobile', 'withdrawal', 'transfer', 'online', 'payment',
  'ach', 'atm', 'debit', 'credit', 'interest', 'fee', 'fees', 'charge', 'purchase', 'pos',
  'recurring', 'autopay', 'bill', 'pay', 'to', 'from', 'the', 'and', 'of', 'ref', 'conf',
  'wire', 'xfer', 'cash', 'refund', 'return', 'adjustment', 'reversal', 'dividend',
]);

function compact(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, '');
}

/** The statement description reduced to its merchant: prefixes off, stop at the first number. */
export function descriptionKey(description: string): string | null {
  let text = description.trim();
  for (let pass = 0; pass < 3; pass++) {
    for (const prefix of PREFIXES) text = text.replace(prefix, '');
  }
  const words: string[] = [];
  for (const token of text.split(/\s+/)) {
    if (!token || /\d|#/.test(token)) break;
    words.push(token);
    if (words.length === 4) break;
  }
  if (words.every((w) => GENERIC.has(w.toLowerCase().replace(/[^a-z]/g, '')))) return null;
  const key = compact(words.join(' '));
  return key.length >= 4 ? key : null;
}

function merchantKeys(merchantName: string | null, description: string): string[] {
  const keys: string[] = [];
  if (merchantName) {
    const key = compact(merchantName);
    if (key.length >= 3) keys.push(key);
  }
  const fromDescription = descriptionKey(description);
  if (fromDescription && !keys.includes(fromDescription)) keys.push(fromDescription);
  return keys;
}

export interface KnownTransaction {
  merchantName: string | null;
  description: string;
  categorySlug: string;
  /** Category kind; only spending and income are learned from. */
  kind: string;
  /** 'manual' | 'rule' | 'provider' — anything else is not learned from. */
  source: string | null;
  /** Slope sign. Income is learned from money in, spending from money out. */
  amount?: bigint;
}

export interface Learned {
  slug: string;
  kind: 'spending' | 'income';
}

export interface MerchantDistEntry {
  slug: string;
  kind: 'spending' | 'income';
  share: number;
}

const WEIGHT: Record<string, number> = { manual: 3, rule: 2, provider: 1 };
/** The winning category's share of the merchant's weight. */
const MAJORITY = 0.8;
/** Below this there is not enough to go on: two agreeing bank placements, or one of the owner's. */
const MIN_WEIGHT = 2;

type MerchantTally = {
  manual: Map<string, number>;
  all: Map<string, number>;
  kinds: Map<string, Learned['kind']>;
};

function buildTallies(known: readonly KnownTransaction[]): Map<string, MerchantTally> {
  const tallies = new Map<string, MerchantTally>();
  for (const txn of known) {
    const weight = txn.source ? WEIGHT[txn.source] : undefined;
    if (!weight) continue;
    if (txn.kind !== 'spending' && txn.kind !== 'income') continue;
    // A spending category on money in (a refund) or income on money out
    // (a clawback) says nothing about what the merchant usually is.
    if (txn.amount !== undefined && (txn.kind === 'spending' ? txn.amount > 0n : txn.amount < 0n)) continue;
    if (isPaymentApp(txn.description, txn.merchantName)) continue;

    for (const key of merchantKeys(txn.merchantName, txn.description)) {
      const tally = tallies.get(key) ?? { manual: new Map(), all: new Map(), kinds: new Map() };
      tally.all.set(txn.categorySlug, (tally.all.get(txn.categorySlug) ?? 0) + weight);
      if (txn.source === 'manual') tally.manual.set(txn.categorySlug, (tally.manual.get(txn.categorySlug) ?? 0) + 1);
      tally.kinds.set(txn.categorySlug, txn.kind);
      tallies.set(key, tally);
    }
  }
  return tallies;
}

/**
 * Merchant key → the category that merchant is confidently filed under.
 *
 * The owner's own choices, where there are any, decide alone. One correction
 * has to move the merchant: weighed against the bank's earlier placements it
 * would be outvoted, and the rows filed from history would go back to
 * unknown rather than following the owner.
 */
export function learnMerchantCategories(known: readonly KnownTransaction[]): Map<string, Learned> {
  const tallies = buildTallies(known);
  const learned = new Map<string, Learned>();
  for (const [key, tally] of tallies) {
    const decided = tally.manual.size > 0 ? winner(tally.manual, 1) : winner(tally.all, MIN_WEIGHT);
    if (decided) learned.set(key, { slug: decided, kind: tally.kinds.get(decided) ?? 'spending' });
  }
  return learned;
}

/**
 * Merchant key → full weighted category distribution, for surfacing
 * split-category merchants (e.g. Target 60% Shopping / 40% Groceries) as
 * triage candidates instead of dropping them to unknown.
 */
export function learnMerchantDistributions(
  known: readonly KnownTransaction[],
): Map<string, MerchantDistEntry[]> {
  const tallies = buildTallies(known);
  const dist = new Map<string, MerchantDistEntry[]>();
  for (const [key, tally] of tallies) {
    const sourceMap = tally.manual.size > 0 ? tally.manual : tally.all;
    const minWeight = tally.manual.size > 0 ? 1 : MIN_WEIGHT;
    let total = 0;
    for (const w of sourceMap.values()) total += w;
    if (total < minWeight) continue;

    const entries: MerchantDistEntry[] = [];
    for (const [slug, w] of sourceMap) {
      entries.push({
        slug,
        kind: tally.kinds.get(slug) ?? 'spending',
        share: w / total,
      });
    }
    entries.sort((a, b) => b.share - a.share || a.slug.localeCompare(b.slug));
    dist.set(key, entries);
  }
  return dist;
}

function winner(tally: ReadonlyMap<string, number>, minWeight: number): string | null {
  let total = 0;
  let best: [string, number] = ['', 0];
  for (const [slug, weight] of tally) {
    total += weight;
    if (weight > best[1] || (weight === best[1] && slug < best[0])) best = [slug, weight];
  }
  return total >= minWeight && best[1] / total >= MAJORITY ? best[0] : null;
}

/**
 * The category this merchant is known by, if the history is clear about it
 * and the money moved the way that category moves: spending out, income in.
 */
export function recallCategory(
  merchantName: string | null,
  description: string,
  amount: bigint,
  learned: ReadonlyMap<string, Learned>,
): string | null {
  if (isPaymentApp(description, merchantName)) return null;
  for (const key of merchantKeys(merchantName, description)) {
    const hit = learned.get(key);
    if (!hit) continue;
    const fits = hit.kind === 'spending' ? amount < 0n : amount > 0n;
    return fits ? hit.slug : null;
  }
  return null;
}

/**
 * Recall the full historical distribution for a merchant, filtered to entries
 * whose kind matches the transaction's direction.
 */
export function recallCategoryDistribution(
  merchantName: string | null,
  description: string,
  amount: bigint,
  dist: ReadonlyMap<string, readonly MerchantDistEntry[]>,
): MerchantDistEntry[] {
  if (isPaymentApp(description, merchantName)) return [];
  for (const key of merchantKeys(merchantName, description)) {
    const entries = dist.get(key);
    if (!entries || entries.length === 0) continue;
    return entries.filter((entry) =>
      entry.kind === 'spending' ? amount < 0n : amount > 0n,
    );
  }
  return [];
}
