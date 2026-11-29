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
import {
  categories,
  categorizationRules,
  subscriptions,
  transactionSplits,
  transactions,
  users,
} from '@/db/schema';
import type { CategorySource, Rule } from './classify';

/** Postgres takes 65535 parameters; this leaves room and keeps plans small. */
const UPDATE_CHUNK = 1_000;
import { TRANSFER, UNCATEGORIZED, kindOf } from './taxonomy';
import {
  learnMerchantCategories,
  learnMerchantDistributions,
  type KnownTransaction,
} from './history';
import { evaluateTransaction } from './engine';
import type { EngineDecision, SignalContext, TriagePair } from './types';
import { reimbursementSplit } from './splits';
import { seedCategories } from './seed';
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

async function loadSubscriptionMerchants(
  idToSlug: ReadonlyMap<string, string>,
): Promise<Map<string, string | null>> {
  const rows = await db
    .select({
      normalizedMerchant: subscriptions.normalizedMerchant,
      categoryId: subscriptions.categoryId,
    })
    .from(subscriptions);
  const map = new Map<string, string | null>();
  for (const r of rows) {
    map.set(r.normalizedMerchant, r.categoryId ? (idToSlug.get(r.categoryId) ?? null) : null);
  }
  return map;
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
  const subscriptionMerchants = await loadSubscriptionMerchants(idToSlug);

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

  const baseCtx: SignalContext = {
    rules,
    ownerNames,
    learned: new Map(),
    learnedDist: new Map(),
    subscriptionMerchants,
  };

  // First pass: every row on its own evidence (no history yet, so history never feeds itself).
  const pass1: Array<{ decision: EngineDecision; pinned: boolean }> = rows.map((row) => {
    if (row.categorySource === 'split' && row.categoryId) {
      const pinned = idToSlug.get(row.categoryId);
      if (pinned) {
        return {
          decision: {
            kind: 'confident',
            categorySlug: pinned,
            source: 'split',
            confidence: 1,
            reasons: ['Pinned by reimbursement split'],
          },
          pinned: true,
        };
      }
    }
    const manualSlug =
      row.categorySource === 'manual' && row.categoryId
        ? (idToSlug.get(row.categoryId) ?? null)
        : null;
    const decision = evaluateTransaction(
      {
        id: row.id,
        merchantName: row.merchantName,
        originalDescription: row.originalDescription,
        providerCategoryPrimary: row.providerCategoryPrimary,
        providerCategoryDetailed: row.providerCategoryDetailed,
        amount: row.amount,
      },
      baseCtx,
      manualSlug,
    );
    return { decision, pinned: manualSlug !== null };
  });

  /*
   * Second pass: learn from confident pass-1 outcomes only, then re-evaluate
   * non-pinned rows with full historical context.
   */
  const knownForHistory: KnownTransaction[] = [];
  for (const [i, row] of rows.entries()) {
    const d = pass1[i].decision;
    if (d.kind !== 'confident') continue;
    knownForHistory.push({
      merchantName: row.merchantName,
      description: row.originalDescription,
      categorySlug: d.categorySlug,
      kind: kindOf(d.categorySlug),
      amount: row.amount,
      source: d.source,
    });
  }

  const fullCtx: SignalContext = {
    rules,
    ownerNames,
    learned: learnMerchantCategories(knownForHistory),
    learnedDist: learnMerchantDistributions(knownForHistory),
    subscriptionMerchants,
  };

  const decisions: EngineDecision[] = rows.map((row, i) => {
    if (pass1[i].pinned) return pass1[i].decision;
    const d1 = pass1[i].decision;
    if (d1.kind === 'confident' && (d1.source === 'rule' || d1.source === 'transfer')) {
      return d1;
    }
    return evaluateTransaction(
      {
        id: row.id,
        merchantName: row.merchantName,
        originalDescription: row.originalDescription,
        providerCategoryPrimary: row.providerCategoryPrimary,
        providerCategoryDetailed: row.providerCategoryDetailed,
        amount: row.amount,
      },
      fullCtx,
      null,
    );
  });

  const changed = new Map<
    string,
    { categoryId: string; source: CategorySource; ids: string[] }
  >();
  const ambiguousUpdates: Array<{ id: string; categoryId: string; pair: TriagePair }> = [];

  for (const [i, row] of rows.entries()) {
    const decision = decisions[i];
    if (decision.kind === 'confident') {
      const categoryId = slugToId.get(decision.categorySlug);
      if (!categoryId) continue;

      if (
        row.categoryId !== categoryId ||
        row.categorySource !== decision.source ||
        row.classificationCandidates !== null
      ) {
        const key = `${categoryId}:${decision.source}`;
        const bucket = changed.get(key);
        if (bucket) bucket.ids.push(row.id);
        else changed.set(key, { categoryId, source: decision.source, ids: [row.id] });
      }

      summary.categorized += 1;
      if (decision.source === 'rule') summary.byRule += 1;
    } else {
      const categoryId = slugToId.get(UNCATEGORIZED);
      if (!categoryId) continue;

      if (decision.kind === 'ambiguous') {
        const pairChanged =
          JSON.stringify(row.classificationCandidates) !== JSON.stringify(decision.pair);
        if (row.categoryId !== categoryId || row.categorySource !== 'provider' || pairChanged) {
          ambiguousUpdates.push({ id: row.id, categoryId, pair: decision.pair });
        }
      } else {
        if (
          row.categoryId !== categoryId ||
          row.categorySource !== 'provider' ||
          row.classificationCandidates !== null
        ) {
          const key = `${categoryId}:provider`;
          const bucket = changed.get(key);
          if (bucket) bucket.ids.push(row.id);
          else changed.set(key, { categoryId, source: 'provider', ids: [row.id] });
        }
      }
      summary.categorized += 1;
    }
  }

  for (const { categoryId, source, ids } of changed.values()) {
    const pinnedSince =
      source === 'manual' || source === 'split'
        ? undefined
        : or(
            isNull(transactions.categorySource),
            notInArray(transactions.categorySource, ['manual', 'split']),
          );

    for (let i = 0; i < ids.length; i += UPDATE_CHUNK) {
      const slice = ids.slice(i, i + UPDATE_CHUNK);
      await db
        .update(transactions)
        .set({ categoryId, categorySource: source, classificationCandidates: null })
        .where(
          pinnedSince
            ? and(inArray(transactions.id, slice), pinnedSince)
            : inArray(transactions.id, slice),
        );
    }
  }

  const unpinnedGuard = or(
    isNull(transactions.categorySource),
    notInArray(transactions.categorySource, ['manual', 'split']),
  );
  for (const upd of ambiguousUpdates) {
    await db
      .update(transactions)
      .set({
        categoryId: upd.categoryId,
        categorySource: 'provider',
        classificationCandidates: upd.pair,
      })
      .where(and(eq(transactions.id, upd.id), unpinnedGuard));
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
      .set({
        categoryId: transferId,
        categorySource: 'transfer',
        transferPairId: pair.inflowId,
        classificationCandidates: null,
      })
      .where(eq(transactions.id, pair.outflowId));
    await db
      .update(transactions)
      .set({
        categoryId: transferId,
        categorySource: 'transfer',
        transferPairId: pair.outflowId,
        classificationCandidates: null,
      })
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
    .set({
      categoryId,
      categorySource: 'manual',
      transferPairId: null,
      classificationCandidates: null,
      triageSkippedAt: null,
    })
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
