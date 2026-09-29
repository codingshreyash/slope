'use server';

import { revalidatePath } from 'next/cache';
import { db } from '@/db';
import { users } from '@/db/schema';
import { requireUnlocked } from '@/lib/auth/guard';
import { applyClassification } from '@/lib/categories/apply';

/**
 * Save how the owner's name appears on payments, then re-classify, so a Zelle
 * to their own account becomes a transfer across all of history at once.
 */
export async function saveTransferNames(formData: FormData): Promise<void> {
  await requireUnlocked();

  const names = String(formData.get('names') ?? '')
    .split(/[,\n]/)
    .map((n) => n.trim().replace(/\s+/g, ' ').slice(0, 60))
    .filter((n) => n.length > 1)
    .slice(0, 6);

  // Single-user: the one owner row.
  await db.update(users).set({ transferNames: [...new Set(names)] });
  await applyClassification();

  revalidatePath('/settings');
  revalidatePath('/transactions');
  revalidatePath('/cash-flow');
  revalidatePath('/');
}
