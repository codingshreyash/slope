'use server';

import { eq } from 'drizzle-orm';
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
    // A full name: one word alone would match friends who share it.
    .filter((n) => n.split(' ').length >= 2)
    .slice(0, 6);

  // Single-user: the one owner row.
  await db.update(users).set({ transferNames: [...new Set(names)] });
  await applyClassification();

  revalidatePath('/settings');
  revalidatePath('/transactions');
  revalidatePath('/cash-flow');
  revalidatePath('/');
}

export async function saveDisplayName(formData: FormData): Promise<void> {
  const user = await requireUnlocked();
  const displayName = formData.get('displayName');
  if (typeof displayName !== 'string') return;
  const name = displayName.trim();
  if (!name || name.length > 60) return;

  await db.update(users).set({ displayName: name }).where(eq(users.id, user.id));
  revalidatePath('/', 'layout');
}
