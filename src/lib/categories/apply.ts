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
import { and, eq, inArray, isNotNull, ne, or } from 'drizzle-orm';
import { db } from '@/db';
import { categories, categorizationRules, transactions } from '@/db/schema';
import { classify, type Rule } from './classify';
import { SYSTEM_CATEGORIES, TRANSFER } from './taxonomy';
import { matchTransfers } from '@/lib/transfers/match';

/** Insert the system taxonomy. Safe to run on every boot. */
export async function seedCategories(): Promise<void> {
  for (const category of SYSTEM_CATEGORIES) {
    await db
      .insert(categories)
      .values({ ...category, isSystem: true })
      .onConflictDoUpdate({
        target: categories.slug,
        set: { name: category.name, kind: category.kind, sortOrder: category.sortOrder },
      });
  }
}

async function categoryIdBySlug(): Promise<Map<string, string>> {
  const rows = await db.select({ id: categories.id, slug: categories.slug }).from(categories);
  return new Map(rows.map((r) => [r.slug, r.id]));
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

  for (const row of rows) {
    const manualSlug =
      row.categorySource === 'manual' && row.categoryId
        ? (idToSlug.get(row.categoryId) ?? null)
        : null;

    const result = classify(
      {
        merchantName: row.merchantName,
        originalDescription: row.originalDescription,
        providerCategoryPrimary: row.providerCategoryPrimary,
        providerCategoryDetailed: row.providerCategoryDetailed,
      },
      rules,
      manualSlug,
    );

    const categoryId = slugToId.get(result.categorySlug);
    if (!categoryId) continue;

    if (row.categoryId !== categoryId || row.categorySource !== result.source) {
      await db
        .update(transactions)
        .set({ categoryId, categorySource: result.source })
        .where(eq(transactions.id, row.id));
    }

    summary.categorized += 1;
    if (result.source === 'rule') summary.byRule += 1;
    if (result.categorySlug === 'uncategorized') summary.uncategorized += 1;
  }

  summary.transferPairs = await applyTransferMatching(slugToId);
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
    .where(or(ne(transactions.categorySource, 'manual'), eq(transactions.categorySource, '')));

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
  const slugToId = await categoryIdBySlug();
  const categoryId = slugToId.get(categorySlug);
  if (!categoryId) throw new Error(`No such category: ${categorySlug}`);

  await db
    .update(transactions)
    .set({ categoryId, categorySource: 'manual', transferPairId: null })
    .where(eq(transactions.id, transactionId));
}

/** Hide from spending and income totals, but keep in history (spec §25). */
export async function setExcluded(transactionId: string, excluded: boolean): Promise<void> {
  await db
    .update(transactions)
    .set({ excludedFromSpending: excluded })
    .where(eq(transactions.id, transactionId));
}

export { and, inArray, isNotNull };
