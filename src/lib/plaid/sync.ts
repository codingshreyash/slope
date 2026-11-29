/**
 * Item linking and synchronization.
 *
 * The whole of this module's correctness lives in one property: running sync twice
 * must leave the database identical to running it once. Every write here is an
 * upsert keyed on a provider identifier, and the transaction cursor is only
 * advanced after the page it describes has been committed.
 */

import 'server-only';
import { and, desc, eq, inArray, notInArray, sql as raw } from 'drizzle-orm';
import { db } from '@/db';
import {
  accounts,
  institutions,
  investmentCashFlows,
  investmentHoldings,
  plaidItems,
  securities,
  transactions,
  type PlaidItem,
} from '@/db/schema';
import {
  PlaidError,
  exchangePublicToken,
  getAccounts,
  getBalances,
  getHoldings,
  getInstitution,
  getInvestmentTransactions,
  getItem,
  syncTransactions,
} from './client';
import { classifyInvestmentFlow, toSlopeSign } from '@/lib/portfolio/flows';
import { currencyOf } from './normalize';
import { fromDecimal } from '@/lib/money';
import {
  normalizeAccount,
  normalizeHolding,
  normalizeSecurity,
  normalizeTransaction,
} from './normalize';
import { openAccessToken, sealAccessToken } from './token';
import { applyClassification, type ClassificationSummary } from '@/lib/categories/apply';
import { recordObservedSnapshots } from '@/lib/networth/service';
import { detectSubscriptions, type DetectionSummary } from '@/lib/subscriptions/service';
import { LOCK_SYNC, withAdvisoryLock } from '@/lib/db/lock';

export { openAccessToken, sealAccessToken };

/**
 * How many institutions to sync at once.
 *
 * Each is mostly network wait, so this is about not overwhelming the database
 * pool with concurrent writers rather than about CPU. Four covers the common
 * case in one round.
 */
const SYNC_CONCURRENCY = 4;

/** Rows per statement. Postgres takes 65535 parameters; each row uses eleven. */
const WRITE_CHUNK = 500;

export interface SyncResult {
  itemId: string;
  institutionName: string;
  accountsSynced: number;
  transactionsAdded: number;
  transactionsUpdated: number;
  transactionsRemoved: number;
  holdingsSynced: number;
  cashFlowsSynced: number;
  /** Products this Item does not offer. Not an error, just absence. */
  skipped: string[];
  warnings: string[];
  /**
   * Set when this Item could not be synced at all. Other Items still sync:
   * one institution having a bad day must not blind the owner to the rest.
   */
  failed?: string;
}

/**
 * Exchange a public token and record the Item.
 *
 * Re-linking an institution that is already connected updates the existing row
 * rather than creating a second one — Plaid issues a new access token but keeps
 * the same item_id, so the unique constraint is what makes reconnecting safe.
 */
export async function linkItem(publicToken: string): Promise<{ plaidItemId: string }> {
  const { accessToken, itemId } = await exchangePublicToken(publicToken);

  const item = await getItem(accessToken);
  const institutionName = item.institutionId
    ? (await getInstitution(item.institutionId)).name
    : 'Unknown institution';

  const plaidInstitutionId = item.institutionId ?? `unknown:${itemId}`;

  const [institution] = await db
    .insert(institutions)
    .values({ plaidInstitutionId, name: institutionName })
    .onConflictDoUpdate({
      target: institutions.plaidInstitutionId,
      set: { name: institutionName },
    })
    .returning();

  const [row] = await db
    .insert(plaidItems)
    .values({
      institutionId: institution.id,
      providerItemId: itemId,
      accessToken: sealAccessToken(accessToken),
      status: 'active',
    })
    .onConflictDoUpdate({
      target: plaidItems.providerItemId,
      set: {
        accessToken: sealAccessToken(accessToken),
        institutionId: institution.id,
        status: 'active',
        errorCode: null,
        updatedAt: new Date(),
      },
    })
    .returning();

  return { plaidItemId: row.id };
}

/**
 * Sync, then make sense of what arrived.
 *
 * Classification runs over the whole ledger rather than just the new rows, so
 * a rule written today also fixes history — which is what someone expects
 * after saying "always categorize this as Dining". At personal scale that is a
 * few hundred rows and costs nothing.
 */
export interface SyncOutcome {
  results: SyncResult[];
  classification: ClassificationSummary;
  snapshots: number;
  subscriptions: DetectionSummary;
}

/**
 * Raised when a sync is already running. The caller decides whether that is
 * worth telling anyone about: a person who pressed Sync should hear it, the
 * refresh on app open should not.
 */
export class SyncBusyError extends Error {
  constructor() {
    super('A sync is already running.');
    this.name = 'SyncBusyError';
  }
}

export async function syncAndClassify(
  plaidItemId?: string,
  { live = true }: { live?: boolean } = {},
): Promise<SyncOutcome> {
  /*
   * One sync at a time, enforced by the database rather than by this process.
   * See lib/db/lock.ts for what two concurrent runs do to the transaction
   * cursor.
   */
  const outcome = await withAdvisoryLock(LOCK_SYNC, async () => {
    const results = plaidItemId
      ? [await syncItemById(plaidItemId, { live })]
      : await syncAllItems({ live });
    const snapshots = await recordObservedSnapshots();
    const classification = await applyClassification();
    // After classification, so category-based eligibility uses fresh categories.
    const subs = await detectSubscriptions();
    return { results, classification, snapshots, subscriptions: subs };
  });

  if (!outcome.ran) throw new SyncBusyError();
  return outcome.result;
}

/**
 * Sync every Item, isolating failures.
 *
 * An error in one institution used to abort the whole loop, so a single
 * unparseable holding at one brokerage left every other account stale — with
 * a generic "something went wrong" and no way to tell which. Each Item now
 * reports its own outcome.
 */
export async function syncAllItems({ live = true } = {}): Promise<SyncResult[]> {
  const items = await db.select().from(plaidItems);

  /*
   * Institutions are synced together, not one after another.
   *
   * Each one is mostly waiting on a different company's servers, and serially
   * that wait is the whole runtime: four institutions at around seven seconds
   * each used most of the daily job's budget, which is why the cron was moved
   * to cached balances rather than made faster. Now the slowest institution
   * sets the pace instead of the sum of all of them.
   *
   * Bounded rather than unbounded: the database pool is small — one connection
   * in production — and every item writes as it goes, so letting twenty
   * institutions start at once would queue them on the pool instead of the
   * network and lose the point.
   */
  const results: SyncResult[] = new Array(items.length);
  let next = 0;

  const worker = async () => {
    for (;;) {
      const index = next++;
      const item = items[index];
      if (!item) return;

      try {
        results[index] = await syncItem(item, { live });
      } catch (error) {
        // One institution having a bad day must not blind the owner to the
        // rest, which is the same promise the serial version made.
        const [institution] = await db
          .select()
          .from(institutions)
          .where(eq(institutions.id, item.institutionId))
          .limit(1);

        results[index] = {
          itemId: item.id,
          institutionName: institution?.name ?? 'Unknown institution',
          accountsSynced: 0,
          transactionsAdded: 0,
          transactionsUpdated: 0,
          transactionsRemoved: 0,
          holdingsSynced: 0,
          cashFlowsSynced: 0,
          skipped: [],
          warnings: [],
          failed: describeFailure(error),
        };
      }
    }
  };

  await Promise.all(
    Array.from({ length: Math.min(SYNC_CONCURRENCY, items.length) }, worker),
  );

  // Order follows the item list, not completion, so the result reads the same
  // way twice regardless of which institution happened to answer first.
  return results;
}

/**
 * A failure description safe to show the owner.
 *
 * PlaidError and Slope's own money errors describe the shape of the problem
 * and are worth reading. Anything else could carry a query or a payload, so it
 * is reduced to its type (spec §18, Principle 4).
 */
function describeFailure(error: unknown): string {
  if (error instanceof PlaidError) return error.displayMessage ?? error.message;
  if (
    error instanceof Error &&
    ['MoneyParseError', 'CurrencyUnknownError', 'EncryptionError'].includes(error.name)
  ) {
    return error.message;
  }
  return error instanceof Error ? `Unexpected ${error.name}.` : 'Unexpected failure.';
}

export async function syncItemById(
  plaidItemId: string,
  { live = true } = {},
): Promise<SyncResult> {
  const [item] = await db.select().from(plaidItems).where(eq(plaidItems.id, plaidItemId)).limit(1);
  if (!item) throw new Error('No such connection.');
  return syncItem(item, { live });
}

/**
 * Sync one Item.
 *
 * Order matters: accounts first, because transactions and holdings reference
 * them. A product this Item does not offer is recorded in `skipped` and is not
 * an error — most banks have no investments, and most brokerages have no
 * ordinary transactions.
 */
export async function syncItem(
  item: PlaidItem,
  { live = true }: { live?: boolean } = {},
): Promise<SyncResult> {
  const [institution] = await db
    .select()
    .from(institutions)
    .where(eq(institutions.id, item.institutionId))
    .limit(1);

  const result: SyncResult = {
    itemId: item.id,
    institutionName: institution?.name ?? 'Unknown institution',
    accountsSynced: 0,
    transactionsAdded: 0,
    transactionsUpdated: 0,
    transactionsRemoved: 0,
    holdingsSynced: 0,
    cashFlowsSynced: 0,
    skipped: [],
    warnings: [],
  };

  const accessToken = openAccessToken(item.accessToken);

  try {
    result.accountsSynced = await syncAccounts(item.id, accessToken, live);
  } catch (error) {
    await recordItemError(item.id, error);
    throw error;
  }

  // Transactions and investments fail independently. A brokerage that offers no
  // transactions should not stop its holdings from syncing, and vice versa.
  try {
    const txns = await syncItemTransactions(item, accessToken);
    result.transactionsAdded = txns.added;
    result.transactionsUpdated = txns.updated;
    result.transactionsRemoved = txns.removed;
  } catch (error) {
    if (error instanceof PlaidError && error.isUnsupportedProduct) {
      result.skipped.push('transactions');
    } else if (error instanceof PlaidError && error.isNotReady) {
      result.warnings.push('Plaid is still preparing transactions. Sync again shortly.');
    } else if (error instanceof PlaidError) {
      await recordItemError(item.id, error);
      throw error;
    } else {
      // A data problem in one product should not cost the owner the others.
      // Surfaced, never swallowed.
      result.warnings.push(`Transactions failed: ${describeFailure(error)}`);
    }
  }

  try {
    result.holdingsSynced = await syncItemHoldings(item.id, accessToken);
  } catch (error) {
    if (error instanceof PlaidError && error.isUnsupportedProduct) {
      result.skipped.push('investments');
    } else if (error instanceof PlaidError && error.isNotReady) {
      result.warnings.push('Plaid is still preparing holdings. Sync again shortly.');
    } else if (error instanceof PlaidError) {
      await recordItemError(item.id, error);
      throw error;
    } else {
      result.warnings.push(`Holdings failed: ${describeFailure(error)}`);
    }
  }

  try {
    result.cashFlowsSynced = await syncItemCashFlows(item.id, accessToken);
  } catch (error) {
    if (error instanceof PlaidError && error.isUnsupportedProduct) {
      // Already noted by the holdings step if relevant.
    } else if (error instanceof PlaidError && error.isNotReady) {
      result.warnings.push('Plaid is still preparing investment history. Sync again shortly.');
    } else if (error instanceof PlaidError) {
      await recordItemError(item.id, error);
      throw error;
    } else {
      result.warnings.push(`Investment history failed: ${describeFailure(error)}`);
    }
  }

  /*
   * `lastSuccessfulSync` means every product that was attempted came back, not
   * merely that the call returned. Home reads this to say "Updated just now",
   * and an institution whose transactions failed while its balances succeeded
   * used to report as fully current — the one case the freshness line exists
   * to catch. A product the institution does not offer is absence, not
   * failure, so `skipped` does not count against it.
   */
  const partial = result.warnings.length > 0;
  await db
    .update(plaidItems)
    .set({
      status: 'active',
      errorCode: null,
      ...(partial ? {} : { lastSuccessfulSync: new Date() }),
      updatedAt: new Date(),
    })
    .where(eq(plaidItems.id, item.id));

  return result;
}

async function syncAccounts(
  plaidItemId: string,
  accessToken: string,
  live: boolean,
): Promise<number> {
  // Live only when a person is waiting. See getBalances.
  const fetched = live ? await getBalances(accessToken) : await getAccounts(accessToken);
  const now = new Date();

  for (const account of fetched) {
    const normalized = normalizeAccount(account);
    await db
      .insert(accounts)
      .values({ plaidItemId, ...normalized, balanceAsOf: now })
      .onConflictDoUpdate({
        target: accounts.providerAccountId,
        set: {
          plaidItemId,
          name: normalized.name,
          officialName: normalized.officialName,
          type: normalized.type,
          subtype: normalized.subtype,
          mask: normalized.mask,
          currentBalance: normalized.currentBalance,
          availableBalance: normalized.availableBalance,
          currency: normalized.currency,
          balanceAsOf: now,
          updatedAt: now,
        },
      });
  }

  return fetched.length;
}

/** provider account id → Slope account id, for the accounts of one Item. */
async function accountIdMap(plaidItemId: string): Promise<Map<string, string>> {
  const rows = await db
    .select({ id: accounts.id, providerAccountId: accounts.providerAccountId })
    .from(accounts)
    .where(eq(accounts.plaidItemId, plaidItemId));
  return new Map(rows.map((r) => [r.providerAccountId, r.id]));
}

async function syncItemTransactions(
  item: PlaidItem,
  accessToken: string,
): Promise<{ added: number; updated: number; removed: number }> {
  const byProviderId = await accountIdMap(item.id);
  const counts = { added: 0, updated: 0, removed: 0 };

  let cursor = item.transactionsCursor;
  let hasMore = true;
  let restarted = false;

  while (hasMore) {
    let page;
    try {
      page = await syncTransactions(accessToken, cursor);
    } catch (error) {
      // Plaid invalidates a cursor if the Item changed mid-pagination. The
      // documented remedy is to restart from the last committed cursor.
      if (
        error instanceof PlaidError &&
        error.code === 'TRANSACTIONS_SYNC_MUTATION_DURING_PAGINATION' &&
        !restarted
      ) {
        restarted = true;
        cursor = item.transactionsCursor;
        continue;
      }
      throw error;
    }

    /*
     * A page is written in one statement rather than one per transaction.
     *
     * A first sync pulling two years is thousands of sequential round trips
     * otherwise, and each is a full network turn to the database for a row
     * that was already in hand. `xmax = 0` still distinguishes an insert from
     * an update, per row, inside the batch — which is what keeps the
     * added/updated counts meaningful rather than approximate.
     */
    const rows = [];
    const supersededPendingIds: string[] = [];

    for (const txn of [...page.added, ...page.modified]) {
      const accountId = byProviderId.get(txn.account_id);
      if (!accountId) continue; // Belongs to an account this Item no longer exposes.

      const normalized = normalizeTransaction(txn);
      if (normalized.providerPendingTransactionId) {
        supersededPendingIds.push(normalized.providerPendingTransactionId);
      }

      rows.push({
        accountId,
        providerTransactionId: normalized.providerTransactionId,
        providerPendingTransactionId: normalized.providerPendingTransactionId,
        merchantName: normalized.merchantName,
        originalDescription: normalized.originalDescription,
        amount: normalized.amount,
        currency: normalized.currency,
        date: normalized.date,
        pending: normalized.pending,
        providerCategoryPrimary: normalized.providerCategoryPrimary,
        providerCategoryDetailed: normalized.providerCategoryDetailed,
      });
    }

    /*
     * A posted transaction supersedes the pending one it came from. Plaid
     * also reports the pending id under `removed`, but relying on both means
     * a missed removal notice cannot produce a double charge. Done before the
     * upsert, as it was per-row, so the posted row never coexists with its
     * pending twin.
     */
    for (let i = 0; i < supersededPendingIds.length; i += WRITE_CHUNK) {
      await db
        .delete(transactions)
        .where(
          inArray(transactions.providerTransactionId, supersededPendingIds.slice(i, i + WRITE_CHUNK)),
        );
    }

    for (let i = 0; i < rows.length; i += WRITE_CHUNK) {
      const chunk = rows.slice(i, i + WRITE_CHUNK);
      const written = await db
        .insert(transactions)
        .values(chunk)
        .onConflictDoUpdate({
          target: transactions.providerTransactionId,
          set: {
            accountId: raw`excluded.account_id`,
            providerPendingTransactionId: raw`excluded.provider_pending_transaction_id`,
            merchantName: raw`excluded.merchant_name`,
            originalDescription: raw`excluded.original_description`,
            amount: raw`excluded.amount`,
            currency: raw`excluded.currency`,
            date: raw`excluded.date`,
            pending: raw`excluded.pending`,
            providerCategoryPrimary: raw`excluded.provider_category_primary`,
            providerCategoryDetailed: raw`excluded.provider_category_detailed`,
            updatedAt: new Date(),
          },
        })
        .returning({ inserted: raw<boolean>`(xmax = 0)` });

      for (const row of written) {
        if (row.inserted) counts.added += 1;
        else counts.updated += 1;
      }
    }

    if (page.removed.length > 0) {
      const deleted = await db
        .delete(transactions)
        .where(inArray(transactions.providerTransactionId, page.removed))
        .returning({ id: transactions.id });
      counts.removed += deleted.length;
    }

    // Commit the cursor only once this page's writes have landed. A crash
    // before this point replays the page, which the upserts absorb.
    cursor = page.nextCursor;
    hasMore = page.hasMore;
    await db
      .update(plaidItems)
      .set({ transactionsCursor: cursor, updatedAt: new Date() })
      .where(eq(plaidItems.id, item.id));
  }

  return counts;
}

async function syncItemHoldings(plaidItemId: string, accessToken: string): Promise<number> {
  const { holdings, securities: fetchedSecurities } = await getHoldings(accessToken);
  const byProviderId = await accountIdMap(plaidItemId);
  const now = new Date();

  const securityIdMap = new Map<string, string>();
  for (const security of fetchedSecurities) {
    const normalized = normalizeSecurity(security);
    const [row] = await db
      .insert(securities)
      .values({ ...normalized, updatedAt: now })
      .onConflictDoUpdate({
        target: securities.providerSecurityId,
        set: {
          ticker: normalized.ticker,
          name: normalized.name,
          type: normalized.type,
          closePrice: normalized.closePrice,
          closePriceAsOf: normalized.closePriceAsOf,
          currency: normalized.currency,
          updatedAt: now,
        },
      })
      .returning({ id: securities.id });
    securityIdMap.set(normalized.providerSecurityId, row.id);
  }

  const touched = new Map<string, string[]>();
  let count = 0;

  for (const holding of holdings) {
    const normalized = normalizeHolding(holding);
    const accountId = byProviderId.get(normalized.providerAccountId);
    const securityId = securityIdMap.get(normalized.providerSecurityId);
    if (!accountId || !securityId) continue;

    await db
      .insert(investmentHoldings)
      .values({
        accountId,
        securityId,
        quantity: normalized.quantity,
        institutionPrice: normalized.institutionPrice,
        institutionValue: normalized.institutionValue,
        costBasis: normalized.costBasis,
        currency: normalized.currency,
        asOf: now,
      })
      .onConflictDoUpdate({
        target: [investmentHoldings.accountId, investmentHoldings.securityId],
        set: {
          quantity: normalized.quantity,
          institutionPrice: normalized.institutionPrice,
          institutionValue: normalized.institutionValue,
          costBasis: normalized.costBasis,
          currency: normalized.currency,
          asOf: now,
        },
      });

    {
      const bucket = touched.get(accountId);
      if (bucket) bucket.push(securityId);
      else touched.set(accountId, [securityId]);
    }
    count += 1;
  }

  // A position that was sold no longer appears in the response, so it has to be
  // removed rather than left behind as a stale holding.
  for (const [accountId, securityIds] of touched) {
    await db
      .delete(investmentHoldings)
      .where(
        and(
          eq(investmentHoldings.accountId, accountId),
          notInArray(investmentHoldings.securityId, securityIds),
        ),
      );
  }

  return count;
}

/**
 * Pull investment transactions and record only what crosses the account
 * boundary in a way that matters for returns.
 *
 * Everything is stored, including internal activity, so a classification can
 * be revisited without re-fetching. Idempotent on Plaid's transaction id.
 *
 * The first run reaches two years back, which is as far as institutions
 * generally go. Later runs only ask for what has happened since the newest
 * flow already stored, with a fortnight of overlap for anything that settled
 * late — re-downloading two years of history nightly is work nobody needs.
 */
async function syncItemCashFlows(plaidItemId: string, accessToken: string): Promise<number> {
  const byProviderId = await accountIdMap(plaidItemId);
  const accountIds = [...byProviderId.values()];
  const today = new Date();
  const end = today.toISOString().slice(0, 10);

  const newest =
    accountIds.length === 0
      ? []
      : await db
          .select({ date: investmentCashFlows.date })
          .from(investmentCashFlows)
          .where(inArray(investmentCashFlows.accountId, accountIds))
          .orderBy(desc(investmentCashFlows.date))
          .limit(1);

  const start = newest[0]
    ? new Date(Date.parse(`${newest[0].date}T00:00:00Z`) - 14 * 86_400_000)
        .toISOString()
        .slice(0, 10)
    : new Date(today.getTime() - 730 * 86_400_000).toISOString().slice(0, 10);

  const fetched = await getInvestmentTransactions(accessToken, start, end);
  let count = 0;

  for (const txn of fetched) {
    const accountId = byProviderId.get(txn.account_id);
    if (!accountId) continue;

    const currency = currencyOf(txn);
    if (!currency) continue; // An amount with no unit is not usable.

    const flowType = classifyInvestmentFlow(txn);
    const amount = fromDecimal(toSlopeSign(txn.amount), currency).minor;

    const values = {
      accountId,
      providerTransactionId: txn.investment_transaction_id,
      date: txn.date,
      amount,
      currency,
      flowType,
      providerType: txn.type,
      providerSubtype: txn.subtype,
      description: txn.name ?? null,
    };

    await db
      .insert(investmentCashFlows)
      .values(values)
      .onConflictDoUpdate({
        target: investmentCashFlows.providerTransactionId,
        set: values,
      });
    count += 1;
  }

  return count;
}

/** Record why an Item stopped working, for display on the Accounts page. */
async function recordItemError(plaidItemId: string, error: unknown): Promise<void> {
  if (!(error instanceof PlaidError)) return;

  const status = error.needsReconnect
    ? 'reconnect_required'
    : error.isRevoked
      ? 'revoked'
      : 'active';

  await db
    .update(plaidItems)
    .set({ status, errorCode: error.code, updatedAt: new Date() })
    .where(eq(plaidItems.id, plaidItemId));
}
