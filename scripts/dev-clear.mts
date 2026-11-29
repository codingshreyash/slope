/** Removes all financial data. Leaves users and passkeys alone. */
import { config } from 'dotenv';
config({ path: '.env.local', quiet: true });

if (process.env.NODE_ENV === 'production') {
  console.error('dev-clear is not available in production.');
  process.exit(1);
}

const { sql } = await import('../src/db/index.js');
/*
 * Derived tables too. account_snapshots has no foreign key to accounts, so
 * leaving it behind orphans a chart's worth of balances that the next seed
 * would silently merge with.
 */
await sql`TRUNCATE TABLE
  transactions, transaction_splits, investment_holdings, investment_cash_flows,
  securities, account_snapshots, subscriptions, subscription_charges, imports,
  notifications, benchmark_prices, accounts, plaid_items, institutions CASCADE`;
console.log('cleared all financial data');
await sql.end();
