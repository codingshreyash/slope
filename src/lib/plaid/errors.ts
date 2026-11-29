import { NextResponse } from 'next/server';
import { PlaidError, PlaidNotConfiguredError } from './client';

/**
 * Turn a failure into something the user can act on, without leaking internals.
 *
 * Plaid's `display_message` is written for end users and is safe to show. Its
 * `error_message` is not user-facing but describes the failure rather than the
 * user's data, so it is shown when nothing better exists. Anything that is not
 * a PlaidError becomes a generic 500 — an unexpected error may carry a query, a
 * connection string, or a provider payload (spec §18, Principle 4).
 */
export function plaidErrorResponse(error: unknown): NextResponse {
  if (error instanceof PlaidNotConfiguredError) {
    return NextResponse.json({ error: error.message }, { status: 503 });
  }

  if (error instanceof PlaidError) {
    if (error.needsReconnect) {
      return NextResponse.json(
        { error: 'Reconnect required.', code: error.code },
        { status: 409 },
      );
    }
    return NextResponse.json(
      { error: error.displayMessage ?? error.message, code: error.code },
      { status: 502 },
    );
  }

  console.error('[plaid] unexpected failure:', error instanceof Error ? error.name : 'unknown');
  return NextResponse.json({ error: 'Something went wrong.' }, { status: 500 });
}
