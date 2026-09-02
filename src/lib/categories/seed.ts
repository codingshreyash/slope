/**
 * Seeding the system taxonomy.
 *
 * Separate from apply.ts (which is server-only) so the migration runner can
 * call it: the system categories are part of the schema contract, not
 * application state. Every transaction points at one, so a database without
 * them is not a valid database.
 *
 * Idempotent — safe on every migrate and every classification pass.
 */

import { db } from '@/db';
import { categories } from '@/db/schema';
import { SYSTEM_CATEGORIES } from './taxonomy';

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
