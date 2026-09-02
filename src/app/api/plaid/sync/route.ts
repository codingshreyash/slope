import { NextResponse } from 'next/server';
import { requireUnlockedApi } from '@/lib/auth/api-guard';
import { syncAndClassify } from '@/lib/plaid/sync';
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
    const { results, classification, snapshots } = await syncAndClassify(
      typeof body.plaidItemId === 'string' ? body.plaidItemId : undefined,
    );

    return NextResponse.json({ ok: true, results, classification, snapshots });
  } catch (error) {
    return plaidErrorResponse(error);
  }
}
