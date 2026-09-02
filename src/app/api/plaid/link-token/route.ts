import { NextResponse } from 'next/server';
import { db } from '@/db';
import { plaidItems } from '@/db/schema';
import { eq } from 'drizzle-orm';
import { requireUnlockedApi } from '@/lib/auth/api-guard';
import { env } from '@/lib/env';
import { createLinkToken } from '@/lib/plaid/client';
import { openAccessToken } from '@/lib/plaid/sync';
import { plaidErrorResponse } from '@/lib/plaid/errors';

/**
 * Mint a Link token.
 *
 * With `plaidItemId`, this is Link's update mode: the same connection is
 * re-authenticated rather than duplicated, which is what "Reconnect required"
 * needs. Without it, a new institution is being connected.
 */
export async function POST(request: Request) {
  const guard = await requireUnlockedApi(request, 'plaid:link-token', 10);
  if ('response' in guard) return guard.response;

  try {
    const body = (await request.json().catch(() => ({}))) as {
      plaidItemId?: unknown;
      accountSelection?: unknown;
    };

    let accessToken: string | undefined;
    if (typeof body.plaidItemId === 'string') {
      const [item] = await db
        .select()
        .from(plaidItems)
        .where(eq(plaidItems.id, body.plaidItemId))
        .limit(1);
      if (!item) return NextResponse.json({ error: 'No such connection.' }, { status: 404 });
      accessToken = openAccessToken(item.accessToken);
    }

    const linkToken = await createLinkToken({
      userId: guard.user.id,
      accessToken,
      accountSelection: body.accountSelection === true,
      redirectUri: env().PLAID_REDIRECT_URI,
    });
    // The Link token is a short-lived, single-purpose credential meant for the
    // browser. The access token it may later produce is not, and never leaves
    // the server.
    return NextResponse.json({ linkToken });
  } catch (error) {
    return plaidErrorResponse(error);
  }
}
