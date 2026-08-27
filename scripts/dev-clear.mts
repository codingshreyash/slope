/** Removes all financial data. Leaves users and passkeys alone. */
import { config } from 'dotenv';
config({ path: '.env.local', quiet: true });

if (process.env.NODE_ENV === 'production') {
  console.error('dev-clear is not available in production.');
  process.exit(1);
}

const { sql } = await import('../src/db/index.js');
await sql`TRUNCATE TABLE transactions, investment_holdings, securities, accounts, plaid_items, institutions CASCADE`;
console.log('cleared all financial data');
await sql.end();
