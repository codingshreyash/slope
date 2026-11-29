import { config } from 'dotenv';
import { testDatabaseUrl } from '../scripts/test-db.mjs';

// Tests read .env.local so the DB harness points at the local container.
// Anything missing is filled with a deterministic test value below.
config({ path: '.env.local', quiet: true });

/*
 * Point every test at a SEPARATE database.
 *
 * The suite truncates between tests. Sharing the development database means
 * the first `pnpm test` after connecting a real institution silently deletes
 * real financial history — which is exactly the class of quiet destruction
 * this project exists to avoid. `pretest` creates and migrates it; a guard in
 * tests/helpers/db.ts refuses to truncate any database not named `*_test`.
 */
if (process.env.DATABASE_URL) {
  process.env.DATABASE_URL = testDatabaseUrl(
    process.env.DATABASE_URL,
    process.env.TEST_DATABASE_URL,
  );
}

Object.defineProperty(process.env, 'NODE_ENV', {
  value: 'test',
  writable: true,
  enumerable: true,
  configurable: true,
});
process.env.SLOPE_TZ ??= 'America/New_York';
process.env.SLOPE_ORIGIN ??= 'http://localhost:3000';
process.env.SLOPE_RP_ID ??= 'localhost';
process.env.SLOPE_RP_NAME ??= 'Slope';
// Fixed 32-byte key. Test-only; never used outside vitest.
process.env.SLOPE_ENCRYPTION_KEY ??= Buffer.alloc(32, 7).toString('base64');

/*
 * Strip Plaid credentials.
 *
 * .env.local holds PRODUCTION keys. A test that forgets to mock one Plaid
 * function would otherwise make a real, billable call against the owner's real
 * institutions — which is exactly what happened when
 * `getInvestmentTransactions` was added and the mock was not updated. Without
 * credentials the client throws PlaidNotConfiguredError immediately, so the
 * gap surfaces as a loud failure instead of silent network traffic.
 */
delete process.env.PLAID_CLIENT_ID;
delete process.env.PLAID_SECRET;
