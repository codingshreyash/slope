import 'server-only';
import { and, eq } from 'drizzle-orm';
import { db } from '@/db';
import { categories, categorizationRules } from '@/db/schema';

/**
 * Is a rule already filing this text under this category?
 *
 * A read, so it lives here rather than beside the server actions: exported
 * from a 'use server' module it would become a callable endpoint of its own,
 * and tests/security.test.ts is right to refuse one that never checks a
 * session.
 */
export async function findRule(categorySlug: string, matchText: string): Promise<boolean> {
  const value = matchText.trim().slice(0, 80);
  if (!value) return false;
  const rows = await db
    .select({ id: categorizationRules.id })
    .from(categorizationRules)
    .innerJoin(categories, eq(categories.id, categorizationRules.categoryId))
    .where(and(eq(categories.slug, categorySlug), eq(categorizationRules.matcherValue, value)))
    .limit(1);
  return rows.length > 0;
}
