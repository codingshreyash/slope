import 'server-only';
import { NextResponse } from 'next/server';
import { AuthError } from './webauthn';
import { OriginError, assertSameOrigin } from './session';
import { rateLimit } from '@/lib/rate-limit';

/**
 * Shared preamble for every auth endpoint: origin validation and a rate limit.
 *
 * Returns a response to send back, or null to continue.
 */
export function guardRequest(request: Request, bucket: string, limit = 20): NextResponse | null {
  try {
    assertSameOrigin(request);
  } catch (error) {
    if (error instanceof OriginError) {
      return NextResponse.json({ error: 'Bad origin.' }, { status: 403 });
    }
    throw error;
  }

  const result = rateLimit(bucket, limit, 60_000);
  if (!result.ok) {
    return NextResponse.json(
      { error: 'Too many attempts. Try again shortly.' },
      { status: 429, headers: { 'Retry-After': String(result.retryAfterSeconds) } },
    );
  }
  return null;
}

/**
 * Turn an error into a response without leaking internals.
 *
 * AuthError messages are written to be safe to show; anything else becomes a
 * generic 500, because an unexpected error may carry a query, a connection
 * string, or a provider payload (spec §18, Principle 4).
 */
export function errorResponse(error: unknown): NextResponse {
  if (error instanceof AuthError) {
    return NextResponse.json({ error: error.message }, { status: 400 });
  }
  console.error('[auth] unexpected failure:', error instanceof Error ? error.name : 'unknown');
  return NextResponse.json({ error: 'Something went wrong.' }, { status: 500 });
}
