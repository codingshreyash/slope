'use server';

import { revalidatePath } from 'next/cache';
import { eq } from 'drizzle-orm';
import { db } from '@/db';
import { categories, categorizationRules } from '@/db/schema';
import { requireUnlocked } from '@/lib/auth/guard';
import { applyClassification, setExcluded, setManualCategory } from '@/lib/categories/apply';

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

export async function toggleExclusion(formData: FormData): Promise<void> {
  await requireUnlocked();

  const transactionId = String(formData.get('transactionId') ?? '');
  const excluded = formData.get('excluded') === 'true';
  if (!transactionId) return;

  await setExcluded(transactionId, excluded);
  revalidatePath('/transactions');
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
