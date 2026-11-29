'use server';

import { revalidatePath } from 'next/cache';
import { and, eq, sql } from 'drizzle-orm';
import { ruleMatches } from '@/lib/categories/classify';
import { db } from '@/db';
import { categories, categorizationRules, transactions } from '@/db/schema';
import { requireUnlocked } from '@/lib/auth/guard';
import {
  applyClassification,
  clearSplits,
  setExcluded,
  setManualCategory,
  setReimbursementSplit,
} from '@/lib/categories/apply';
import { fromDecimal } from '@/lib/money';
import { SplitError } from '@/lib/categories/splits';

/**
 * Server actions for categorizing.
 *
 * Each one re-checks the session. The (app) layout guards page rendering, but
 * a server action is its own entry point and must not rely on a check that
 * happened during some earlier render.
 */

export async function categorizeTransaction(formData: FormData): Promise<void> {
  await requireUnlocked();

  const transactionId = String(formData.get('transactionId') ?? '');
  const categorySlug = String(formData.get('categorySlug') ?? '');
  const alsoCreateRule = formData.get('createRule') === 'on';
  const ruleValue = String(formData.get('ruleValue') ?? '').trim();

  if (!transactionId || !categorySlug) return;

  await setManualCategory(transactionId, categorySlug);

  if (alsoCreateRule && ruleValue) {
    const [category] = await db
      .select()
      .from(categories)
      .where(eq(categories.slug, categorySlug))
      .limit(1);

    if (category) {
      await db.insert(categorizationRules).values({
        // Description matching, because Plaid leaves merchant_name null on
        // exactly the transactions that need a rule.
        matcherType: 'description_contains',
        matcherValue: ruleValue,
        categoryId: category.id,
        priority: 100,
      });
      // Apply it to history immediately — that is what "always categorize
      // this as Dining" means to the person who just asked for it.
      await applyClassification();
    }
  }

  revalidatePath('/transactions');
  revalidatePath('/');
}

/**
 * Set one transaction's category. Called straight from the picker, so a tap
 * is a save; there is no separate confirm step to forget.
 */
export async function setCategory(transactionId: string, categorySlug: string): Promise<void> {
  await requireUnlocked();
  if (!transactionId || !categorySlug) return;
  await setManualCategory(transactionId, categorySlug);
  // Re-derive the rest, so other unknown charges from this merchant follow
  // the owner's choice now rather than at the next sync.
  await applyClassification();
  revalidatePath('/transactions');
  revalidatePath('/cash-flow');
  revalidatePath('/');
}

/**
 * File every transaction whose description contains `matchText` under a
 * category, past and future. Returns how many transactions it now covers, so
 * the owner sees what the rule did.
 */
export async function addRule(categorySlug: string, matchText: string): Promise<{ matched: number }> {
  await requireUnlocked();
  const value = matchText.trim().slice(0, 80);
  // A rule for "transfer" or "uncategorized" would be a rule to know nothing.
  if (!value || ['transfer', 'uncategorized'].includes(categorySlug)) return { matched: 0 };

  const [category] = await db.select().from(categories).where(eq(categories.slug, categorySlug)).limit(1);
  if (!category) return { matched: 0 };

  const [rule] = await db
    .insert(categorizationRules)
    .values({ matcherType: 'description_contains', matcherValue: value, categoryId: category.id, priority: 100 })
    .returning();
  await applyClassification();

  // Counted with the classifier's own matcher, so the number cannot disagree
  // with what the rule actually did.
  const filed = await db
    .select({ merchantName: transactions.merchantName, originalDescription: transactions.originalDescription })
    .from(transactions)
    .where(and(eq(transactions.categoryId, category.id), eq(transactions.categorySource, 'rule')));
  const matcher = { ...rule, categorySlug };
  const matched = filed.filter((t) =>
    ruleMatches(matcher, { ...t, providerCategoryPrimary: null, providerCategoryDetailed: null }),
  ).length;

  revalidatePath('/transactions');
  revalidatePath('/cash-flow');
  revalidatePath('/settings/rules');
  revalidatePath('/');
  return { matched };
}

export async function toggleExclusion(formData: FormData): Promise<void> {
  await requireUnlocked();

  const transactionId = String(formData.get('transactionId') ?? '');
  const excluded = formData.get('excluded') === 'true';
  if (!transactionId) return;

  await setExcluded(transactionId, excluded);
  revalidatePath('/transactions');
  revalidatePath('/');
}

/**
 * Record that part of a transaction was someone else's share.
 *
 * The amount arrives as typed text, so it goes through the same exact decimal
 * parser as every other money value — never `parseFloat`.
 */
export async function splitForReimbursement(formData: FormData): Promise<void> {
  await requireUnlocked();

  const transactionId = String(formData.get('transactionId') ?? '');
  const ownShare = String(formData.get('ownShare') ?? '').trim();
  const currency = String(formData.get('currency') ?? 'USD');
  if (!transactionId || !ownShare) return;

  try {
    await setReimbursementSplit(transactionId, fromDecimal(ownShare, currency).minor);
  } catch (error) {
    // A bad share is user error, not a crash. The detail page re-renders with
    // the transaction unchanged.
    if (!(error instanceof SplitError) && !(error instanceof Error)) throw error;
    return;
  }

  revalidatePath('/transactions');
  revalidatePath('/cash-flow');
  revalidatePath('/');
}

export async function removeSplit(formData: FormData): Promise<void> {
  await requireUnlocked();
  const transactionId = String(formData.get('transactionId') ?? '');
  if (!transactionId) return;

  await clearSplits(transactionId);
  await applyClassification();
  revalidatePath('/transactions');
  revalidatePath('/cash-flow');
  revalidatePath('/');
}

export async function deleteRule(formData: FormData): Promise<void> {
  await requireUnlocked();

  const ruleId = String(formData.get('ruleId') ?? '');
  if (!ruleId) return;

  await db.delete(categorizationRules).where(eq(categorizationRules.id, ruleId));
  await applyClassification();
  revalidatePath('/settings/rules');
  revalidatePath('/transactions');
}

export async function reclassifyAll(): Promise<void> {
  await requireUnlocked();
  await applyClassification();
  revalidatePath('/transactions');
  revalidatePath('/');
}

/** "It was all mine": stop suggesting a split for this transaction. */
export async function dismissSplitPrompt(formData: FormData): Promise<void> {
  await requireUnlocked();
  const transactionId = String(formData.get('transactionId') ?? '');
  if (!transactionId) return;

  await db
    .update(transactions)
    .set({ splitPromptDismissed: true, updatedAt: new Date() })
    .where(eq(transactions.id, transactionId));
  revalidatePath(`/transactions/${transactionId}`);
  revalidatePath('/transactions');
  revalidatePath('/');
}

/**
 * The "Always file … this way" switch on a transaction.
 *
 * On, it is `addRule`. Off, it removes the rule that is filing this merchant,
 * which is the half the old "Make it a rule" button never had: a rule could be
 * created from a transaction but only unmade from Settings, so the control
 * that created it could not undo it.
 *
 * Re-classification runs either way, so turning the switch off puts the
 * affected transactions back under whatever would have categorized them.
 */
export async function setAlwaysRule(formData: FormData): Promise<void> {
  await requireUnlocked();

  const on = formData.get('on') === 'true';
  const matchText = String(formData.get('match') ?? '').trim().slice(0, 80);
  const categorySlug = String(formData.get('categorySlug') ?? '');
  if (!matchText) return;

  if (on) {
    await addRule(categorySlug, matchText);
    return;
  }

  const [category] = await db.select().from(categories).where(eq(categories.slug, categorySlug)).limit(1);
  if (!category) return;

  await db
    .delete(categorizationRules)
    .where(
      and(
        eq(categorizationRules.categoryId, category.id),
        eq(categorizationRules.matcherValue, matchText),
      ),
    );
  await applyClassification();

  revalidatePath('/transactions');
  revalidatePath('/cash-flow');
  revalidatePath('/settings/rules');
  revalidatePath('/');
}

/**
 * Commit a swipe-triage decision on a single transaction, optionally creating a
 * `description_contains` rule and cascading classification to similar charges.
 */
export async function triageTransaction(input: {
  transactionId: string;
  categorySlug: string;
  createRule?: boolean;
  ruleValue?: string;
}): Promise<{ autoResolvedCount: number }> {
  await requireUnlocked();

  const { transactionId, categorySlug, createRule = false, ruleValue } = input;
  if (!transactionId || !categorySlug) return { autoResolvedCount: 0 };

  if (categorySlug === 'uncategorized') {
    await setManualCategory(transactionId, categorySlug);
    await db
      .update(transactions)
      .set({ categorySource: null, triageSkippedAt: null, updatedAt: new Date() })
      .where(eq(transactions.id, transactionId));
    revalidatePath('/transactions');
    revalidatePath('/cash-flow');
    revalidatePath('/');
    return { autoResolvedCount: 0 };
  }

  const [{ count: beforeUncat }] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(transactions)
    .innerJoin(categories, eq(categories.id, transactions.categoryId))
    .where(eq(categories.kind, 'uncategorized'));

  await setManualCategory(transactionId, categorySlug);

  const trimmedRule = ruleValue?.trim().slice(0, 80) ?? '';
  if (createRule && trimmedRule && categorySlug !== 'transfer') {
    const [category] = await db
      .select()
      .from(categories)
      .where(eq(categories.slug, categorySlug))
      .limit(1);

    if (category) {
      await db.insert(categorizationRules).values({
        matcherType: 'description_contains',
        matcherValue: trimmedRule,
        categoryId: category.id,
        priority: 100,
      });
    }
  }

  await applyClassification();

  const [{ count: afterUncat }] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(transactions)
    .innerJoin(categories, eq(categories.id, transactions.categoryId))
    .where(eq(categories.kind, 'uncategorized'));

  const autoResolvedCount = Math.max(0, beforeUncat - afterUncat - 1);

  revalidatePath('/transactions');
  revalidatePath('/cash-flow');
  if (createRule) revalidatePath('/settings/rules');
  revalidatePath('/');

  return { autoResolvedCount };
}

/**
 * Defer a transaction in the triage queue so it moves to the back of the line.
 */
export async function skipTriageTransaction(transactionId: string): Promise<void> {
  await requireUnlocked();
  if (!transactionId) return;

  await db
    .update(transactions)
    .set({ triageSkippedAt: new Date(), updatedAt: new Date() })
    .where(eq(transactions.id, transactionId));

  revalidatePath('/transactions');
}

/**
 * Split an outflow transaction 50/50 between the owner's share and
 * Reimbursement directly from the triage deck.
 */
export async function splitTriageTransaction(transactionId: string): Promise<void> {
  await requireUnlocked();
  if (!transactionId) return;

  const [txn] = await db
    .select({ id: transactions.id, amount: transactions.amount })
    .from(transactions)
    .where(eq(transactions.id, transactionId))
    .limit(1);
  if (!txn || txn.amount >= 0n) return;

  const ownShare = -txn.amount / 2n;
  await setReimbursementSplit(transactionId, ownShare);

  await db
    .update(transactions)
    .set({
      classificationCandidates: null,
      triageSkippedAt: null,
      updatedAt: new Date(),
    })
    .where(eq(transactions.id, transactionId));

  revalidatePath('/transactions');
  revalidatePath('/cash-flow');
  revalidatePath('/');
}
