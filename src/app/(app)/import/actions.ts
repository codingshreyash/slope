'use server';

import { redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import { requireUnlocked } from '@/lib/auth/guard';
import { applyImport, discardImport, stageImport } from '@/lib/import/service';
import type { DateOrder } from '@/lib/import/normalize';

/** Statements are small; this bounds a hostile upload rather than a real one. */
const MAX_BYTES = 8 * 1024 * 1024;

export async function uploadStatement(formData: FormData): Promise<void> {
  await requireUnlocked();

  const file = formData.get('file');
  const accountId = String(formData.get('accountId') ?? '');
  const profileId = String(formData.get('profileId') ?? '');
  const dateOrderRaw = String(formData.get('dateOrder') ?? '');
  const dateOrder = ['iso', 'mdy', 'dmy'].includes(dateOrderRaw)
    ? (dateOrderRaw as DateOrder)
    : undefined;

  if (!(file instanceof File) || file.size === 0) redirect('/import?error=nofile');
  if (file.size > MAX_BYTES) redirect('/import?error=toolarge');
  if (!accountId || !profileId) redirect('/import?error=missing');

  let importId: string;
  try {
    const result = await stageImport({
      filename: file.name,
      csv: await file.text(),
      profileId,
      accountId,
      dateOrder,
    });
    importId = result.importId;
  } catch (error) {
    // The message describes the file's shape, never its contents.
    const message = error instanceof Error ? error.message : 'Could not read the file.';
    redirect(`/import?error=${encodeURIComponent(message)}`);
  }

  redirect(`/import/${importId}`);
}

export async function confirmImport(formData: FormData): Promise<void> {
  await requireUnlocked();

  const importId = String(formData.get('importId') ?? '');
  const includePossible = formData.get('includePossible') === 'on';
  if (!importId) return;

  await applyImport(importId, includePossible);

  revalidatePath('/transactions');
  revalidatePath('/cash-flow');
  revalidatePath('/');
  redirect('/import?done=1');
}

export async function cancelImport(formData: FormData): Promise<void> {
  await requireUnlocked();
  const importId = String(formData.get('importId') ?? '');
  if (!importId) return;
  await discardImport(importId);
  redirect('/import');
}
