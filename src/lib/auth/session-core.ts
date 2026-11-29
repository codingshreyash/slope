/**
 * Session logic, independent of cookies and of Next's request context.
 *
 * Everything here takes an explicit token and an explicit `now`, which is what
 * makes the lock rule testable: a test can assert that a session idle for four
 * minutes is open and one idle for six is locked, without waiting six minutes
 * or faking a request.
 *
 * The cookie plumbing lives in session.ts and does nothing but call into this.
 */

import { createHash, randomBytes } from 'node:crypto';
import { eq, lt } from 'drizzle-orm';
import { db } from '@/db';
import { sessions, users, webauthnCredentials, type Session, type User } from '@/db/schema';

/** Idle time after which the passkey must be presented again (spec §18). */
export const LOCK_AFTER_MS = 5 * 60 * 1000;

/** Absolute session lifetime. Beyond this, a full sign-in is required. */
export const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;

export type SessionState =
  | { status: 'anonymous' }
  | { status: 'locked'; session: Session; user: User }
  | { status: 'unlocked'; session: Session; user: User };

export function hashToken(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex');
}

/**
 * Create a session row and return the raw token exactly once. The caller puts
 * it in a Set-Cookie header and nowhere else — only its hash is persisted, so
 * a database dump cannot be replayed as a live session.
 */
export async function issueSession(
  userId: string,
  credentialId: string | null,
  now = new Date(),
): Promise<{ token: string; expiresAt: Date }> {
  const token = randomBytes(32).toString('base64url');
  const expiresAt = new Date(now.getTime() + SESSION_TTL_MS);

  await db.insert(sessions).values({
    tokenHash: hashToken(token),
    userId,
    credentialId,
    createdAt: now,
    lastAuthAt: now,
    lastSeenAt: now,
    expiresAt,
  });

  return { token, expiresAt };
}

/**
 * Resolve a token to a session state.
 *
 * `touch` slides the idle window forward and is correct for ordinary page and
 * API traffic. The lock screen passes `touch: false`, because looking at the
 * lock screen must not count as activity — otherwise the app would never lock
 * while its own lock screen was open.
 *
 * An expired session is deleted on sight rather than left to accumulate.
 */
export async function resolveSession(
  token: string | undefined,
  { now = new Date(), touch = true }: { now?: Date; touch?: boolean } = {},
): Promise<SessionState> {
  if (!token) return { status: 'anonymous' };

  const rows = await db
    .select({ session: sessions, user: users })
    .from(sessions)
    .innerJoin(users, eq(users.id, sessions.userId))
    .where(eq(sessions.tokenHash, hashToken(token)))
    .limit(1);

  const row = rows[0];
  if (!row) return { status: 'anonymous' };

  if (row.session.expiresAt.getTime() <= now.getTime()) {
    await db.delete(sessions).where(eq(sessions.tokenHash, row.session.tokenHash));
    return { status: 'anonymous' };
  }

  if (now.getTime() - row.session.lastSeenAt.getTime() > LOCK_AFTER_MS) {
    return { status: 'locked', session: row.session, user: row.user };
  }

  if (touch) {
    await db
      .update(sessions)
      .set({ lastSeenAt: now })
      .where(eq(sessions.tokenHash, row.session.tokenHash));
    return {
      status: 'unlocked',
      session: { ...row.session, lastSeenAt: now },
      user: row.user,
    };
  }

  return { status: 'unlocked', session: row.session, user: row.user };
}

/**
 * Record a fresh passkey verification. Unlocking is not signing in again: the
 * session keeps its identity and expiry, and only its freshness is restamped.
 */
export async function reauthenticate(tokenHash: string, now = new Date()): Promise<void> {
  await db
    .update(sessions)
    .set({ lastAuthAt: now, lastSeenAt: now })
    .where(eq(sessions.tokenHash, tokenHash));
}

export async function revokeSession(token: string): Promise<void> {
  await db.delete(sessions).where(eq(sessions.tokenHash, hashToken(token)));
}

export async function findSessionByToken(token: string): Promise<Session | null> {
  const rows = await db
    .select()
    .from(sessions)
    .where(eq(sessions.tokenHash, hashToken(token)))
    .limit(1);
  return rows[0] ?? null;
}

/** Housekeeping for the daily cron. Expired rows are dead weight and risk. */
export async function pruneExpiredSessions(now = new Date()): Promise<number> {
  const deleted = await db
    .delete(sessions)
    .where(lt(sessions.expiresAt, now))
    .returning({ tokenHash: sessions.tokenHash });
  return deleted.length;
}

/**
 * True when nobody can sign in *here* yet.
 *
 * Not simply "no user exists". A passkey only works on the domain it was
 * created for, so a deployment restored from another host has an owner and no
 * way for them to authenticate. Scoping the question to this relying party
 * makes the first run on a new domain work, while leaving the original
 * domain's credentials untouched and still valid there.
 */
export async function isUnclaimed(rpId: string): Promise<boolean> {
  const rows = await db
    .select({ id: webauthnCredentials.id })
    .from(webauthnCredentials)
    .where(eq(webauthnCredentials.rpId, rpId))
    .limit(1);
  return rows.length === 0;
}

/** Whether anyone has ever claimed this deployment, on any domain. */
export async function hasOwner(): Promise<boolean> {
  const rows = await db.select({ id: users.id }).from(users).limit(1);
  return rows.length > 0;
}
