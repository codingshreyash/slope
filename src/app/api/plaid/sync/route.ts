import { NextResponse } from 'next/server';
import { requireUnlockedApi } from '@/lib/auth/api-guard';
import { syncAllItems, syncItemById } from '@/lib/plaid/sync';
import { plaidErrorResponse } from '@/lib/plaid/errors';

/**
 * Manual sync. No queue, no worker, no scheduler — a personal deployment syncs
 * when its owner asks it to, and a request is enough.
 */
export async function POST(request: Request) {
  const guard = await requireUnlockedApi(request, 'plaid:sync', 10);
  if ('response' in guard) return guard.response;

  try {
    const body = (await request.json().catch(() => ({}))) as { plaidItemId?: unknown };
    const results =
      typeof body.plaidItemId === 'string'
        ? [await syncItemById(body.plaidItemId)]
        : await syncAllItems();

    return NextResponse.json({ ok: true, results });
  } catch (error) {
    return plaidErrorResponse(error);
  }
}
