import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { db } from '@/db';
import { users, webauthnCredentials } from '@/db/schema';
import { authorizeRegistration } from '@/lib/auth/registration';
import { resetEnvCache } from '@/lib/env';
import { closeDatabase, resetDatabase } from './helpers/db';

const HERE = 'localhost';
const SECRET = 'a-claim-secret-long-enough';

async function makeOwner(handle = 'Shreyash') {
  const [user] = await db
    .insert(users)
    .values({ handle, displayName: handle })
    .returning();
  return user;
}

async function makeCredential(userId: string, rpId: string) {
  await db
    .insert(webauthnCredentials)
    .values({ id: `cred_${rpId}`, userId, rpId, publicKey: 'x' });
}

const anonymous = { status: 'anonymous' as const };

beforeEach(async () => {
  await resetDatabase();
  delete process.env.SLOPE_CLAIM_SECRET;
  process.env.SLOPE_RP_ID = HERE;
  resetEnvCache();
});

afterEach(() => {
  delete process.env.SLOPE_CLAIM_SECRET;
  resetEnvCache();
});

afterAll(closeDatabase);

describe('first run on an empty deployment', () => {
  it('creates the owner from the supplied name', async () => {
    const decision = await authorizeRegistration({ handle: '  Shreyash  ' }, anonymous);
    expect(decision).toEqual({ kind: 'create', handle: 'Shreyash', displayName: 'Shreyash' });
  });

  it('needs no claim secret, because there is nothing yet to protect', async () => {
    const decision = await authorizeRegistration({ handle: 'Shreyash' }, anonymous);
    expect(decision.kind).toBe('create');
  });

  it('rejects an empty or oversized name', async () => {
    expect((await authorizeRegistration({ handle: '   ' }, anonymous)).kind).toBe('refused');
    expect((await authorizeRegistration({ handle: 'x'.repeat(65) }, anonymous)).kind).toBe(
      'refused',
    );
  });
});

describe('adopting a deployment restored onto a new domain', () => {
  /*
   * The exact production failure: the database was copied from localhost, so a
   * user row exists and the only passkey is bound to the old domain. The old
   * code called claimDeployment here, which inserted a second user and hit the
   * unique index on handle — surfacing as a generic 500.
   */
  beforeEach(async () => {
    const owner = await makeOwner();
    await makeCredential(owner.id, 'localhost');
    process.env.SLOPE_RP_ID = 'slope.example.com';
    resetEnvCache();
  });

  it('refuses when no claim secret is configured, rather than opening the data up', async () => {
    const decision = await authorizeRegistration({}, anonymous);
    expect(decision).toMatchObject({ kind: 'refused', status: 403 });
  });

  it('refuses a wrong claim secret', async () => {
    process.env.SLOPE_CLAIM_SECRET = SECRET;
    resetEnvCache();
    const decision = await authorizeRegistration({ claimSecret: 'not-it' }, anonymous);
    expect(decision).toMatchObject({ kind: 'refused', status: 403 });
  });

  it('refuses a missing claim secret even when one is configured', async () => {
    process.env.SLOPE_CLAIM_SECRET = SECRET;
    resetEnvCache();
    expect((await authorizeRegistration({}, anonymous)).kind).toBe('refused');
  });

  it('attaches to the existing owner rather than creating a second one', async () => {
    process.env.SLOPE_CLAIM_SECRET = SECRET;
    resetEnvCache();

    const decision = await authorizeRegistration({ claimSecret: SECRET }, anonymous);
    expect(decision.kind).toBe('existing');
    if (decision.kind !== 'existing') throw new Error('unreachable');

    const rows = await db.select().from(users);
    expect(rows).toHaveLength(1);
    expect(decision.user.id).toBe(rows[0].id);
    expect(decision.user.handle).toBe('Shreyash');
  });

  it('ignores a supplied name, so the owner cannot be renamed by a claimer', async () => {
    process.env.SLOPE_CLAIM_SECRET = SECRET;
    resetEnvCache();

    const decision = await authorizeRegistration(
      { claimSecret: SECRET, handle: 'Someone Else' },
      anonymous,
    );
    expect(decision).toMatchObject({ kind: 'existing', user: { handle: 'Shreyash' } });
    expect(await db.select().from(users)).toHaveLength(1);
  });

  it('leaves the original domain able to sign in', async () => {
    process.env.SLOPE_CLAIM_SECRET = SECRET;
    resetEnvCache();
    await authorizeRegistration({ claimSecret: SECRET }, anonymous);

    const creds = await db.select().from(webauthnCredentials);
    expect(creds.map((c) => c.rpId)).toContain('localhost');
  });
});

describe('a deployment that is already claimed here', () => {
  beforeEach(async () => {
    const owner = await makeOwner();
    await makeCredential(owner.id, HERE);
  });

  it('refuses an anonymous caller even with the right claim secret', async () => {
    process.env.SLOPE_CLAIM_SECRET = SECRET;
    resetEnvCache();
    const decision = await authorizeRegistration({ claimSecret: SECRET }, anonymous);
    expect(decision).toMatchObject({ kind: 'refused', status: 403 });
  });

  it('refuses a locked session adding a device', async () => {
    const decision = await authorizeRegistration({}, { status: 'locked' });
    expect(decision).toMatchObject({ kind: 'refused', status: 403 });
  });

  it('lets an unlocked session add another device', async () => {
    const [owner] = await db.select().from(users);
    const decision = await authorizeRegistration(
      {},
      {
        status: 'unlocked',
        user: { id: owner.id, handle: owner.handle, displayName: owner.displayName },
      },
    );
    expect(decision).toMatchObject({ kind: 'existing', user: { id: owner.id } });
  });
});
