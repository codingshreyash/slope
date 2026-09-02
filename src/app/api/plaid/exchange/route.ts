import { NextResponse } from 'next/server';
import { requireUnlockedApi } from '@/lib/auth/api-guard';
import { linkItem, syncAndClassify } from '@/lib/plaid/sync';
import { plaidErrorResponse } from '@/lib/plaid/errors';

/**
 * Exchange a public token for an access token and pull the first sync.
 *
 * The access token is sealed before it touches the database and is never part
 * of this response (spec §17).
 */
// A newly linked institution is fetched live, and one item can take 35s.
export const maxDuration = 300;

export async function POST(request: Request) {
  const guard = await requireUnlockedApi(request, 'plaid:exchange', 10);
  if ('response' in guard) return guard.response;

  try {
    const body = (await request.json()) as { publicToken?: unknown };
    if (typeof body.publicToken !== 'string') {
      return NextResponse.json({ error: 'Missing public token.' }, { status: 400 });
    }

    const { plaidItemId } = await linkItem(body.publicToken);

    // Plaid may still be preparing transactions for a brand-new Item. That is
    // reported as a warning on the result, not a failure of the connection.
    const { results, classification } = await syncAndClassify(plaidItemId);
    return NextResponse.json({ ok: true, result: results[0], classification });
  } catch (error) {
    return plaidErrorResponse(error);
  }
}
