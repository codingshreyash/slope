/**
 * Session handling.
 *
 * The cookie holds a 32-byte random token. The database holds only its
 * SHA-256, so a database dump cannot be replayed as a live session.
 *
 * Two independent gates, per spec §18:
 *   - expired  → the session no longer exists; sign in from scratch
 *   - locked   → the session exists but has been idle past LOCK_AFTER_MS;
 *                the user re-presents their passkey, staying signed in
 */

import 'server-only';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { and, eq, lt } from 'drizzle-orm';
import { cookies } from 'next/headers';
import { db } from '@/db';
import { sessions, users, type Session, type User } from '@/db/schema';
import { env } from '@/lib/env';

export const SESSION_COOKIE = 'slope_session';

/** Idle time after which the passkey must be presented again (spec §18). */
export const LOCK_AFTER_MS = 5 * 60 * 1000;

/** Absolute session lifetime. Beyond this, a full sign-in is required. */
export const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;

export type SessionState =
  | { status: 'anonymous' }
  | { status: 'locked'; session: Session; user: User }
  | { status: 'unlocked'; session: Session; user: User };

function hashToken(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex');
}

/**
 * Mint a session and set its cookie. Returns nothing useful on purpose — the
 * raw token must not travel anywhere except the Set-Cookie header.
 */
export async function createSession(userId: string, credentialId: string): Promise<void> {
  const token = randomBytes(32).toString('base64url');
  const now = new Date();

  await db.insert(sessions).values({
    tokenHash: hashToken(token),
    userId,
    credentialId,
    createdAt: now,
    lastAuthAt: now,
    lastSeenAt: now,
    expiresAt: new Date(now.getTime() + SESSION_TTL_MS),
  });

  const jar = await cookies();
  jar.set(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: new URL(env().SLOPE_ORIGIN).protocol === 'https:',
    path: '/',
    maxAge: Math.floor(SESSION_TTL_MS / 1000),
  });
}

/**
 * Read the current session.
 *
 * `touch: true` (the default for page and API traffic) slides the idle window
 * forward. Pass `touch: false` for anything that must observe the true idle
 * time, such as the lock screen itself.
 */
export async function getSessionState({ touch = true } = {}): Promise<SessionState> {
  const jar = await cookies();
  const token = jar.get(SESSION_COOKIE)?.value;
  if (!token) return { status: 'anonymous' };

  const rows = await db
    .select({ session: sessions, user: users })
    .from(sessions)
    .innerJoin(users, eq(users.id, sessions.userId))
    .where(eq(sessions.tokenHash, hashToken(token)))
    .limit(1);

  const row = rows[0];
  if (!row) return { status: 'anonymous' };

  const now = new Date();
  if (row.session.expiresAt.getTime() <= now.getTime()) {
    await db.delete(sessions).where(eq(sessions.tokenHash, row.session.tokenHash));
    return { status: 'anonymous' };
  }

  const idleMs = now.getTime() - row.session.lastSeenAt.getTime();
  if (idleMs > LOCK_AFTER_MS) {
    return { status: 'locked', session: row.session, user: row.user };
  }

  if (touch) {
    await db
      .update(sessions)
      .set({ lastSeenAt: now })
      .where(eq(sessions.tokenHash, row.session.tokenHash));
  }

  return { status: 'unlocked', session: row.session, user: row.user };
}

/** Record a fresh passkey verification without minting a new session. */
export async function markReauthenticated(tokenHash: string): Promise<void> {
  const now = new Date();
  await db
    .update(sessions)
    .set({ lastAuthAt: now, lastSeenAt: now })
    .where(eq(sessions.tokenHash, tokenHash));
}

/** Look up a session row by its cookie without touching or unlocking it. */
export async function currentSessionRow(): Promise<Session | null> {
  const jar = await cookies();
  const token = jar.get(SESSION_COOKIE)?.value;
  if (!token) return null;
  const rows = await db
    .select()
    .from(sessions)
    .where(eq(sessions.tokenHash, hashToken(token)))
    .limit(1);
  return rows[0] ?? null;
}

export async function destroySession(): Promise<void> {
  const jar = await cookies();
  const token = jar.get(SESSION_COOKIE)?.value;
  if (token) {
    await db.delete(sessions).where(eq(sessions.tokenHash, hashToken(token)));
  }
  jar.delete(SESSION_COOKIE);
}

/** Housekeeping for the daily cron. Expired rows are dead weight and risk. */
export async function pruneExpiredSessions(): Promise<number> {
  const deleted = await db
    .delete(sessions)
    .where(lt(sessions.expiresAt, new Date()))
    .returning({ tokenHash: sessions.tokenHash });
  return deleted.length;
}

/**
 * Origin check for state-changing requests. Slope's cookie is SameSite=Lax,
 * which already blocks cross-site POSTs in current browsers; this is the
 * belt-and-braces half (spec §18, "origin validation").
 */
export function assertSameOrigin(request: Request): void {
  const origin = request.headers.get('origin');
  if (!origin) throw new OriginError('Missing Origin header.');
  const expected = env().SLOPE_ORIGIN;
  const a = Buffer.from(origin);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) {
    throw new OriginError('Origin does not match this deployment.');
  }
}

export class OriginError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'OriginError';
  }
}

/** True when this deployment has no user yet, i.e. first-run setup. */
export async function isUnclaimed(): Promise<boolean> {
  const rows = await db.select({ id: users.id }).from(users).limit(1);
  return rows.length === 0;
}

export { and };
