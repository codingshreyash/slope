import 'server-only';
import { db } from '@/db';
import { users } from '@/db/schema';
import { hasOwner, isUnclaimed as isUnclaimedFor } from './session-core';
import { safeEqual } from '@/lib/crypto';
import { env } from '@/lib/env';

export type RegistrationRequest = {
  handle?: unknown;
  displayName?: unknown;
  claimSecret?: unknown;
};

export type RegistrationOwner = { id: string; handle: string; displayName: string };

/**
 * Who, if anyone, this registration attempt is allowed to register as.
 *
 * `create` carries the name for a brand-new owner; `existing` carries the
 * owner a passkey should attach to. `refused` carries a message safe to show.
 */
export type RegistrationDecision =
  | { kind: 'create'; handle: string; displayName: string }
  | { kind: 'existing'; user: RegistrationOwner }
  | { kind: 'refused'; error: string; status: 400 | 403 };

/**
 * Decide whether a registration may proceed, and as whom.
 *
 * Three legitimate cases, in the order they are checked:
 *
 *   1. An unlocked session adding another device.
 *   2. A deployment with no data at all — first-run setup creates the owner.
 *   3. A deployment that has an owner but no passkey for this domain. The
 *      database was restored onto a new host, so the owner's passkey no longer
 *      works and they must register again. That deployment already holds real
 *      balances and transactions with nothing gating them, so whoever reached
 *      it first would own them; SLOPE_CLAIM_SECRET is how the operator proves
 *      the deployment is theirs.
 *
 * Case 3 never inserts a user. Slope is single-user (spec §2) and every
 * account, transaction and holding belongs to the owner that already exists —
 * a second user would silently split the data in half.
 */
export async function authorizeRegistration(
  body: RegistrationRequest,
  session: { status: string; user?: RegistrationOwner },
): Promise<RegistrationDecision> {
  if (!(await isUnclaimedFor(env().SLOPE_RP_ID))) {
    if (session.status === 'unlocked' && session.user) {
      return { kind: 'existing', user: session.user };
    }
    return { kind: 'refused', error: 'This deployment already has an owner.', status: 403 };
  }

  if (await hasOwner()) {
    const expected = env().SLOPE_CLAIM_SECRET;
    if (!expected) {
      return {
        kind: 'refused',
        error:
          'This deployment already holds data. Set SLOPE_CLAIM_SECRET on the server to register a passkey here.',
        status: 403,
      };
    }
    const supplied = typeof body.claimSecret === 'string' ? body.claimSecret : '';
    if (!safeEqual(supplied, expected)) {
      return { kind: 'refused', error: 'That claim secret is not correct.', status: 403 };
    }

    const [owner] = await db.select().from(users).limit(1);
    if (!owner) {
      return { kind: 'refused', error: 'This deployment has no owner to adopt.', status: 403 };
    }
    return {
      kind: 'existing',
      user: { id: owner.id, handle: owner.handle, displayName: owner.displayName },
    };
  }

  const handle = typeof body.handle === 'string' ? body.handle.trim() : '';
  if (handle.length < 1 || handle.length > 64) {
    return {
      kind: 'refused',
      error: 'Choose a name between 1 and 64 characters.',
      status: 400,
    };
  }
  const displayName =
    typeof body.displayName === 'string' && body.displayName.trim()
      ? body.displayName.trim()
      : handle;

  return { kind: 'create', handle, displayName };
}
