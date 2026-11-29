import { NextResponse } from 'next/server';
import { requireUnlockedApi } from '@/lib/auth/api-guard';
import { SyncBusyError, syncAndClassify } from '@/lib/plaid/sync';
import { plaidErrorResponse } from '@/lib/plaid/errors';

/**
 * Manual sync. No queue, no worker, no scheduler — a personal deployment syncs
 * when its owner asks it to, and a request is enough.
 */
/*
 * Live balances mean waiting on the banks themselves, which measured 60s
 * across four institutions — one of them 34s alone. Someone tapped Sync and
 * wants a current number, so the wait is the honest cost; the default ceiling
 * is not enough room for it.
 */
export const maxDuration = 300;

export async function POST(request: Request) {
  const guard = await requireUnlockedApi(request, 'plaid:sync', 10);
  if ('response' in guard) return guard.response;

  try {
    const body = (await request.json().catch(() => ({}))) as {
      plaidItemId?: unknown;
      live?: unknown;
    };

    /*
     * `live: false` asks the institutions for their cached balances, which
     * come back in seconds rather than the better part of a minute. That is
     * what opening the app uses: nobody is watching, and a figure a few hours
     * old shown immediately beats a current one that arrives after the screen
     * has already been read. Tapping Sync still fetches live, because then
     * somebody is waiting for exactly that.
     */
    const live = body.live !== false;

    const { results, classification, snapshots } = await syncAndClassify(
      typeof body.plaidItemId === 'string' ? body.plaidItemId : undefined,
      { live },
    );

    return NextResponse.json({ ok: true, results, classification, snapshots });
  } catch (error) {
    /*
     * 409, not 500: nothing is broken, the work is already happening. The
     * refresh that fires on app open can start one of these, so pressing Sync
     * a second later is an ordinary thing to do.
     */
    if (error instanceof SyncBusyError) {
      return NextResponse.json({ error: 'A sync is already running.' }, { status: 409 });
    }
    return plaidErrorResponse(error);
  }
}
