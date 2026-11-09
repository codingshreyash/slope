import { sql } from '@/db';

let guarded = false;

/**
 * Refuse to truncate anything that is not obviously a test database.
 *
 * This is the last line of defence for real financial history. If the test
 * setup ever fails to redirect DATABASE_URL, this turns silent data loss into
 * a loud failure on the first test.
 */
async function assertTestDatabase(): Promise<void> {
  if (guarded) return;
  const [row] = await sql`select current_database() as name`;
  const name = String(row.name);
  if (!name.endsWith('_test')) {
    throw new Error(
      `Refusing to truncate "${name}": tests only run against a database whose name ` +
        `ends in _test. Run \`pnpm test\` (which sets this up) rather than vitest directly.`,
    );
  }
  guarded = true;
}

/**
 * Truncates every application table. Cheaper and more honest than mocking the
 * database: these tests run against real Postgres, so a constraint or default
 * that would break in production breaks here first.
 */
export async function resetDatabase(): Promise<void> {
  await assertTestDatabase();
  /*
   * Every application table, deliberately. Adding a table to the schema and
   * forgetting it here leaks rows between tests, and the resulting failures
   * look like bugs in the code under test rather than in the harness — which
   * is exactly what happened when the financial tables were first added.
   */
  await sql`TRUNCATE TABLE
    sessions, webauthn_challenges, webauthn_credentials, users,
    transaction_splits, account_snapshots, categorization_rules, categories,
    investment_cash_flows, benchmark_prices, subscription_charges, subscriptions, imports,
    notifications, notification_preferences, push_subscriptions,
    transactions, investment_holdings, securities, accounts, plaid_items, institutions
  RESTART IDENTITY CASCADE`;
}

export async function closeDatabase(): Promise<void> {
  await sql.end({ timeout: 5 });
}
