/**
 * Plaid API client.
 *
 * Hand-written on `fetch` rather than the official SDK. Slope calls six
 * endpoints; the SDK is a generated axios client covering the whole surface,
 * including the money-movement products Slope must never be able to reach.
 * A small client keeps the dependency count down (spec §18, Principle 5) and,
 * more usefully, validates exactly the response fields Slope depends on — so a
 * shape change surfaces as a clear error instead of an undefined three layers
 * down.
 *
 * Nothing here logs a request or response body. Plaid payloads contain account
 * numbers, balances and merchant history (spec §18, Principle 4).
 */

import 'server-only';
import { z } from 'zod';
import { env } from '@/lib/env';

const BASE_URL = {
  sandbox: 'https://sandbox.plaid.com',
  production: 'https://production.plaid.com',
} as const;

/**
 * Slope is read-only. These two lists are the whole of what it may ask for.
 *
 * The split matters. Plaid Link hides any institution that does not support
 * every REQUIRED product, so listing `investments` as required silently makes
 * Slope unable to connect ordinary banks — Capital One supports transactions
 * but not investments, and Link reports that as "connectivity not supported
 * between Capital One and Slope", which reads like a Plaid problem and is not.
 *
 * Transactions are the floor: without them there is no cash flow and no
 * balance history. Investments are taken when the institution offers them.
 */
export const PLAID_REQUIRED_PRODUCTS = ['transactions'] as const;
export const PLAID_OPTIONAL_PRODUCTS = ['investments'] as const;

/** Everything Slope may ever hold, for the read-only audit in the README. */
export const PLAID_PRODUCTS = [
  ...PLAID_REQUIRED_PRODUCTS,
  ...PLAID_OPTIONAL_PRODUCTS,
] as const;

export class PlaidError extends Error {
  constructor(
    readonly code: string,
    readonly type: string,
    /** Plaid's own user-facing text, safe to display. */
    readonly displayMessage: string | null,
    message: string,
    readonly requestId?: string,
  ) {
    super(message);
    this.name = 'PlaidError';
  }

  /** The user must re-authenticate at the institution. */
  get needsReconnect(): boolean {
    return this.code === 'ITEM_LOGIN_REQUIRED' || this.code === 'PENDING_EXPIRATION';
  }

  /** The Item no longer exists on Plaid's side. */
  get isRevoked(): boolean {
    return this.code === 'ITEM_NOT_FOUND' || this.code === 'ACCESS_NOT_GRANTED';
  }

  /**
   * Plaid is still preparing data for a freshly linked Item. Not a failure —
   * the caller should try again shortly.
   */
  get isNotReady(): boolean {
    return this.code === 'PRODUCT_NOT_READY';
  }

  /** This Item has nothing to offer for the requested product. */
  get isUnsupportedProduct(): boolean {
    return (
      this.code === 'PRODUCTS_NOT_SUPPORTED' ||
      this.code === 'NO_INVESTMENT_ACCOUNTS' ||
      this.code === 'NO_ACCOUNTS'
    );
  }
}

export class PlaidNotConfiguredError extends Error {
  constructor() {
    super(
      'PLAID_CLIENT_ID and PLAID_SECRET are not set. Add them to .env.local — ' +
        'see .env.example.',
    );
    this.name = 'PlaidNotConfiguredError';
  }
}

function credentials() {
  const { PLAID_CLIENT_ID, PLAID_SECRET, PLAID_ENV } = env();
  if (!PLAID_CLIENT_ID || !PLAID_SECRET) throw new PlaidNotConfiguredError();
  return { client_id: PLAID_CLIENT_ID, secret: PLAID_SECRET, baseUrl: BASE_URL[PLAID_ENV] };
}

export function isPlaidConfigured(): boolean {
  const { PLAID_CLIENT_ID, PLAID_SECRET } = env();
  return Boolean(PLAID_CLIENT_ID && PLAID_SECRET);
}

const errorBody = z.object({
  error_code: z.string(),
  error_type: z.string(),
  error_message: z.string(),
  display_message: z.string().nullable().optional(),
  request_id: z.string().optional(),
});

async function call<T extends z.ZodTypeAny>(
  path: string,
  body: Record<string, unknown>,
  schema: T,
): Promise<z.infer<T>> {
  const { client_id, secret, baseUrl } = credentials();

  const response = await fetch(`${baseUrl}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ client_id, secret, ...body }),
    // A hung institution must not hang the request forever.
    signal: AbortSignal.timeout(60_000),
    cache: 'no-store',
  });

  const json: unknown = await response.json().catch(() => null);

  if (!response.ok) {
    const parsed = errorBody.safeParse(json);
    if (parsed.success) {
      const e = parsed.data;
      throw new PlaidError(
        e.error_code,
        e.error_type,
        e.display_message ?? null,
        // Plaid's error_message describes the failure, not the user's data.
        `${e.error_code}: ${e.error_message}`,
        e.request_id,
      );
    }
    throw new PlaidError(
      'UNKNOWN',
      'UNKNOWN',
      null,
      `Plaid ${path} failed with HTTP ${response.status}`,
    );
  }

  const parsed = schema.safeParse(json);
  if (!parsed.success) {
    // Report which fields are wrong, never their values.
    const where = parsed.error.issues.map((i) => i.path.join('.')).join(', ');
    throw new PlaidError(
      'RESPONSE_SHAPE',
      'SLOPE',
      null,
      `Plaid ${path} returned an unexpected shape at: ${where}`,
    );
  }
  return parsed.data;
}

// --- Response shapes: only the fields Slope actually reads. ----------------

const balances = z.object({
  current: z.number().nullable(),
  available: z.number().nullable(),
  iso_currency_code: z.string().nullable(),
  unofficial_currency_code: z.string().nullable().optional(),
});

const account = z.object({
  account_id: z.string(),
  name: z.string(),
  official_name: z.string().nullable().optional(),
  type: z.string(),
  subtype: z.string().nullable().optional(),
  mask: z.string().nullable().optional(),
  balances,
});

export type PlaidAccount = z.infer<typeof account>;

const personalFinanceCategory = z
  .object({ primary: z.string(), detailed: z.string() })
  .nullable()
  .optional();

const transaction = z.object({
  transaction_id: z.string(),
  account_id: z.string(),
  pending_transaction_id: z.string().nullable().optional(),
  name: z.string(),
  merchant_name: z.string().nullable().optional(),
  amount: z.number(),
  iso_currency_code: z.string().nullable(),
  unofficial_currency_code: z.string().nullable().optional(),
  /** Plaid's settled date in the institution's terms, already YYYY-MM-DD. */
  date: z.string(),
  authorized_date: z.string().nullable().optional(),
  pending: z.boolean(),
  personal_finance_category: personalFinanceCategory,
});

export type PlaidTransaction = z.infer<typeof transaction>;

const security = z.object({
  security_id: z.string(),
  ticker_symbol: z.string().nullable().optional(),
  name: z.string().nullable().optional(),
  type: z.string().nullable().optional(),
  close_price: z.number().nullable().optional(),
  close_price_as_of: z.string().nullable().optional(),
  iso_currency_code: z.string().nullable().optional(),
  unofficial_currency_code: z.string().nullable().optional(),
});

export type PlaidSecurity = z.infer<typeof security>;

const holding = z.object({
  account_id: z.string(),
  security_id: z.string(),
  quantity: z.number(),
  institution_price: z.number().nullable().optional(),
  institution_value: z.number().nullable().optional(),
  cost_basis: z.number().nullable().optional(),
  iso_currency_code: z.string().nullable().optional(),
  unofficial_currency_code: z.string().nullable().optional(),
});

export type PlaidHolding = z.infer<typeof holding>;

// --- Endpoints -------------------------------------------------------------

export async function createLinkToken(opts: {
  userId: string;
  /** Set to re-authenticate an existing Item (Link update mode). */
  accessToken?: string;
  /**
   * Update mode with account selection: lets the owner share accounts they
   * skipped when first linking, without creating a second connection to the
   * same institution.
   */
  accountSelection?: boolean;
  redirectUri?: string;
}): Promise<string> {
  const result = await call(
    '/link/token/create',
    {
      user: { client_user_id: opts.userId },
      client_name: 'Slope',
      language: 'en',
      country_codes: ['US'],
      // In update mode Plaid rejects `products`; the Item keeps the ones it has.
      ...(opts.accessToken
        ? {
            access_token: opts.accessToken,
            ...(opts.accountSelection
              ? { update: { account_selection_enabled: true } }
              : {}),
          }
        : {
            products: PLAID_REQUIRED_PRODUCTS,
            optional_products: PLAID_OPTIONAL_PRODUCTS,
          }),
      ...(opts.redirectUri ? { redirect_uri: opts.redirectUri } : {}),
    },
    z.object({ link_token: z.string() }),
  );
  return result.link_token;
}

export async function exchangePublicToken(
  publicToken: string,
): Promise<{ accessToken: string; itemId: string }> {
  const result = await call(
    '/item/public_token/exchange',
    { public_token: publicToken },
    z.object({ access_token: z.string(), item_id: z.string() }),
  );
  return { accessToken: result.access_token, itemId: result.item_id };
}

export async function getItem(accessToken: string): Promise<{
  itemId: string;
  institutionId: string | null;
  availableProducts: string[];
  billedProducts: string[];
}> {
  const result = await call(
    '/item/get',
    { access_token: accessToken },
    z.object({
      item: z.object({
        item_id: z.string(),
        institution_id: z.string().nullable().optional(),
        available_products: z.array(z.string()).default([]),
        billed_products: z.array(z.string()).default([]),
      }),
    }),
  );
  return {
    itemId: result.item.item_id,
    institutionId: result.item.institution_id ?? null,
    availableProducts: result.item.available_products,
    billedProducts: result.item.billed_products,
  };
}

export async function getInstitution(institutionId: string): Promise<{ name: string }> {
  const result = await call(
    '/institutions/get_by_id',
    { institution_id: institutionId, country_codes: ['US'] },
    z.object({ institution: z.object({ name: z.string() }) }),
  );
  return { name: result.institution.name };
}

/**
 * Balances as Plaid last saw them. Returns immediately.
 *
 * Plaid refreshes these on its own schedule, so they are usually hours old at
 * worst — fine for a scheduled job, and the difference between a daily sync
 * that completes and one that times out.
 */
export async function getAccounts(accessToken: string): Promise<PlaidAccount[]> {
  const result = await call(
    '/accounts/get',
    { access_token: accessToken },
    z.object({ accounts: z.array(account) }),
  );
  return result.accounts;
}

/**
 * Balances fetched live from the institution.
 *
 * Makes the bank actually answer, which is slow and wildly variable — measured
 * at 3.8s for one institution and 34s for another on the same run. Worth it
 * when someone taps Sync and is waiting for a current number; ruinous inside a
 * scheduled function with a hard time limit.
 */
export async function getBalances(accessToken: string): Promise<PlaidAccount[]> {
  const result = await call(
    '/accounts/balance/get',
    { access_token: accessToken },
    z.object({ accounts: z.array(account) }),
  );
  return result.accounts;
}

export interface TransactionsSyncPage {
  added: PlaidTransaction[];
  modified: PlaidTransaction[];
  removed: string[];
  nextCursor: string;
  hasMore: boolean;
}

/**
 * One page of incremental changes. The caller loops while `hasMore`.
 *
 * Passing no cursor means "everything from the beginning", which is what the
 * first sync after linking does.
 */
export async function syncTransactions(
  accessToken: string,
  cursor: string | null,
): Promise<TransactionsSyncPage> {
  const result = await call(
    '/transactions/sync',
    {
      access_token: accessToken,
      ...(cursor ? { cursor } : {}),
      count: 500,
    },
    z.object({
      added: z.array(transaction),
      modified: z.array(transaction),
      removed: z.array(z.object({ transaction_id: z.string() })),
      next_cursor: z.string(),
      has_more: z.boolean(),
    }),
  );

  return {
    added: result.added,
    modified: result.modified,
    removed: result.removed.map((r) => r.transaction_id),
    nextCursor: result.next_cursor,
    hasMore: result.has_more,
  };
}

const investmentTransaction = z.object({
  investment_transaction_id: z.string(),
  account_id: z.string(),
  date: z.string(),
  name: z.string().nullable().optional(),
  amount: z.number(),
  type: z.string(),
  subtype: z.string(),
  iso_currency_code: z.string().nullable().optional(),
  unofficial_currency_code: z.string().nullable().optional(),
});

export type PlaidInvestmentTransaction = z.infer<typeof investmentTransaction>;

/**
 * Investment transactions — buys, sells, dividends and, critically, the
 * deposits and withdrawals that must never be counted as performance.
 *
 * Paginated by offset rather than a cursor; the endpoint has no sync variant.
 */
export async function getInvestmentTransactions(
  accessToken: string,
  startDate: string,
  endDate: string,
): Promise<PlaidInvestmentTransaction[]> {
  const all: PlaidInvestmentTransaction[] = [];
  let offset = 0;

  for (;;) {
    const result = await call(
      '/investments/transactions/get',
      {
        access_token: accessToken,
        start_date: startDate,
        end_date: endDate,
        options: { count: 500, offset },
      },
      z.object({
        investment_transactions: z.array(investmentTransaction),
        total_investment_transactions: z.number(),
      }),
    );

    all.push(...result.investment_transactions);
    offset += result.investment_transactions.length;

    if (result.investment_transactions.length === 0) break;
    if (all.length >= result.total_investment_transactions) break;
  }

  return all;
}

export async function getHoldings(accessToken: string): Promise<{
  holdings: PlaidHolding[];
  securities: PlaidSecurity[];
}> {
  const result = await call(
    '/investments/holdings/get',
    { access_token: accessToken },
    z.object({
      holdings: z.array(holding),
      securities: z.array(security),
    }),
  );
  return { holdings: result.holdings, securities: result.securities };
}
