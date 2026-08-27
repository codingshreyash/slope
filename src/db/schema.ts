/**
 * Slope schema.
 *
 * Conventions that apply to every table added here, now and later:
 *
 *   - Money is `bigint` minor units plus an explicit `currency` column.
 *     Never `numeric`, never `real`, never a bare integer without a currency.
 *   - Financial dates are `date` (mode: 'string', so they stay 'YYYY-MM-DD'
 *     and never become a Date that a timezone can shift). Event timestamps
 *     that are genuinely instants use `timestamptz`.
 *   - Anything sourced from a provider keeps its provider id so sync can be
 *     idempotent.
 *
 * Phase 0 covers authentication only. Financial tables land in Phases 1–2.
 */

import {
  boolean,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

/**
 * A Slope deployment is single-user (spec §2), but the user is modeled
 * explicitly rather than assumed. Every row that will ever be user-scoped
 * hangs off this, so a wrong assumption stays cheap to correct.
 */
export const users = pgTable('users', {
  id: uuid('id').primaryKey().defaultRandom(),
  handle: text('handle').notNull(),
  displayName: text('display_name').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [uniqueIndex('users_handle_key').on(t.handle)]);

/**
 * WebAuthn credentials. On iOS this is the passkey behind Face ID — the OS
 * owns the biometric, Slope never sees or simulates it (spec §18).
 *
 * `publicKey` is a COSE key, stored as bytes. It is public by definition, so
 * unlike a Plaid token it needs no encryption at rest.
 */
export const webauthnCredentials = pgTable('webauthn_credentials', {
  /** Base64url credential ID as returned by the authenticator. */
  id: text('id').primaryKey(),
  userId: uuid('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  publicKey: text('public_key').notNull(),
  /** Signature counter; a decrease signals a cloned authenticator. */
  counter: integer('counter').notNull().default(0),
  transports: text('transports').array(),
  deviceType: text('device_type'),
  backedUp: boolean('backed_up').notNull().default(false),
  label: text('label'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  lastUsedAt: timestamp('last_used_at', { withTimezone: true }),
}, (t) => [index('webauthn_credentials_user_idx').on(t.userId)]);

/**
 * Registration and authentication challenges, held server-side so a client
 * can never choose its own. Short-lived and single-use.
 */
export const webauthnChallenges = pgTable('webauthn_challenges', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').references(() => users.id, { onDelete: 'cascade' }),
  challenge: text('challenge').notNull(),
  kind: text('kind').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
}, (t) => [
  uniqueIndex('webauthn_challenges_challenge_key').on(t.challenge),
  index('webauthn_challenges_expires_idx').on(t.expiresAt),
]);

/**
 * Sessions.
 *
 * The cookie carries a random token; only its SHA-256 is stored, so a database
 * leak does not hand over live sessions.
 *
 * Three timestamps, because the PWA re-auth rule (spec §18) needs to
 * distinguish three different things:
 *
 *   - `expiresAt`  — the session is gone; sign in from scratch.
 *   - `lastAuthAt` — when a passkey was actually presented.
 *   - `lastSeenAt` — the last authenticated request.
 *
 * The lock rule is `now - lastSeenAt > 5 minutes`, which is literally "five
 * minutes in the background": active use keeps it unlocked, backgrounding the
 * app locks it. Re-authenticating bumps `lastAuthAt` without minting a new
 * session, so the user is not signed out — only re-verified.
 */
export const sessions = pgTable('sessions', {
  /** SHA-256 (hex) of the cookie token. Never the token itself. */
  tokenHash: text('token_hash').primaryKey(),
  userId: uuid('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  lastAuthAt: timestamp('last_auth_at', { withTimezone: true }).notNull().defaultNow(),
  lastSeenAt: timestamp('last_seen_at', { withTimezone: true }).notNull().defaultNow(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  credentialId: text('credential_id').references(() => webauthnCredentials.id, {
    onDelete: 'set null',
  }),
}, (t) => [
  index('sessions_user_idx').on(t.userId),
  index('sessions_expires_idx').on(t.expiresAt),
]);

export type User = typeof users.$inferSelect;
export type WebauthnCredential = typeof webauthnCredentials.$inferSelect;
export type Session = typeof sessions.$inferSelect;
