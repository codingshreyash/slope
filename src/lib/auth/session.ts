/**
 * Cookie plumbing for sessions. All logic lives in session-core.ts; this file
 * only moves a token between the cookie jar and that module.
 */

import 'server-only';
import { timingSafeEqual } from 'node:crypto';
import { cookies } from 'next/headers';
import { env } from '@/lib/env';
import {
  LOCK_AFTER_MS,
  SESSION_TTL_MS,
  issueSession,
  reauthenticate,
  resolveSession,
  revokeSession,
  findSessionByToken,
  isUnclaimed as isUnclaimedFor,
  hasOwner,
  pruneExpiredSessions,
  type SessionState,
} from './session-core';

/** Exported so a test can forge and clear it. */
export const SESSION_COOKIE = 'slope_session';

/** Is this deployment claimable from the domain Slope is being served on? */
export async function isUnclaimed(): Promise<boolean> {
  return isUnclaimedFor(env().SLOPE_RP_ID);
}

export {
  LOCK_AFTER_MS,
  SESSION_TTL_MS,
  hasOwner,
  pruneExpiredSessions,
  reauthenticate as markReauthenticated,
  type SessionState,
};

function cookieOptions() {
  return {
    httpOnly: true,
    sameSite: 'lax' as const,
    secure: new URL(env().SLOPE_ORIGIN).protocol === 'https:',
    path: '/',
    maxAge: Math.floor(SESSION_TTL_MS / 1000),
  };
}

export async function createSession(userId: string, credentialId: string): Promise<void> {
  const { token } = await issueSession(userId, credentialId);
  const jar = await cookies();
  jar.set(SESSION_COOKIE, token, cookieOptions());
}

export async function getSessionState({ touch = true } = {}): Promise<SessionState> {
  const jar = await cookies();
  return resolveSession(jar.get(SESSION_COOKIE)?.value, { touch });
}

/** The current session row, without touching or unlocking it. */
export async function currentSessionRow() {
  const jar = await cookies();
  const token = jar.get(SESSION_COOKIE)?.value;
  return token ? findSessionByToken(token) : null;
}

export async function destroySession(): Promise<void> {
  const jar = await cookies();
  const token = jar.get(SESSION_COOKIE)?.value;
  if (token) await revokeSession(token);
  jar.delete(SESSION_COOKIE);
}

export class OriginError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'OriginError';
  }
}

/**
 * Origin check for state-changing requests. The session cookie is SameSite=Lax,
 * which already blocks cross-site POSTs in current browsers; this is the
 * belt-and-braces half (spec §18, "origin validation").
 */
export function assertSameOrigin(request: Request): void {
  const origin = request.headers.get('origin');
  if (!origin) throw new OriginError('Missing Origin header.');
  const a = Buffer.from(origin);
  const b = Buffer.from(env().SLOPE_ORIGIN);
  if (a.length !== b.length || !timingSafeEqual(a, b)) {
    throw new OriginError('Origin does not match this deployment.');
  }
}
