/**
 * Sealing and opening Plaid access tokens.
 *
 * Separate from sync.ts so that migration and maintenance scripts running
 * under plain Node can use it — sync.ts imports `server-only`, which throws
 * outside Next's server bundle.
 *
 * The context string is what binds a ciphertext to this purpose: a token
 * sealed here cannot be opened as anything else (see lib/crypto.ts).
 */

import { open, seal } from '@/lib/crypto';
import { env } from '@/lib/env';

const TOKEN_CONTEXT = 'plaid_access_token';

export function sealAccessToken(token: string): string {
  return seal(token, TOKEN_CONTEXT, env().SLOPE_ENCRYPTION_KEY);
}

export function openAccessToken(sealed: string): string {
  return open(sealed, TOKEN_CONTEXT, env().SLOPE_ENCRYPTION_KEY);
}
