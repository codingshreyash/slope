import { sql } from '@/db';

/**
 * Truncates every application table. Cheaper and more honest than mocking the
 * database: these tests run against real Postgres, so a constraint or default
 * that would break in production breaks here first.
 */
export async function resetDatabase(): Promise<void> {
  await sql`TRUNCATE TABLE
    sessions, webauthn_challenges, webauthn_credentials, users,
    transactions, investment_holdings, securities, accounts, plaid_items, institutions
  RESTART IDENTITY CASCADE`;
}

export async function closeDatabase(): Promise<void> {
  await sql.end({ timeout: 5 });
}
