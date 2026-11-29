import 'server-only';
import { NextResponse } from 'next/server';
import { getSessionState } from './session';
import { guardRequest } from './route-helpers';
import type { User } from '@/db/schema';

/**
 * Preamble for authenticated API routes: origin check, rate limit, and an
 * unlocked session. Returns either the user or the response to send instead.
 *
 * A locked session gets 401 like an anonymous one. The client's job is to send
 * the user to /unlock; the API's job is not to serve financial data to a
 * session that has been idle past the lock.
 */
export async function requireUnlockedApi(
  request: Request,
  bucket: string,
  limit = 30,
): Promise<{ user: User } | { response: NextResponse }> {
  const blocked = guardRequest(request, bucket, limit);
  if (blocked) return { response: blocked };

  const state = await getSessionState();
  if (state.status !== 'unlocked') {
    return {
      response: NextResponse.json({ error: 'Not authenticated.' }, { status: 401 }),
    };
  }
  return { user: state.user };
}
