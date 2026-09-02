/**
 * Synchronization correctness.
 *
 * Plaid is mocked at the client boundary — everything below it (normalization,
 * upserts, cursor handling, pending reconciliation) is the real code running
 * against real Postgres. That is the part that can produce a wrong number.
 *
 * The property under test throughout: syncing twice must leave the database
 * identical to syncing once (spec §25, "Plaid Resync").
 */

import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import type {
  PlaidAccount,
  PlaidHolding,
  PlaidSecurity,
  PlaidTransaction,
  TransactionsSyncPage,
} from '@/lib/plaid/client';

/** Mutable fake Plaid, controlled per test. */
const fake = vi.hoisted(() => ({
  accessToken: 'access-sandbox-11111111-2222-3333-4444-555555555555',
  itemId: 'item_abc',
  institutionId: 'ins_109508',
  institutionName: 'First Platypus Bank',
  accounts: [] as PlaidAccount[],
  pages: [] as TransactionsSyncPage[],
  holdings: [] as PlaidHolding[],
  securities: [] as PlaidSecurity[],
  investmentTransactions: [] as {
    investment_transaction_id: string;
    account_id: string;
    date: string;
    name: string | null;
    amount: number;
    type: string;
    subtype: string;
    iso_currency_code: string | null;
  }[],
  /** Cursors the code actually sent, in order. */
  cursorsSeen: [] as (string | null)[],
  balancesError: null as Error | null,
  holdingsError: null as Error | null,
  transactionsError: null as Error | null,
}));

vi.mock('@/lib/plaid/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/plaid/client')>();
  return {
    ...actual,
    exchangePublicToken: async () => ({
      accessToken: fake.accessToken,
      itemId: fake.itemId,
    }),
    getItem: async () => ({
      itemId: fake.itemId,
      institutionId: fake.institutionId,
      availableProducts: [],
      billedProducts: ['transactions'],
    }),
    getInstitution: async () => ({ name: fake.institutionName }),
    getBalances: async () => {
      if (fake.balancesError) throw fake.balancesError;
      return fake.accounts;
    },
    syncTransactions: async (_token: string, cursor: string | null) => {
      if (fake.transactionsError) throw fake.transactionsError;
      fake.cursorsSeen.push(cursor);
      const page = fake.pages.shift();
      if (!page) {
        return { added: [], modified: [], removed: [], nextCursor: cursor ?? 'c0', hasMore: false };
      }
      return page;
    },
    getHoldings: async () => {
      if (fake.holdingsError) throw fake.holdingsError;
      return { holdings: fake.holdings, securities: fake.securities };
    },
    getInvestmentTransactions: async () => fake.investmentTransactions,
  };
});

const { db } = await import('@/db');
const { accounts, institutions, investmentHoldings, plaidItems, securities, transactions } =
  await import('@/db/schema');
const { linkItem, openAccessToken, syncAllItems } = await import('@/lib/plaid/sync');
const { PlaidError } = await import('@/lib/plaid/client');
const { closeDatabase, resetDatabase } = await import('./helpers/db');

// --- fixtures --------------------------------------------------------------

const checking: PlaidAccount = {
  account_id: 'acc_checking',
  name: 'Plaid Checking',
  official_name: 'Plaid Gold Standard 0% Interest Checking',
  type: 'depository',
  subtype: 'checking',
  mask: '0000',
  balances: { current: 1100.0, available: 1000.5, iso_currency_code: 'USD' },
};

const brokerage: PlaidAccount = {
  account_id: 'acc_brokerage',
  name: 'Plaid Brokerage',
  type: 'investment',
  subtype: 'brokerage',
  mask: '4444',
  balances: { current: 12453.44, available: null, iso_currency_code: 'USD' },
};

const txn = (overrides: Partial<PlaidTransaction> & { transaction_id: string }): PlaidTransaction => ({
  account_id: 'acc_checking',
  name: 'UNITED AIRLINES',
  merchant_name: 'United Airlines',
  amount: 500,
  iso_currency_code: 'USD',
  date: '2026-03-10',
  pending: false,
  personal_finance_category: { primary: 'TRAVEL', detailed: 'TRAVEL_FLIGHTS' },
  ...overrides,
});

const page = (overrides: Partial<TransactionsSyncPage> = {}): TransactionsSyncPage => ({
  added: [],
  modified: [],
  removed: [],
  nextCursor: 'cursor-1',
  hasMore: false,
  ...overrides,
});

const vti: PlaidSecurity = {
  security_id: 'sec_vti',
  ticker_symbol: 'VTI',
  name: 'Vanguard Total Stock Market ETF',
  type: 'etf',
  close_price: 291.43,
  close_price_as_of: '2026-03-13',
  iso_currency_code: 'USD',
};

const bnd: PlaidSecurity = {
  security_id: 'sec_bnd',
  ticker_symbol: 'BND',
  name: 'Vanguard Total Bond Market ETF',
  type: 'etf',
  close_price: 72.11,
  close_price_as_of: '2026-03-13',
  iso_currency_code: 'USD',
};

const holdingOf = (securityId: string, quantity: number, value: number): PlaidHolding => ({
  account_id: 'acc_brokerage',
  security_id: securityId,
  quantity,
  institution_price: value / quantity,
  institution_value: value,
  cost_basis: null,
  iso_currency_code: 'USD',
});

beforeEach(async () => {
  await resetDatabase();
  fake.accounts = [checking];
  fake.pages = [];
  fake.holdings = [];
  fake.securities = [];
  fake.investmentTransactions = [];
  fake.cursorsSeen = [];
  fake.balancesError = null;
  fake.holdingsError = null;
  fake.transactionsError = null;
});

afterAll(closeDatabase);

async function link() {
  return linkItem('public-sandbox-token');
}

async function countTransactions() {
  return (await db.select().from(transactions)).length;
}

// --- tests -----------------------------------------------------------------

describe('linking', () => {
  it('records the institution, the item, and its accounts', async () => {
    fake.accounts = [checking, brokerage];
    await link();
    await syncAllItems();

    const [institution] = await db.select().from(institutions);
    expect(institution.name).toBe('First Platypus Bank');
    expect(institution.plaidInstitutionId).toBe('ins_109508');

    const rows = await db.select().from(accounts);
    expect(rows.map((r) => r.providerAccountId).sort()).toEqual(['acc_brokerage', 'acc_checking']);

    const account = rows.find((r) => r.providerAccountId === 'acc_checking')!;
    expect(account.currentBalance).toBe(110000n);
    expect(account.availableBalance).toBe(100050n);
    expect(account.currency).toBe('USD');
    expect(account.officialName).toBe('Plaid Gold Standard 0% Interest Checking');
  });

  it('never stores the access token in plaintext', async () => {
    await link();
    const [item] = await db.select().from(plaidItems);

    expect(item.accessToken).not.toContain(fake.accessToken);
    expect(item.accessToken).not.toContain('access-sandbox');
    expect(item.accessToken.startsWith('v1.')).toBe(true);
    // …and it still round-trips for the code that needs it.
    expect(openAccessToken(item.accessToken)).toBe(fake.accessToken);
  });

  it('re-linking the same institution updates the connection instead of duplicating it', async () => {
    await link();
    fake.accessToken = 'access-sandbox-99999999-8888-7777-6666-555555555555';
    await link();

    const items = await db.select().from(plaidItems);
    expect(items).toHaveLength(1);
    expect(openAccessToken(items[0].accessToken)).toBe(fake.accessToken);
    expect(items[0].status).toBe('active');
    expect(items[0].errorCode).toBeNull();

    expect(await db.select().from(institutions)).toHaveLength(1);
  });
});

describe('transaction sync is idempotent (spec §25)', () => {
  it('a second sync with nothing new changes nothing', async () => {
    fake.pages = [page({ added: [txn({ transaction_id: 't1' }), txn({ transaction_id: 't2' })] })];
    await link();
    const [first] = await syncAllItems();

    expect(first.transactionsAdded).toBe(2);
    expect(await countTransactions()).toBe(2);

    fake.pages = [];
    const [second] = await syncAllItems();

    expect(second.transactionsAdded).toBe(0);
    expect(second.transactionsUpdated).toBe(0);
    expect(await countTransactions()).toBe(2);
  });

  it('replaying the same page does not duplicate anything', async () => {
    const added = [txn({ transaction_id: 't1' }), txn({ transaction_id: 't2' })];
    fake.pages = [page({ added })];
    await link();
    await syncAllItems();

    // Same page delivered again — a crash between commit and cursor save.
    fake.pages = [page({ added })];
    const [second] = await syncAllItems();

    expect(await countTransactions()).toBe(2);
    expect(second.transactionsAdded).toBe(0);
    expect(second.transactionsUpdated).toBe(2);
  });

  it('sends the stored cursor on the next sync', async () => {
    fake.pages = [page({ added: [txn({ transaction_id: 't1' })], nextCursor: 'cursor-A' })];
    await link();
    await syncAllItems();

    fake.pages = [page({ nextCursor: 'cursor-B' })];
    await syncAllItems();

    // First call has no cursor, second resumes from what was persisted.
    expect(fake.cursorsSeen).toEqual([null, 'cursor-A']);
    const [item] = await db.select().from(plaidItems);
    expect(item.transactionsCursor).toBe('cursor-B');
  });

  it('follows pagination to the end', async () => {
    fake.pages = [
      page({ added: [txn({ transaction_id: 't1' })], nextCursor: 'c1', hasMore: true }),
      page({ added: [txn({ transaction_id: 't2' })], nextCursor: 'c2', hasMore: true }),
      page({ added: [txn({ transaction_id: 't3' })], nextCursor: 'c3', hasMore: false }),
    ];
    await link();
    const [result] = await syncAllItems();

    expect(result.transactionsAdded).toBe(3);
    expect(fake.cursorsSeen).toEqual([null, 'c1', 'c2']);
  });
});

describe('pending → posted must not duplicate spending (spec §25)', () => {
  it('replaces the pending row when the posted one arrives', async () => {
    fake.pages = [
      page({ added: [txn({ transaction_id: 't_pending', pending: true, amount: 500 })] }),
    ];
    await link();
    await syncAllItems();
    expect(await countTransactions()).toBe(1);

    // Plaid issues a NEW id for the posted transaction and reports the pending
    // one as removed.
    fake.pages = [
      page({
        added: [
          txn({
            transaction_id: 't_posted',
            pending: false,
            pending_transaction_id: 't_pending',
            amount: 512.4,
          }),
        ],
        removed: ['t_pending'],
        nextCursor: 'cursor-2',
      }),
    ];
    await syncAllItems();

    const rows = await db.select().from(transactions);
    expect(rows).toHaveLength(1);
    expect(rows[0].providerTransactionId).toBe('t_posted');
    expect(rows[0].pending).toBe(false);
    expect(rows[0].amount).toBe(-51240n);
  });

  it('still does not duplicate if the removal notice never arrives', async () => {
    // The link through pending_transaction_id is what makes this safe, rather
    // than trusting Plaid to always send the removal.
    fake.pages = [page({ added: [txn({ transaction_id: 't_pending', pending: true })] })];
    await link();
    await syncAllItems();

    fake.pages = [
      page({
        added: [
          txn({ transaction_id: 't_posted', pending: false, pending_transaction_id: 't_pending' }),
        ],
        nextCursor: 'cursor-2',
      }),
    ];
    await syncAllItems();

    const rows = await db.select().from(transactions);
    expect(rows).toHaveLength(1);
    expect(rows[0].providerTransactionId).toBe('t_posted');
  });

  it('the spending total does not double-count across the transition', async () => {
    fake.pages = [
      page({
        added: [
          txn({ transaction_id: 't_pending', pending: true, amount: 500 }),
          txn({ transaction_id: 't_other', amount: 20 }),
        ],
      }),
    ];
    await link();
    await syncAllItems();

    fake.pages = [
      page({
        added: [
          txn({
            transaction_id: 't_posted',
            pending_transaction_id: 't_pending',
            amount: 500,
          }),
        ],
        removed: ['t_pending'],
        nextCursor: 'cursor-2',
      }),
    ];
    await syncAllItems();

    const rows = await db.select().from(transactions);
    const total = rows.reduce((acc, r) => acc + r.amount, 0n);
    expect(total).toBe(-52000n); // -$500.00 and -$20.00, counted once each.
  });
});

describe('modifications and removals', () => {
  it('updates a modified transaction in place', async () => {
    fake.pages = [page({ added: [txn({ transaction_id: 't1', amount: 500 })] })];
    await link();
    await syncAllItems();

    fake.pages = [
      page({
        modified: [
          txn({ transaction_id: 't1', amount: 495.5, merchant_name: 'United Airlines Inc.' }),
        ],
        nextCursor: 'cursor-2',
      }),
    ];
    const [result] = await syncAllItems();

    const rows = await db.select().from(transactions);
    expect(rows).toHaveLength(1);
    expect(rows[0].amount).toBe(-49550n);
    expect(rows[0].merchantName).toBe('United Airlines Inc.');
    expect(result.transactionsUpdated).toBe(1);
  });

  it('deletes a removed transaction', async () => {
    fake.pages = [
      page({ added: [txn({ transaction_id: 't1' }), txn({ transaction_id: 't2' })] }),
    ];
    await link();
    await syncAllItems();

    fake.pages = [page({ removed: ['t1'], nextCursor: 'cursor-2' })];
    const [result] = await syncAllItems();

    const rows = await db.select().from(transactions);
    expect(rows.map((r) => r.providerTransactionId)).toEqual(['t2']);
    expect(result.transactionsRemoved).toBe(1);
  });

  it('ignores a transaction for an account this item does not expose', async () => {
    fake.pages = [
      page({
        added: [txn({ transaction_id: 't1' }), txn({ transaction_id: 't2', account_id: 'ghost' })],
      }),
    ];
    await link();
    const [result] = await syncAllItems();

    expect(await countTransactions()).toBe(1);
    expect(result.transactionsAdded).toBe(1);
  });
});

describe('balances', () => {
  it('refreshes on every sync', async () => {
    await link();
    await syncAllItems();

    fake.accounts = [
      { ...checking, balances: { current: 940.25, available: 900.25, iso_currency_code: 'USD' } },
    ];
    await syncAllItems();

    const rows = await db.select().from(accounts);
    expect(rows).toHaveLength(1);
    expect(rows[0].currentBalance).toBe(94025n);
  });

  it('keeps a credit balance positive, as the institution reports it', async () => {
    fake.accounts = [
      {
        account_id: 'acc_card',
        name: 'Plaid Credit Card',
        type: 'credit',
        subtype: 'credit card',
        mask: '3333',
        balances: { current: 1284.31, available: 3715.69, iso_currency_code: 'USD' },
      },
    ];
    await link();
    await syncAllItems();

    const [row] = await db.select().from(accounts);
    expect(row.currentBalance).toBe(128431n);
    expect(row.type).toBe('credit');
  });
});

describe('holdings', () => {
  it('stores securities and positions', async () => {
    fake.accounts = [brokerage];
    fake.securities = [vti, bnd];
    fake.holdings = [holdingOf('sec_vti', 40, 11657.2), holdingOf('sec_bnd', 11, 793.21)];
    await link();
    const [result] = await syncAllItems();

    expect(result.holdingsSynced).toBe(2);
    const rows = await db.select().from(investmentHoldings);
    expect(rows).toHaveLength(2);
    expect(await db.select().from(securities)).toHaveLength(2);

    const total = rows.reduce((acc, r) => acc + (r.institutionValue ?? 0n), 0n);
    expect(total).toBe(1245041n); // $11,657.20 + $793.21
  });

  it('is idempotent across syncs', async () => {
    fake.accounts = [brokerage];
    fake.securities = [vti];
    fake.holdings = [holdingOf('sec_vti', 40, 11657.2)];
    await link();
    await syncAllItems();
    await syncAllItems();

    expect(await db.select().from(investmentHoldings)).toHaveLength(1);
    expect(await db.select().from(securities)).toHaveLength(1);
  });

  it('updates a position rather than adding a second one', async () => {
    fake.accounts = [brokerage];
    fake.securities = [vti];
    fake.holdings = [holdingOf('sec_vti', 40, 11657.2)];
    await link();
    await syncAllItems();

    fake.holdings = [holdingOf('sec_vti', 45, 13114.35)];
    await syncAllItems();

    const rows = await db.select().from(investmentHoldings);
    expect(rows).toHaveLength(1);
    expect(rows[0].quantity).toBe('45.0000000000');
    expect(rows[0].institutionValue).toBe(1311435n);
  });

  it('removes a position that was sold', async () => {
    fake.accounts = [brokerage];
    fake.securities = [vti, bnd];
    fake.holdings = [holdingOf('sec_vti', 40, 11657.2), holdingOf('sec_bnd', 11, 793.21)];
    await link();
    await syncAllItems();
    expect(await db.select().from(investmentHoldings)).toHaveLength(2);

    fake.holdings = [holdingOf('sec_vti', 40, 11657.2)];
    await syncAllItems();

    const rows = await db.select().from(investmentHoldings);
    expect(rows).toHaveLength(1);
    // The security itself stays — it is reference data, not a position.
    expect(await db.select().from(securities)).toHaveLength(2);
  });
});

describe('errors', () => {
  it('treats a missing product as absence, not failure', async () => {
    fake.holdingsError = new PlaidError(
      'NO_INVESTMENT_ACCOUNTS',
      'INVALID_REQUEST',
      null,
      'no investment accounts',
    );
    fake.pages = [page({ added: [txn({ transaction_id: 't1' })] })];
    await link();
    const [result] = await syncAllItems();

    expect(result.skipped).toContain('investments');
    expect(result.transactionsAdded).toBe(1);

    const [item] = await db.select().from(plaidItems);
    expect(item.status).toBe('active');
    expect(item.lastSuccessfulSync).not.toBeNull();
  });

  it('reports a not-yet-ready product as a warning and keeps the item healthy', async () => {
    fake.transactionsError = new PlaidError(
      'PRODUCT_NOT_READY',
      'ITEM_ERROR',
      null,
      'not ready',
    );
    await link();
    const [result] = await syncAllItems();

    expect(result.warnings.join(' ')).toMatch(/still preparing/i);
    const [item] = await db.select().from(plaidItems);
    expect(item.status).toBe('active');
  });

  it('marks the item for reconnection when the login expires', async () => {
    await link();
    fake.balancesError = new PlaidError(
      'ITEM_LOGIN_REQUIRED',
      'ITEM_ERROR',
      'Please reconnect your account.',
      'login required',
    );

    // The failure is reported on the result rather than thrown, so one broken
    // institution cannot stop the others from syncing.
    const [result] = await syncAllItems();
    expect(result.failed).toBe('Please reconnect your account.');

    const [item] = await db.select().from(plaidItems);
    expect(item.status).toBe('reconnect_required');
    expect(item.errorCode).toBe('ITEM_LOGIN_REQUIRED');
    expect(item.lastSuccessfulSync).toBeNull();
  });

  it('keeps syncing other institutions when one fails', async () => {
    // The bug this guards: an error in one Item aborted the whole loop, so a
    // single bad holding at one brokerage left every other account stale.
    await link();
    fake.balancesError = new PlaidError('ITEM_LOGIN_REQUIRED', 'ITEM_ERROR', null, 'login required');

    fake.itemId = 'item_second';
    fake.institutionId = 'ins_second';
    fake.institutionName = 'Second Bank';
    await link();
    fake.balancesError = null;

    const results = await syncAllItems();
    expect(results).toHaveLength(2);
    expect(results.filter((r) => r.failed)).toHaveLength(0);
  });

  it('reports a data problem as a warning without losing the rest of the sync', async () => {
    // A holding Slope cannot parse must not cost the owner their balances and
    // transactions — but it must still be visible, never swallowed.
    fake.accounts = [checking, brokerage];
    fake.pages = [page({ added: [txn({ transaction_id: 't1' })] })];
    fake.securities = [vti];
    fake.holdings = [{ ...holdingOf('sec_vti', 40, 11657.2), iso_currency_code: null, unofficial_currency_code: null }];

    await link();
    const [result] = await syncAllItems();

    expect(result.failed).toBeUndefined();
    expect(result.accountsSynced).toBe(2);
    expect(result.transactionsAdded).toBe(1);
    expect(result.warnings.join(' ')).toMatch(/Holdings failed/i);

    const [item] = await db.select().from(plaidItems);
    expect(item.status).toBe('active');
  });

  it('marks the item revoked when the connection is gone', async () => {
    await link();
    fake.balancesError = new PlaidError('ITEM_NOT_FOUND', 'ITEM_ERROR', null, 'gone');

    const [result] = await syncAllItems();
    expect(result.failed).toBeDefined();

    const [item] = await db.select().from(plaidItems);
    expect(item.status).toBe('revoked');
  });

  it('clears the error once reconnected', async () => {
    await link();
    fake.balancesError = new PlaidError('ITEM_LOGIN_REQUIRED', 'ITEM_ERROR', null, 'login required');
    expect((await syncAllItems())[0].failed).toBeDefined();

    fake.balancesError = null;
    await link(); // Link update mode re-issues the token.
    await syncAllItems();

    const [item] = await db.select().from(plaidItems);
    expect(item.status).toBe('active');
    expect(item.errorCode).toBeNull();
  });
});

describe('deleting a connection', () => {
  it('takes its accounts and transactions with it', async () => {
    fake.pages = [page({ added: [txn({ transaction_id: 't1' })] })];
    await link();
    await syncAllItems();

    const [item] = await db.select().from(plaidItems);
    await db.delete(plaidItems).where(eq(plaidItems.id, item.id));

    expect(await db.select().from(accounts)).toHaveLength(0);
    expect(await countTransactions()).toBe(0);
  });
});
