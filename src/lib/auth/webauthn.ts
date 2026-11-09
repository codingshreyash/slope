/**
 * Passkey registration and authentication (spec §18).
 *
 * Discoverable credentials with required user verification, which is what
 * makes the iPhone flow "tap the icon, Face ID, dashboard" — the OS owns the
 * biometric and Slope never sees or simulates it.
 *
 * Challenges live in the database, never in a client-supplied value, and are
 * single-use. The browser is handed only an opaque challenge id in an
 * httpOnly cookie.
 */

import 'server-only';
import { and, eq, lt } from 'drizzle-orm';
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
} from '@simplewebauthn/server';
import type {
  AuthenticationResponseJSON,
  AuthenticatorTransportFuture,
  RegistrationResponseJSON,
} from '@simplewebauthn/server';
import { cookies } from 'next/headers';
import { db } from '@/db';
import { users, webauthnChallenges, webauthnCredentials } from '@/db/schema';
import { env } from '@/lib/env';

/** Exported so a test can clear it; the name must match what is set. */
export const CHALLENGE_COOKIE = 'slope_webauthn';
const CHALLENGE_TTL_MS = 5 * 60 * 1000;

export class AuthError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AuthError';
  }
}

async function storeChallenge(challenge: string, kind: 'registration' | 'authentication', userId?: string) {
  await db
    .delete(webauthnChallenges)
    .where(lt(webauthnChallenges.expiresAt, new Date()));

  const [row] = await db
    .insert(webauthnChallenges)
    .values({
      challenge,
      kind,
      userId: userId ?? null,
      expiresAt: new Date(Date.now() + CHALLENGE_TTL_MS),
    })
    .returning({ id: webauthnChallenges.id });

  const jar = await cookies();
  jar.set(CHALLENGE_COOKIE, row.id, {
    httpOnly: true,
    sameSite: 'lax',
    secure: new URL(env().SLOPE_ORIGIN).protocol === 'https:',
    path: '/',
    maxAge: Math.floor(CHALLENGE_TTL_MS / 1000),
  });
}

/** Consume the pending challenge. Single-use: it is deleted on read. */
async function takeChallenge(kind: 'registration' | 'authentication') {
  const jar = await cookies();
  const id = jar.get(CHALLENGE_COOKIE)?.value;
  if (!id) throw new AuthError('No challenge in progress.');
  jar.delete(CHALLENGE_COOKIE);

  const rows = await db
    .select()
    .from(webauthnChallenges)
    .where(and(eq(webauthnChallenges.id, id), eq(webauthnChallenges.kind, kind)))
    .limit(1);

  const row = rows[0];
  if (!row) throw new AuthError('Challenge not found or already used.');
  await db.delete(webauthnChallenges).where(eq(webauthnChallenges.id, id));

  if (row.expiresAt.getTime() <= Date.now()) throw new AuthError('Challenge expired.');
  return row;
}

export async function beginRegistration(opts: {
  userId: string;
  handle: string;
  displayName: string;
}) {
  // Only credentials for THIS domain can conflict; one registered elsewhere
  // is not a duplicate here.
  const existing = await db
    .select({ id: webauthnCredentials.id, transports: webauthnCredentials.transports })
    .from(webauthnCredentials)
    .where(
      and(
        eq(webauthnCredentials.userId, opts.userId),
        eq(webauthnCredentials.rpId, env().SLOPE_RP_ID),
      ),
    );

  const options = await generateRegistrationOptions({
    rpName: env().SLOPE_RP_NAME,
    rpID: env().SLOPE_RP_ID,
    userID: new TextEncoder().encode(opts.userId),
    userName: opts.handle,
    userDisplayName: opts.displayName,
    attestationType: 'none',
    // Prevents registering the same authenticator twice.
    excludeCredentials: existing.map((c) => ({
      id: c.id,
      transports: (c.transports ?? undefined) as AuthenticatorTransportFuture[] | undefined,
    })),
    authenticatorSelection: {
      // Discoverable, so signing in needs no username — just Face ID.
      residentKey: 'required',
      userVerification: 'required',
    },
  });

  await storeChallenge(options.challenge, 'registration', opts.userId);
  return options;
}

export async function finishRegistration(response: RegistrationResponseJSON, label?: string) {
  const pending = await takeChallenge('registration');
  if (!pending.userId) throw new AuthError('Registration challenge is missing its user.');

  const verification = await verifyRegistrationResponse({
    response,
    expectedChallenge: pending.challenge,
    expectedOrigin: env().SLOPE_ORIGIN,
    expectedRPID: env().SLOPE_RP_ID,
    requireUserVerification: true,
  });

  if (!verification.verified || !verification.registrationInfo) {
    throw new AuthError('Registration could not be verified.');
  }

  const { credential, credentialDeviceType, credentialBackedUp } = verification.registrationInfo;

  await db.insert(webauthnCredentials).values({
    id: credential.id,
    userId: pending.userId,
    rpId: env().SLOPE_RP_ID,
    publicKey: Buffer.from(credential.publicKey).toString('base64url'),
    counter: credential.counter,
    transports: credential.transports ?? null,
    deviceType: credentialDeviceType,
    backedUp: credentialBackedUp,
    label: label ?? null,
  });

  return { userId: pending.userId, credentialId: credential.id };
}

export async function beginAuthentication({ discoverable = false } = {}) {
  /*
   * Name the credentials registered for this domain.
   *
   * With an empty list the authenticator offers its own discoverable
   * credentials, which on iOS means an account-picker sheet — "sign in with
   * your passkey for Shreyash?" — between the tap and Face ID. Slope has one
   * owner, so there is nothing to pick: naming the credential lets the OS go
   * straight to the biometric.
   *
   * This does tell an unauthenticated caller the credential ids for this
   * deployment. They are opaque handles, useless without the private key held
   * in the Secure Enclave, and the endpoint is origin-checked and rate
   * limited. Falling back to an empty list keeps a device whose credential is
   * not in the database able to offer whatever it holds.
   */
  /*
   * `discoverable` is the way back in. Naming credentials is an optimisation,
   * and an optimisation that can lock the owner out is not one — if the
   * authenticator holds a passkey Slope has not recorded, or the recorded
   * transports are wrong, an empty list lets the device offer whatever it has.
   */
  const registered = discoverable
    ? []
    : await db
        .select({ id: webauthnCredentials.id, transports: webauthnCredentials.transports })
        .from(webauthnCredentials)
        .where(eq(webauthnCredentials.rpId, env().SLOPE_RP_ID));

  /*
   * Offer the local authenticator only, when the credential has one.
   *
   * A passkey synced through iCloud records both `internal` and `hybrid`.
   * Advertising hybrid tells iOS the key might be on some other device, so it
   * asks which — a consent sheet with "More Options" standing between the tap
   * and Face ID. Narrowing the hint to `internal` says the key is here, and
   * the biometric is all that is left to do.
   *
   * It is only a hint, and it costs nothing if wrong: a device that turns out
   * not to hold the key fails, and the retry asks for any passkey at all,
   * hybrid included.
   */
  const allowCredentials = registered.map((credential) => {
    const transports = (credential.transports ?? undefined) as
      | AuthenticatorTransportFuture[]
      | undefined;
    return {
      id: credential.id,
      transports: transports?.includes('internal')
        ? (['internal'] as AuthenticatorTransportFuture[])
        : transports,
    };
  });

  const options = await generateAuthenticationOptions({
    rpID: env().SLOPE_RP_ID,
    allowCredentials,
    userVerification: 'required',
  });
  await storeChallenge(options.challenge, 'authentication');
  return options;
}

export async function finishAuthentication(response: AuthenticationResponseJSON) {
  const pending = await takeChallenge('authentication');

  const rows = await db
    .select()
    .from(webauthnCredentials)
    .where(
      and(
        eq(webauthnCredentials.id, response.id),
        eq(webauthnCredentials.rpId, env().SLOPE_RP_ID),
      ),
    )
    .limit(1);

  const stored = rows[0];
  if (!stored) throw new AuthError('Unknown credential.');

  const verification = await verifyAuthenticationResponse({
    response,
    expectedChallenge: pending.challenge,
    expectedOrigin: env().SLOPE_ORIGIN,
    expectedRPID: env().SLOPE_RP_ID,
    requireUserVerification: true,
    credential: {
      id: stored.id,
      publicKey: new Uint8Array(Buffer.from(stored.publicKey, 'base64url')),
      counter: stored.counter,
      transports: (stored.transports ?? undefined) as AuthenticatorTransportFuture[] | undefined,
    },
  });

  if (!verification.verified) throw new AuthError('Authentication could not be verified.');

  const { newCounter } = verification.authenticationInfo;
  // A counter that fails to advance can mean a cloned authenticator. Platform
  // passkeys legitimately report 0 forever, so only a real regression is fatal.
  if (stored.counter > 0 && newCounter <= stored.counter) {
    throw new AuthError('Credential counter did not advance; refusing to sign in.');
  }

  await db
    .update(webauthnCredentials)
    .set({ counter: newCounter, lastUsedAt: new Date() })
    .where(eq(webauthnCredentials.id, stored.id));

  return { userId: stored.userId, credentialId: stored.id };
}

/** Create the deployment's single user. Only valid while unclaimed. */
export async function claimDeployment(handle: string, displayName: string) {
  const [user] = await db
    .insert(users)
    .values({ handle, displayName })
    .returning();
  return user;
}
