/**
 * Persisting classification.
 *
 * Two passes, in order:
 *   1. Categorize every transaction the owner has not categorized by hand.
 *   2. Match transfers, which overrides the category of both matched legs.
 *
 * The whole thing is idempotent: running it twice produces the same rows.
 * Transfer state from a previous run is cleared first, so a pair that no
 * longer holds — because a transaction was removed, or a rule changed — does
 * not linger as a stale exclusion.
 *
 * Note what this does NOT touch: `excludedFromSpending` belongs to the owner
 * alone. A transfer is kept out of income and spending by its category *kind*,
 * not by that flag, so the two never fight over the same column.
 */

import 'server-only';
import { and, count, eq, inArray, isNotNull, isNull, notInArray, or } from 'drizzle-orm';
import { db } from '@/db';
import { categories, categorizationRules, transactionSplits, transactions, users } from '@/db/schema';
import { classify, type Rule } from './classify';

/** Postgres takes 65535 parameters; this leaves room and keeps plans small. */
const UPDATE_CHUNK = 1_000;
import { UNCATEGORIZED, kindOf } from './taxonomy';
import { learnMerchantCategories, recallCategory } from './history';
import { reimbursementSplit } from './splits';
import { seedCategories } from './seed';
import { TRANSFER } from './taxonomy';
import { matchTransfers } from '@/lib/transfers/match';

export { seedCategories };

async function categoryIdBySlug(): Promise<Map<string, string>> {
  const rows = await db.select({ id: categories.id, slug: categories.slug }).from(categories);
  return new Map(rows.map((r) => [r.slug, r.id]));
}

/** Every name the owner has said payments to them appear under. */
async function loadOwnerNames(): Promise<string[]> {
  const rows = await db.select({ names: users.transferNames }).from(users);
  return rows.flatMap((r) => r.names).filter((n) => n.trim().length > 0);
}

async function loadRules(): Promise<Rule[]> {
  const rows = await db
    .select({
      matcherType: categorizationRules.matcherType,
      matcherValue: categorizationRules.matcherValue,
      priority: categorizationRules.priority,
      categorySlug: categories.slug,
    })
    .from(categorizationRules)
    .innerJoin(categories, eq(categories.id, categorizationRules.categoryId));
  return rows;
}

export interface ClassificationSummary {
  categorized: number;
  byRule: number;
  uncategorized: number;
  transferPairs: number;
}

/**
 * Re-run classification across every transaction.
 *
 * Cheap enough to do after each sync at personal scale, and doing it wholesale
 * rather than incrementally means a new rule takes effect on history too —
 * which is what someone expects after writing "always categorize this as
 * Dining".
 */
export async function applyClassification(): Promise<ClassificationSummary> {
  await seedCategories();

  const slugToId = await categoryIdBySlug();
  const idToSlug = new Map([...slugToId].map(([slug, id]) => [id, slug]));
  const rules = await loadRules();
  const ownerNames = await loadOwnerNames();

  // Clear the previous run's transfer decisions so they can be re-derived.
  await db
    .update(transactions)
    .set({ transferPairId: null, categorySource: null })
    .where(eq(transactions.categorySource, 'transfer'));

  const rows = await db.select().from(transactions);
  const summary: ClassificationSummary = {
    categorized: 0,
    byRule: 0,
    uncategorized: 0,
    transferPairs: 0,
  };

  // First pass: every row on its own evidence.
  const results = rows.map((row) => {
    // A split pins its category; nothing re-derives it.
    if (row.categorySource === 'split' && row.categoryId) {
      const pinned = idToSlug.get(row.categoryId);
      if (pinned) return { categorySlug: pinned, source: 'split' as const };
    }
    const manualSlug =
      row.categorySource === 'manual' && row.categoryId
        ? (idToSlug.get(row.categoryId) ?? null)
        : null;
    return classify(
      {
        merchantName: row.merchantName,
        originalDescription: row.originalDescription,
        providerCategoryPrimary: row.providerCategoryPrimary,
        providerCategoryDetailed: row.providerCategoryDetailed,
        amount: row.amount,
      },
      rules,
      manualSlug,
      ownerNames,
    );
  });

  /*
   * Second pass: what is still unknown is filed the way the same merchant
   * has confidently been filed elsewhere in the ledger (see history.ts).
   * Learned from the first pass only, so this pass never feeds itself.
   */
  const learned = learnMerchantCategories(
    rows.map((row, i) => ({
      merchantName: row.merchantName,
      description: row.originalDescription,
      categorySlug: results[i].categorySlug,
      kind: kindOf(results[i].categorySlug),
      amount: row.amount,
      source: results[i].source,
    })),
  );
  for (const [i, row] of rows.entries()) {
    if (results[i].categorySlug !== UNCATEGORIZED || results[i].source !== 'provider') continue;
    const recalled = recallCategory(row.merchantName, row.originalDescription, row.amount, learned);
    if (recalled) results[i] = { categorySlug: recalled, source: 'history' };
  }

  /*
   * Group the changes, then write one statement per distinct outcome.
   *
   * This issued an UPDATE per changed row. Steady state that is nearly free,
   * because only rows whose category actually moved are written — but the run
   * after a rule is added moves thousands, and it runs inside every sync,
   * including the one that fires when the app is opened. A ledger of a few
   * thousand rows collapses to a handful of statements, because a
   * classification pass only ever produces as many distinct (category, source)
   * pairs as there are categories.
   */
  const changed = new Map<string, { categoryId: string; source: string; ids: string[] }>();

  for (const [i, row] of rows.entries()) {
    const result = results[i];
    const categoryId = slugToId.get(result.categorySlug);
    if (!categoryId) continue;

    if (row.categoryId !== categoryId || row.categorySource !== result.source) {
      const key = `${categoryId}:${result.source}`;
      const bucket = changed.get(key);
      if (bucket) bucket.ids.push(row.id);
      else changed.set(key, { categoryId, source: result.source, ids: [row.id] });
    }

    summary.categorized += 1;
    if (result.source === 'rule') summary.byRule += 1;
  }

  for (const { categoryId, source, ids } of changed.values()) {
    /*
     * The rows were read at the start of this run. If the owner categorized
     * or split one since (another tab, a tap during a sync), their choice
     * stands: a derived result never overwrites a pinned row. The guard is
     * part of the WHERE rather than a re-read, so it still holds for every id
     * in the batch.
     */
    const pinnedSince =
      source === 'manual' || source === 'split'
        ? undefined
        : or(isNull(transactions.categorySource), notInArray(transactions.categorySource, ['manual', 'split']));

    // Chunked so a very long id list cannot outgrow the parameter limit.
    for (let i = 0; i < ids.length; i += UPDATE_CHUNK) {
      const slice = ids.slice(i, i + UPDATE_CHUNK);
      await db
        .update(transactions)
        .set({ categoryId, categorySource: source })
        .where(
          pinnedSince
            ? and(inArray(transactions.id, slice), pinnedSince)
            : inArray(transactions.id, slice),
        );
    }
  }

  summary.transferPairs = await applyTransferMatching(slugToId);

  /*
   * Counted after transfer matching, not during the loop above.
   * Matching reclassifies rows that the rules could not place, so a count
   * taken earlier overstates what is actually left — it read 18 when 2
   * remained. A summary that is wrong in the reassuring direction is bad;
   * wrong in the alarming direction still sends someone looking for work that
   * is already done.
   */
  const uncategorizedId = slugToId.get(UNCATEGORIZED);
  if (uncategorizedId) {
    const [row] = await db
      .select({ n: count() })
      .from(transactions)
      .where(eq(transactions.categoryId, uncategorizedId));
    summary.uncategorized = row?.n ?? 0;
  }

  return summary;
}

/**
 * Find and record transfer pairs.
 *
 * Manually categorized transactions are left alone: if the owner has said a
 * transaction is Dining, an amount coincidence must not silently reclassify it.
 */
async function applyTransferMatching(slugToId: Map<string, string>): Promise<number> {
  const transferId = slugToId.get(TRANSFER);
  if (!transferId) return 0;

  const candidates = await db
    .select({
      id: transactions.id,
      accountId: transactions.accountId,
      amount: transactions.amount,
      currency: transactions.currency,
      date: transactions.date,
    })
    .from(transactions)
    /*
     * `category_source <> 'manual'` evaluates to NULL — not true — for a row
     * whose source is NULL, so SQL would silently exclude every
     * freshly-synced transaction from transfer matching. Today classification
     * always runs first and leaves no NULLs, but relying on that ordering to
     * avoid hiding real transfers is not a guarantee worth depending on.
     */
    .where(or(isNull(transactions.categorySource), notInArray(transactions.categorySource, ['manual', 'split'])));

  const pairs = matchTransfers(candidates);

  for (const pair of pairs) {
    await db
      .update(transactions)
      .set({ categoryId: transferId, categorySource: 'transfer', transferPairId: pair.inflowId })
      .where(eq(transactions.id, pair.outflowId));
    await db
      .update(transactions)
      .set({ categoryId: transferId, categorySource: 'transfer', transferPairId: pair.outflowId })
      .where(eq(transactions.id, pair.inflowId));
  }

  return pairs.length;
}

/** The owner categorizing a transaction by hand. Sync will not override it. */
export async function setManualCategory(
  transactionId: string,
  categorySlug: string,
): Promise<void> {
  // The taxonomy is part of the schema contract, so guarantee it rather than
  // assuming some earlier call happened to create it.
  await seedCategories();
  const slugToId = await categoryIdBySlug();
  const categoryId = slugToId.get(categorySlug);
  if (!categoryId) throw new Error(`No such category: ${categorySlug}`);

  await db
    .update(transactions)
    .set({ categoryId, categorySource: 'manual', transferPairId: null })
    .where(eq(transactions.id, transactionId));
}

/**
 * Record that part of a transaction was someone else's share.
 *
 * The owner's share keeps the transaction's own category; the remainder
 * becomes Reimbursement. Both are written in one go, replacing any earlier
 * split, so a transaction can never end up with parts from two different
 * attempts — which would not reconcile, and `totals()` would then refuse to
 * count the transaction at all.
 */
export async function setReimbursementSplit(
  transactionId: string,
  ownShare: bigint,
): Promise<void> {
  await seedCategories();
  const slugToId = await categoryIdBySlug();
  const idToSlug = new Map([...slugToId].map(([slug, id]) => [id, slug]));

  const [txn] = await db
    .select()
    .from(transactions)
    .where(eq(transactions.id, transactionId))
    .limit(1);
  if (!txn) throw new Error('No such transaction.');

  const ownSlug =
    (txn.categoryId ? idToSlug.get(txn.categoryId) : null) ?? 'other_spending';

  const parts = reimbursementSplit({
    amount: txn.amount,
    ownShare,
    // A reimbursement split of an uncategorized transaction would leave the
    // owner's share in a bucket that counts as nothing, so it lands in Other.
    ownCategorySlug: ownSlug === 'uncategorized' ? 'other_spending' : ownSlug,
  });

  await db.delete(transactionSplits).where(eq(transactionSplits.transactionId, transactionId));

  for (const part of parts) {
    const categoryId = slugToId.get(part.categorySlug);
    if (!categoryId) throw new Error(`No such category: ${part.categorySlug}`);
    await db.insert(transactionSplits).values({ transactionId, categoryId, amount: part.amount });
  }

  /*
   * Pin the category so a resync or a rule cannot move it out from under the
   * split. As 'split', not 'manual', unless the owner had already chosen it:
   * splitting a charge says who paid, not what it was, and a pinned guess
   * must not be learned from as though the owner had decided it.
   */
  const ownCategoryId = slugToId.get(parts[0].categorySlug);
  if (ownCategoryId) {
    await db
      .update(transactions)
      .set({ categoryId: ownCategoryId, categorySource: txn.categorySource === 'manual' ? 'manual' : 'split' })
      .where(eq(transactions.id, transactionId));
  }
}

export async function clearSplits(transactionId: string): Promise<void> {
  await db.delete(transactionSplits).where(eq(transactionSplits.transactionId, transactionId));
  // The pin existed only for the split. Without it the category is derived
  // again like any other; an owner's own choice ('manual') stays.
  await db
    .update(transactions)
    .set({ categorySource: null })
    .where(and(eq(transactions.id, transactionId), eq(transactions.categorySource, 'split')));
}

/** The parts of a transaction, if it has been split. */
export async function getSplits(transactionId: string) {
  return db
    .select({
      id: transactionSplits.id,
      amount: transactionSplits.amount,
      categoryName: categories.name,
      categorySlug: categories.slug,
      categoryKind: categories.kind,
    })
    .from(transactionSplits)
    .innerJoin(categories, eq(categories.id, transactionSplits.categoryId))
    .where(eq(transactionSplits.transactionId, transactionId));
}

/** Hide from spending and income totals, but keep in history (spec §25). */
export async function setExcluded(transactionId: string, excluded: boolean): Promise<void> {
  await db
    .update(transactions)
    .set({ excludedFromSpending: excluded })
    .where(eq(transactions.id, transactionId));
}

export { and, inArray, isNotNull };
