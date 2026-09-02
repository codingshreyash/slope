'use server';

import { revalidatePath } from 'next/cache';
import { requireUnlocked } from '@/lib/auth/guard';
import { markAllRead, setPreference } from '@/lib/notifications/service';
import { NOTIFICATION_TYPES } from '@/lib/notifications/evaluate';

export async function updatePreference(formData: FormData): Promise<void> {
  await requireUnlocked();
  const type = String(formData.get('type') ?? '');
  const enabled = formData.get('enabled') === 'true';
  if (!NOTIFICATION_TYPES.includes(type as (typeof NOTIFICATION_TYPES)[number])) return;

  await setPreference(type, enabled);
  revalidatePath('/notifications');
}

export async function readAll(): Promise<void> {
  await requireUnlocked();
  await markAllRead();
  revalidatePath('/notifications');
}
