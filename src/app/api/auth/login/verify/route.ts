import { NextResponse } from 'next/server';
import type { AuthenticationResponseJSON } from '@simplewebauthn/server';
import { createSession, currentSessionRow, markReauthenticated } from '@/lib/auth/session';
import { finishAuthentication } from '@/lib/auth/webauthn';
import { errorResponse, guardRequest } from '@/lib/auth/route-helpers';

/**
 * Handles both signing in and unlocking.
 *
 * If a session cookie is already present and belongs to the verified user, the
 * existing session is re-stamped rather than replaced — that is the difference
 * between "unlock after five minutes in the background" and "sign in again".
 */
export async function POST(request: Request) {
  const blocked = guardRequest(request, 'login:verify', 30);
  if (blocked) return blocked;

  try {
    const body = (await request.json()) as { response?: AuthenticationResponseJSON };
    if (!body.response) {
      return NextResponse.json({ error: 'Missing credential.' }, { status: 400 });
    }

    const { userId, credentialId } = await finishAuthentication(body.response);

    const existing = await currentSessionRow();
    if (existing && existing.userId === userId && existing.expiresAt.getTime() > Date.now()) {
      await markReauthenticated(existing.tokenHash);
    } else {
      await createSession(userId, credentialId);
    }

    return NextResponse.json({ ok: true });
  } catch (error) {
    return errorResponse(error);
  }
}
