'use server';

import { and, eq } from 'drizzle-orm';
import { revalidatePath } from 'next/cache';
import { db } from '@/db';
import { accountSnapshots } from '@/db/schema';
import { requireUnlocked } from '@/lib/auth/guard';

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const INT_STRING = /^-?\d+$/;

export async function fixTransitGap(formData: FormData): Promise<void> {
  await requireUnlocked();

  const accountId = String(formData.get('accountId') ?? '').trim();
  const date = String(formData.get('date') ?? '').trim();
  const balanceRaw = String(formData.get('balance') ?? '').trim();

  if (!accountId || !ISO_DATE.test(date) || !INT_STRING.test(balanceRaw)) {
    return;
  }

  await db
    .update(accountSnapshots)
    .set({ balance: BigInt(balanceRaw) })
    .where(and(eq(accountSnapshots.accountId, accountId), eq(accountSnapshots.date, date)));

  revalidatePath('/accounts');
  revalidatePath('/');
}
