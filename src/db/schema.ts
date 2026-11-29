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
 * Authentication first; the financial tables follow below.
 */

import {
  bigint,
  boolean,
  date,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import type { TriagePair } from '../lib/categories/types';

/**
 * A Slope deployment is single-user (spec §2), but the user is modeled
 * explicitly rather than assumed. Every row that will ever be user-scoped
 * hangs off this, so a wrong assumption stays cheap to correct.
 */
export const users = pgTable('users', {
  id: uuid('id').primaryKey().defaultRandom(),
  handle: text('handle').notNull(),
  displayName: text('display_name').notNull(),
  /**
   * The owner's name as banks and payment apps print it ("Alex Morgan",
   * "A Morgan"). A Zelle or Venmo payment naming one of these went to the
   * owner's own account, so it is a transfer rather than spending.
   */
  transferNames: text('transfer_names').array().notNull().default([]),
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
  /**
   * The relying party this credential was created for — the domain.
   *
   * A passkey is bound to its origin: one registered on `localhost` cannot
   * authenticate on a deployed host, and vice versa. Recording it means Slope
   * can tell "this deployment has an owner" from "this deployment has an owner
   * who cannot get in from here", which is the difference between a working
   * first run on a new domain and a permanent lockout.
   */
  rpId: text('rp_id').notNull().default('localhost'),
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

// ---------------------------------------------------------------------------
// Plaid: connections, accounts, transactions.
//
// These tables hold normalized Slope records, not raw Plaid responses. Every
// provider field is either mapped to a column Slope actually uses or dropped.
// ---------------------------------------------------------------------------

/** A financial institution, as identified by Plaid. */
export const institutions = pgTable('institutions', {
  id: uuid('id').primaryKey().defaultRandom(),
  plaidInstitutionId: text('plaid_institution_id').notNull(),
  name: text('name').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [uniqueIndex('institutions_plaid_id_key').on(t.plaidInstitutionId)]);

/**
 * A linked Plaid Item — one login at one institution.
 *
 * `accessToken` is the AES-256-GCM ciphertext from lib/crypto, never the token.
 * It is decrypted only inside server code that is about to call Plaid, and it
 * never enters a response body or a log line (spec §17).
 *
 * `transactionsCursor` is what makes sync incremental: /transactions/sync
 * returns only what changed since the cursor, so re-syncing is cheap and
 * cannot re-download history that is already stored.
 */
export const plaidItems = pgTable('plaid_items', {
  id: uuid('id').primaryKey().defaultRandom(),
  institutionId: uuid('institution_id')
    .notNull()
    .references(() => institutions.id, { onDelete: 'restrict' }),
  /** Plaid's item_id. Stable for the life of the connection. */
  providerItemId: text('provider_item_id').notNull(),
  /** Sealed access token. See lib/crypto.ts. */
  accessToken: text('access_token').notNull(),
  /**
   * 'active' — healthy.
   * 'reconnect_required' — the user must re-authenticate at the institution.
   * 'revoked' — the Item is gone on Plaid's side.
   */
  status: text('status').notNull().default('active'),
  /** Plaid error code from the last failure, for display only. */
  errorCode: text('error_code'),
  transactionsCursor: text('transactions_cursor'),
  lastSuccessfulSync: timestamp('last_successful_sync', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  uniqueIndex('plaid_items_provider_item_id_key').on(t.providerItemId),
  index('plaid_items_institution_idx').on(t.institutionId),
]);

/**
 * An account within an Item.
 *
 * Balances are minor units with an explicit currency, like every other money
 * value in Slope. They are stored exactly as the institution reports them: a
 * credit-card balance is a positive amount owed, not a negative asset. Turning
 * that into a signed contribution to net worth belongs to net worth, and doing it
 * here would bury the decision in an adapter.
 */
export const accounts = pgTable('accounts', {
  id: uuid('id').primaryKey().defaultRandom(),
  plaidItemId: uuid('plaid_item_id')
    .notNull()
    .references(() => plaidItems.id, { onDelete: 'cascade' }),
  providerAccountId: text('provider_account_id').notNull(),
  name: text('name').notNull(),
  officialName: text('official_name'),
  /** Plaid type: depository | credit | loan | investment | brokerage | other */
  type: text('type').notNull(),
  subtype: text('subtype'),
  mask: text('mask'),
  currentBalance: bigint('current_balance', { mode: 'bigint' }),
  availableBalance: bigint('available_balance', { mode: 'bigint' }),
  /**
   * Null only when the institution reported no balance at all. A balance is
   * meaningless without its unit, so the two are stored and read together
   * rather than defaulting the currency to USD and hoping.
   */
  currency: text('currency'),
  balanceAsOf: timestamp('balance_as_of', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  uniqueIndex('accounts_provider_account_id_key').on(t.providerAccountId),
  index('accounts_item_idx').on(t.plaidItemId),
]);

/**
 * A transaction.
 *
 * `amount` follows Slope's convention — positive is money into the account —
 * which is the inverse of Plaid's. The flip happens once, in lib/plaid/normalize.ts.
 *
 * `providerPendingTransactionId` is the key to not double-counting. When a
 * pending charge posts, Plaid issues a NEW transaction id and reports the old
 * one as removed. Keeping the link lets sync delete the pending row even if the
 * removal notice is missed (spec §25, "pending → posted must not duplicate").
 */
export const transactions = pgTable('transactions', {
  id: uuid('id').primaryKey().defaultRandom(),
  accountId: uuid('account_id')
    .notNull()
    .references(() => accounts.id, { onDelete: 'cascade' }),
  providerTransactionId: text('provider_transaction_id').notNull(),
  providerPendingTransactionId: text('provider_pending_transaction_id'),
  merchantName: text('merchant_name'),
  originalDescription: text('original_description').notNull(),
  amount: bigint('amount', { mode: 'bigint' }).notNull(),
  currency: text('currency').notNull().default('USD'),
  /** The financial date, resolved in SLOPE_TZ. Never a timestamp. */
  date: date('date', { mode: 'string' }).notNull(),
  pending: boolean('pending').notNull().default(false),
  /** Plaid's own category, retained as-is alongside Slope's own. */
  providerCategoryPrimary: text('provider_category_primary'),
  providerCategoryDetailed: text('provider_category_detailed'),

  /** Slope's category. Null only before the first classification pass. */
  categoryId: uuid('category_id'),
  /**
   * Where the category came from:
   *   'manual'   — the owner chose it. Never overwritten.
   *   'split'    — pinned by a reimbursement split. Never overwritten, but not
   *                learned from: splitting says who paid, not what it was.
   *   'rule'     — an owner-defined rule matched.
   *   'transfer' — a matched pair, or a payment naming the owner.
   *   'provider' — the bank's category, or a fallback derived from the row.
   *   'history'  — filed like the same merchant elsewhere (categories/history).
   * Sync must never overwrite a 'manual' or 'split' category — a resync
   * silently undoing the owner's corrections would make the app untrustworthy
   * in exactly the way it is trying to avoid.
   */
  categorySource: text('category_source'),
  /**
   * Hidden from spending and income totals but still visible in history
   * (spec §25). Set by the user, or automatically for a matched transfer.
   */
  excludedFromSpending: boolean('excluded_from_spending').notNull().default(false),
  /**
   * The owner said a large shared-looking charge (a big dinner) was all
   * theirs, so Slope stops asking whether to split it. Sync never writes it.
   */
  splitPromptDismissed: boolean('split_prompt_dismissed').notNull().default(false),
  /** The opposite leg of a matched transfer, if one was found. */
  transferPairId: uuid('transfer_pair_id'),
  /** Top-2 ambiguous category candidates from the multi-signal engine, for swipe triage. */
  classificationCandidates: jsonb('classification_candidates').$type<TriagePair | null>(),
  /** When the owner skipped this transaction in the triage deck, pushing it to the back. */
  triageSkippedAt: timestamp('triage_skipped_at', { withTimezone: true }),
  /**
   * Where this transaction came from: 'plaid' | 'csv'.
   *
   * Provenance matters because the two behave differently — a Plaid row is
   * re-synced and can be corrected upstream, an imported row is only ever what
   * the statement said.
   */
  source: text('source').notNull().default('plaid'),
  /** The import that created this row, when it came from a file. */
  importId: uuid('import_id'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  uniqueIndex('transactions_provider_id_key').on(t.providerTransactionId),
  index('transactions_account_date_idx').on(t.accountId, t.date),
  index('transactions_pending_link_idx').on(t.providerPendingTransactionId),
]);

/** A security held in an investment account. */
export const securities = pgTable('securities', {
  id: uuid('id').primaryKey().defaultRandom(),
  providerSecurityId: text('provider_security_id').notNull(),
  ticker: text('ticker'),
  name: text('name'),
  /** Plaid security type: equity, etf, mutual fund, cash, fixed income, … */
  type: text('type'),
  closePrice: bigint('close_price', { mode: 'bigint' }),
  closePriceAsOf: date('close_price_as_of', { mode: 'string' }),
  /** Null for unpriced securities, where there is no amount to denominate. */
  currency: text('currency'),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [uniqueIndex('securities_provider_id_key').on(t.providerSecurityId)]);

/**
 * A position: how much of one security is held in one account.
 *
 * `quantity` is a share count, not money, so it is `numeric` read as a string.
 * Share counts are fractional and a float would drift; nothing multiplies it
 * yet, and when something does it will do so exactly.
 */
export const investmentHoldings = pgTable('investment_holdings', {
  id: uuid('id').primaryKey().defaultRandom(),
  accountId: uuid('account_id')
    .notNull()
    .references(() => accounts.id, { onDelete: 'cascade' }),
  securityId: uuid('security_id')
    .notNull()
    .references(() => securities.id, { onDelete: 'restrict' }),
  quantity: numeric('quantity', { precision: 30, scale: 10, mode: 'string' }).notNull(),
  institutionPrice: bigint('institution_price', { mode: 'bigint' }),
  institutionValue: bigint('institution_value', { mode: 'bigint' }),
  costBasis: bigint('cost_basis', { mode: 'bigint' }),
  currency: text('currency'),
  asOf: timestamp('as_of', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  uniqueIndex('holdings_account_security_key').on(t.accountId, t.securityId),
  index('holdings_account_idx').on(t.accountId),
]);

export type Institution = typeof institutions.$inferSelect;
export type PlaidItem = typeof plaidItems.$inferSelect;
export type Account = typeof accounts.$inferSelect;
export type Transaction = typeof transactions.$inferSelect;
export type Security = typeof securities.$inferSelect;
export type InvestmentHolding = typeof investmentHoldings.$inferSelect;

// ---------------------------------------------------------------------------
// The financial core: categories, rules, splits, snapshots.
// ---------------------------------------------------------------------------

/**
 * Slope's own category taxonomy.
 *
 * `kind` is the load-bearing field, not `name`. It decides whether a
 * transaction counts as spending, as income, as neither (a transfer), or as
 * not yet known. Every cash-flow number is a sum filtered by kind, so getting
 * this wrong is how phantom income appears.
 *
 * `uncategorized` is deliberately distinct from a category called "Other".
 * Plaid returns OTHER for 49% of real transactions, meaning "we don't know" —
 * folding that into a real bucket would present a guess as a fact.
 */
export const categories = pgTable('categories', {
  id: uuid('id').primaryKey().defaultRandom(),
  slug: text('slug').notNull(),
  name: text('name').notNull(),
  /** 'spending' | 'income' | 'transfer' | 'uncategorized' */
  kind: text('kind').notNull(),
  parentId: uuid('parent_id'),
  /** System categories are seeded and cannot be deleted. */
  isSystem: boolean('is_system').notNull().default(true),
  sortOrder: integer('sort_order').notNull().default(0),
}, (t) => [uniqueIndex('categories_slug_key').on(t.slug)]);

/**
 * User rules, applied BEFORE provider categories (spec §10).
 *
 * Lower `priority` wins, so a specific rule can be placed ahead of a general
 * one. Matching is case-insensitive substring on either the enriched merchant
 * name or the raw description — the raw description matters because Plaid
 * leaves `merchant_name` null on exactly the transactions it cannot categorize.
 */
export const categorizationRules = pgTable('categorization_rules', {
  id: uuid('id').primaryKey().defaultRandom(),
  /** 'merchant_contains' | 'description_contains' | 'merchant_equals' */
  matcherType: text('matcher_type').notNull(),
  matcherValue: text('matcher_value').notNull(),
  categoryId: uuid('category_id')
    .notNull()
    .references(() => categories.id, { onDelete: 'cascade' }),
  priority: integer('priority').notNull().default(100),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [index('categorization_rules_priority_idx').on(t.priority)]);

/**
 * Splitting one transaction across categories.
 *
 * The invariant is absolute: splits for a transaction sum to that
 * transaction's amount, to the cent (spec §25). `lib/money.ts#allocate`
 * produces them; a test proves the reconciliation across many amounts and
 * split counts.
 */
export const transactionSplits = pgTable('transaction_splits', {
  id: uuid('id').primaryKey().defaultRandom(),
  transactionId: uuid('transaction_id').notNull(),
  categoryId: uuid('category_id')
    .notNull()
    .references(() => categories.id, { onDelete: 'restrict' }),
  amount: bigint('amount', { mode: 'bigint' }).notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [index('transaction_splits_transaction_idx').on(t.transactionId)]);

/**
 * A balance for one account on one date.
 *
 * Two sources, with very different trustworthiness (see tasks/todo.md §1.1):
 *   'observed'  — recorded from a live balance. Authoritative.
 *   'derived'   — back-computed from transactions. Valid for depository and
 *                 credit accounts only; meaningless for investments, where
 *                 value moves without a transaction.
 */
export const accountSnapshots = pgTable('account_snapshots', {
  id: uuid('id').primaryKey().defaultRandom(),
  accountId: uuid('account_id').notNull(),
  date: date('date', { mode: 'string' }).notNull(),
  balance: bigint('balance', { mode: 'bigint' }).notNull(),
  currency: text('currency').notNull(),
  /** 'observed' | 'derived' */
  source: text('source').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  uniqueIndex('account_snapshots_account_date_key').on(t.accountId, t.date),
  index('account_snapshots_date_idx').on(t.date),
]);

export type Category = typeof categories.$inferSelect;
export type CategorizationRule = typeof categorizationRules.$inferSelect;
export type TransactionSplit = typeof transactionSplits.$inferSelect;
export type AccountSnapshot = typeof accountSnapshots.$inferSelect;

// ---------------------------------------------------------------------------
// Portfolio: securities, holdings, cash flows, benchmark prices.
// ---------------------------------------------------------------------------

/**
 * Money crossing the boundary of an investment account.
 *
 * Only EXTERNAL movement belongs here. A buy or a sell moves value between
 * cash and securities inside the account and changes nothing about how much of
 * the owner's money is invested; a dividend is return the holdings generated.
 * Counting either as a contribution would suppress real performance, and
 * counting a contribution as return would invent it (spec §7).
 */
export const investmentCashFlows = pgTable('investment_cash_flows', {
  id: uuid('id').primaryKey().defaultRandom(),
  accountId: uuid('account_id')
    .notNull()
    .references(() => accounts.id, { onDelete: 'cascade' }),
  providerTransactionId: text('provider_transaction_id').notNull(),
  date: date('date', { mode: 'string' }).notNull(),
  /** Positive into the account, negative out — Slope's usual convention. */
  amount: bigint('amount', { mode: 'bigint' }).notNull(),
  currency: text('currency').notNull(),
  /** 'contribution' | 'withdrawal' | 'internal' */
  flowType: text('flow_type').notNull(),
  /** Plaid's own type/subtype, kept so a classification can be re-examined. */
  providerType: text('provider_type'),
  providerSubtype: text('provider_subtype'),
  description: text('description'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  uniqueIndex('investment_cash_flows_provider_id_key').on(t.providerTransactionId),
  index('investment_cash_flows_account_date_idx').on(t.accountId, t.date),
]);

/**
 * Benchmark price history, e.g. the S&P 500.
 *
 * Stored locally so a chart never depends on a third party being up, and so
 * the same period can be re-read identically tomorrow. `symbol` keeps the door
 * open for a second benchmark without reshaping anything (spec §7).
 */
export const benchmarkPrices = pgTable('benchmark_prices', {
  id: uuid('id').primaryKey().defaultRandom(),
  symbol: text('symbol').notNull(),
  date: date('date', { mode: 'string' }).notNull(),
  /** Closing level in minor units. An index level, not money. */
  close: bigint('close', { mode: 'bigint' }).notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  uniqueIndex('benchmark_prices_symbol_date_key').on(t.symbol, t.date),
  index('benchmark_prices_date_idx').on(t.date),
]);

export type InvestmentCashFlow = typeof investmentCashFlows.$inferSelect;
export type BenchmarkPrice = typeof benchmarkPrices.$inferSelect;

// ---------------------------------------------------------------------------
// Subscriptions: detected recurring charges and their history.
// ---------------------------------------------------------------------------

/**
 * A detected recurring commitment.
 *
 * Derived, not authored: every row is rebuilt from the transactions each time
 * detection runs, so a subscription that stops recurring stops existing rather
 * than lingering as a charge the owner no longer has.
 *
 * `status` distinguishes one that is still arriving from one that has not been
 * seen for noticeably longer than its own cadence.
 */
export const subscriptions = pgTable('subscriptions', {
  id: uuid('id').primaryKey().defaultRandom(),
  merchant: text('merchant').notNull(),
  /** Lower-cased key the charges were grouped by. */
  normalizedMerchant: text('normalized_merchant').notNull(),
  /** 'weekly' | 'biweekly' | 'monthly' | 'quarterly' | 'annual' */
  cadence: text('cadence').notNull(),
  expectedAmount: bigint('expected_amount', { mode: 'bigint' }).notNull(),
  currency: text('currency').notNull(),
  intervalDays: integer('interval_days').notNull(),
  nextExpectedDate: date('next_expected_date', { mode: 'string' }),
  firstCharge: date('first_charge', { mode: 'string' }).notNull(),
  lastCharge: date('last_charge', { mode: 'string' }).notNull(),
  /** 'active' | 'lapsed' */
  status: text('status').notNull().default('active'),
  /** Set when a settled price change was detected. */
  previousAmount: bigint('previous_amount', { mode: 'bigint' }),
  priceChangedAt: date('price_changed_at', { mode: 'string' }),
  categoryId: uuid('category_id'),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [uniqueIndex('subscriptions_normalized_merchant_key').on(t.normalizedMerchant)]);

/** Which transactions make up a subscription, so the claim can be checked. */
export const subscriptionCharges = pgTable('subscription_charges', {
  id: uuid('id').primaryKey().defaultRandom(),
  subscriptionId: uuid('subscription_id')
    .notNull()
    .references(() => subscriptions.id, { onDelete: 'cascade' }),
  transactionId: uuid('transaction_id')
    .notNull()
    .references(() => transactions.id, { onDelete: 'cascade' }),
}, (t) => [
  uniqueIndex('subscription_charges_unique').on(t.subscriptionId, t.transactionId),
]);

export type Subscription = typeof subscriptions.$inferSelect;

// ---------------------------------------------------------------------------
// Historical import: statement files and what came from them.
// ---------------------------------------------------------------------------

/**
 * One CSV import, staged before it is applied.
 *
 * A file is parsed, normalized and reconciled against existing history at
 * upload time, and the result is held here for review. Nothing reaches the
 * ledger until the owner confirms it (spec §14: never silently import
 * ambiguous data).
 *
 * `staged` holds the reconciled rows as JSON. At personal scale a statement is
 * a few hundred rows, so this avoids a staging table without any real cost —
 * and the payload never crosses to the browser in full.
 */
export const imports = pgTable('imports', {
  id: uuid('id').primaryKey().defaultRandom(),
  filename: text('filename').notNull(),
  /** Which format profile read the file. */
  profileId: text('profile_id').notNull(),
  accountId: uuid('account_id')
    .notNull()
    .references(() => accounts.id, { onDelete: 'cascade' }),
  currency: text('currency').notNull(),
  dateOrder: text('date_order').notNull(),
  /** 'preview' | 'applied' | 'discarded' */
  status: text('status').notNull().default('preview'),
  staged: jsonb('staged').notNull(),
  rowsImported: integer('rows_imported').notNull().default(0),
  rowsSkipped: integer('rows_skipped').notNull().default(0),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  appliedAt: timestamp('applied_at', { withTimezone: true }),
});

export type Import = typeof imports.$inferSelect;

// ---------------------------------------------------------------------------
// Notifications: what Slope may say, and where to push it.
// ---------------------------------------------------------------------------

/**
 * A notification Slope decided was worth sending.
 *
 * `dedupeKey` is unique and carries the whole anti-repeat policy: a price
 * change keyed on both prices, a trajectory warning keyed on the month, a
 * weekly summary keyed on the ISO week. Re-running evaluation as often as one
 * likes cannot produce the same notification twice.
 */
export const notifications = pgTable('notifications', {
  id: uuid('id').primaryKey().defaultRandom(),
  type: text('type').notNull(),
  title: text('title').notNull(),
  body: text('body').notNull(),
  dedupeKey: text('dedupe_key').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  readAt: timestamp('read_at', { withTimezone: true }),
  /** Set once a push was actually delivered, so failures are visible. */
  pushedAt: timestamp('pushed_at', { withTimezone: true }),
}, (t) => [
  uniqueIndex('notifications_dedupe_key').on(t.dedupeKey),
  index('notifications_created_idx').on(t.createdAt),
]);

/** Each category is independently switchable (spec §13). */
export const notificationPreferences = pgTable('notification_preferences', {
  type: text('type').primaryKey(),
  enabled: boolean('enabled').notNull().default(true),
});

/**
 * A browser push endpoint.
 *
 * Stored per device, because the same person installs the PWA on more than one.
 * The keys here are the browser's own public material — they encrypt to that
 * endpoint and grant nothing else.
 */
export const pushSubscriptions = pgTable('push_subscriptions', {
  id: uuid('id').primaryKey().defaultRandom(),
  endpoint: text('endpoint').notNull(),
  p256dh: text('p256dh').notNull(),
  auth: text('auth').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  lastFailureAt: timestamp('last_failure_at', { withTimezone: true }),
}, (t) => [uniqueIndex('push_subscriptions_endpoint_key').on(t.endpoint)]);

export type Notification = typeof notifications.$inferSelect;
export type NotificationPreference = typeof notificationPreferences.$inferSelect;
