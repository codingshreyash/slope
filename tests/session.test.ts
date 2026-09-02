import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { db } from '@/db';
import { sessions, users, webauthnCredentials } from '@/db/schema';
import {
  LOCK_AFTER_MS,
  SESSION_TTL_MS,
  findSessionByToken,
  hasOwner,
  hashToken,
  issueSession,
  isUnclaimed,
  pruneExpiredSessions,
  reauthenticate,
  resolveSession,
  revokeSession,
} from '@/lib/auth/session-core';
import { closeDatabase, resetDatabase } from './helpers/db';

const T0 = new Date('2026-03-14T12:00:00Z');
const at = (ms: number) => new Date(T0.getTime() + ms);

async function makeUser() {
  const [user] = await db
    .insert(users)
    .values({ handle: 'owner', displayName: 'Owner' })
    .returning();
  return user;
}

beforeEach(resetDatabase);
afterAll(closeDatabase);

describe('issueSession', () => {
  it('stores only the hash, never the token', async () => {
    const user = await makeUser();
    const { token } = await issueSession(user.id, null, T0);

    const rows = await db.select().from(sessions);
    expect(rows).toHaveLength(1);
    expect(rows[0].tokenHash).toBe(hashToken(token));
    expect(JSON.stringify(rows[0])).not.toContain(token);
  });

  it('mints a distinct token every time', async () => {
    const user = await makeUser();
    const tokens = new Set<string>();
    for (let i = 0; i < 20; i++) {
      tokens.add((await issueSession(user.id, null, T0)).token);
    }
    expect(tokens.size).toBe(20);
  });
});

describe('the lock rule (spec §18)', () => {
  it('is unlocked while in use', async () => {
    const user = await makeUser();
    const { token } = await issueSession(user.id, null, T0);

    const state = await resolveSession(token, { now: at(60_000) });
    expect(state.status).toBe('unlocked');
  });

  it('is still unlocked one second before the threshold', async () => {
    const user = await makeUser();
    const { token } = await issueSession(user.id, null, T0);

    const state = await resolveSession(token, { now: at(LOCK_AFTER_MS - 1000) });
    expect(state.status).toBe('unlocked');
  });

  it('locks once idle past the threshold', async () => {
    const user = await makeUser();
    const { token } = await issueSession(user.id, null, T0);

    const state = await resolveSession(token, { now: at(LOCK_AFTER_MS + 1000) });
    expect(state.status).toBe('locked');
  });

  it('slides the window on activity, so continuous use never locks', async () => {
    const user = await makeUser();
    const { token } = await issueSession(user.id, null, T0);

    // Four minutes of activity, every four minutes, for half an hour.
    for (let i = 1; i <= 8; i++) {
      const state = await resolveSession(token, { now: at(i * 4 * 60_000) });
      expect(state.status).toBe('unlocked');
    }

    // Then five idle minutes on top of the last touch.
    const locked = await resolveSession(token, { now: at(8 * 4 * 60_000 + LOCK_AFTER_MS + 1) });
    expect(locked.status).toBe('locked');
  });

  it('does not count viewing the lock screen as activity', async () => {
    const user = await makeUser();
    const { token } = await issueSession(user.id, null, T0);

    // Repeatedly reading with touch: false must not keep the session alive.
    for (let i = 1; i <= 5; i++) {
      await resolveSession(token, { now: at(i * 60_000), touch: false });
    }
    const state = await resolveSession(token, { now: at(LOCK_AFTER_MS + 1), touch: false });
    expect(state.status).toBe('locked');
  });

  it('unlocking restamps the session rather than replacing it', async () => {
    const user = await makeUser();
    const { token } = await issueSession(user.id, null, T0);
    const before = await findSessionByToken(token);

    await reauthenticate(hashToken(token), at(LOCK_AFTER_MS + 60_000));

    const after = await findSessionByToken(token);
    expect(after).not.toBeNull();
    expect(after!.tokenHash).toBe(before!.tokenHash);
    expect(after!.expiresAt.getTime()).toBe(before!.expiresAt.getTime());
    expect(after!.lastAuthAt.getTime()).toBeGreaterThan(before!.lastAuthAt.getTime());

    const state = await resolveSession(token, { now: at(LOCK_AFTER_MS + 90_000) });
    expect(state.status).toBe('unlocked');
    expect(await db.select().from(sessions)).toHaveLength(1);
  });
});

describe('expiry', () => {
  it('treats an expired session as anonymous and deletes it', async () => {
    const user = await makeUser();
    const { token } = await issueSession(user.id, null, T0);

    const state = await resolveSession(token, { now: at(SESSION_TTL_MS + 1) });
    expect(state.status).toBe('anonymous');
    expect(await db.select().from(sessions)).toHaveLength(0);
  });

  it('prunes only what has actually expired', async () => {
    const user = await makeUser();
    await issueSession(user.id, null, T0);
    await issueSession(user.id, null, at(SESSION_TTL_MS));

    const pruned = await pruneExpiredSessions(at(SESSION_TTL_MS + 1));
    expect(pruned).toBe(1);
    expect(await db.select().from(sessions)).toHaveLength(1);
  });
});

describe('unknown and revoked tokens', () => {
  it('rejects a token that was never issued', async () => {
    await makeUser();
    expect((await resolveSession('not-a-real-token')).status).toBe('anonymous');
  });

  it('rejects an absent cookie', async () => {
    expect((await resolveSession(undefined)).status).toBe('anonymous');
  });

  it('rejects a revoked token', async () => {
    const user = await makeUser();
    const { token } = await issueSession(user.id, null, T0);
    await revokeSession(token);
    expect((await resolveSession(token, { now: at(1000) })).status).toBe('anonymous');
  });

  it('does not accept the stored hash in place of the token', async () => {
    const user = await makeUser();
    const { token } = await issueSession(user.id, null, T0);
    const state = await resolveSession(hashToken(token), { now: at(1000) });
    expect(state.status).toBe('anonymous');
  });

  it('drops sessions when the user is deleted', async () => {
    const user = await makeUser();
    const { token } = await issueSession(user.id, null, T0);
    await db.delete(users);
    expect((await resolveSession(token, { now: at(1000) })).status).toBe('anonymous');
  });
});

describe('deployment claiming', () => {
  it('is unclaimed until a passkey exists for this domain', async () => {
    expect(await isUnclaimed('localhost')).toBe(true);

    const user = await makeUser();
    // A user alone is not enough — they must be able to sign in from HERE.
    expect(await isUnclaimed('localhost')).toBe(true);

    await db.insert(webauthnCredentials).values({
      id: 'cred_local',
      userId: user.id,
      rpId: 'localhost',
      publicKey: 'x',
    });
    expect(await isUnclaimed('localhost')).toBe(false);
  });

  it('is claimable on a new domain even though it has an owner', async () => {
    // Exactly the deploy case: a database restored from localhost onto a real
    // host. The passkey cannot work there, so the deployment must be
    // claimable rather than permanently locked.
    const user = await makeUser();
    await db.insert(webauthnCredentials).values({
      id: 'cred_local',
      userId: user.id,
      rpId: 'localhost',
      publicKey: 'x',
    });

    expect(await isUnclaimed('localhost')).toBe(false);
    expect(await isUnclaimed('slope.example.com')).toBe(true);
    expect(await hasOwner()).toBe(true);
  });

  it('refuses a second user with the same handle', async () => {
    await makeUser();
    await expect(makeUser()).rejects.toThrow();
  });
});
