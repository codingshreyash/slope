/**
 * Development helper: inserts a plausible connected institution so the
 * Accounts, Transactions and Portfolio surfaces can be checked without Plaid
 * credentials. Refuses to run in production.
 *
 * This is scaffolding for looking at the UI, not a fixture the app depends on.
 * `pnpm dev:clear` removes everything it created.
 */
import { config } from 'dotenv';
config({ path: '.env.local', quiet: true });

if (process.env.NODE_ENV === 'production') {
  console.error('dev-seed is not available in production.');
  process.exit(1);
}

const { db, sql } = await import('../src/db/index.js');
const schema = await import('../src/db/schema.js');
const { sealAccessToken } = await import('../src/lib/plaid/token.js');

const [institution] = await db
  .insert(schema.institutions)
  .values({ plaidInstitutionId: 'ins_dev_demo', name: 'Demo Federal Credit Union' })
  .onConflictDoUpdate({
    target: schema.institutions.plaidInstitutionId,
    set: { name: 'Demo Federal Credit Union' },
  })
  .returning();

const [item] = await db
  .insert(schema.plaidItems)
  .values({
    institutionId: institution.id,
    providerItemId: 'item_dev_demo',
    accessToken: sealAccessToken('access-development-not-a-real-token'),
    status: 'active',
    lastSuccessfulSync: new Date(),
  })
  .onConflictDoUpdate({
    target: schema.plaidItems.providerItemId,
    set: { status: 'active', lastSuccessfulSync: new Date() },
  })
  .returning();

const accountRows = [
  {
    providerAccountId: 'dev_checking',
    name: 'Everyday Checking',
    officialName: 'Demo Everyday Checking',
    type: 'depository',
    subtype: 'checking',
    mask: '4412',
    currentBalance: 481932n,
    availableBalance: 461932n,
  },
  {
    providerAccountId: 'dev_card',
    name: 'Rewards Card',
    officialName: null,
    type: 'credit',
    subtype: 'credit card',
    mask: '9931',
    currentBalance: 128431n,
    availableBalance: 371569n,
  },
  {
    providerAccountId: 'dev_brokerage',
    name: 'Brokerage',
    officialName: 'Demo Individual Brokerage',
    type: 'investment',
    subtype: 'brokerage',
    mask: '2210',
    currentBalance: 1245041n,
    availableBalance: null,
  },
];

const accountIds = new Map<string, string>();
for (const row of accountRows) {
  const [account] = await db
    .insert(schema.accounts)
    .values({ plaidItemId: item.id, currency: 'USD', balanceAsOf: new Date(), ...row })
    .onConflictDoUpdate({
      target: schema.accounts.providerAccountId,
      set: { ...row, balanceAsOf: new Date() },
    })
    .returning();
  accountIds.set(row.providerAccountId, account.id);
}

const txns = [
  ['dev_txn_1', 'dev_card', "Antoon's Pizza", 'ANTOONS PIZZA 4412', -2450n, '2026-08-26', false, 'FOOD_AND_DRINK'],
  ['dev_txn_2', 'dev_checking', 'Employer Payroll', 'DIRECT DEP PAYROLL', 541000n, '2026-08-25', false, 'INCOME'],
  ['dev_txn_3', 'dev_card', 'Apple', 'APPLE.COM/BILL', -84217n, '2026-08-24', true, 'GENERAL_MERCHANDISE'],
  ['dev_txn_4', 'dev_card', 'Spotify', 'SPOTIFY USA', -1199n, '2026-08-22', false, 'ENTERTAINMENT'],
  ['dev_txn_5', 'dev_checking', 'City Utilities', 'CITY UTIL AUTOPAY', -14286n, '2026-08-20', false, 'RENT_AND_UTILITIES'],
  ['dev_txn_6', 'dev_card', 'Whole Foods', 'WHOLEFDS MKT 10231', -11742n, '2026-08-19', false, 'FOOD_AND_DRINK'],
] as const;

for (const [id, account, merchant, description, amount, date, pending, category] of txns) {
  const accountId = accountIds.get(account)!;
  const values = {
    accountId,
    providerTransactionId: id,
    merchantName: merchant,
    originalDescription: description,
    amount,
    currency: 'USD',
    date,
    pending,
    providerCategoryPrimary: category,
    providerCategoryDetailed: null,
  };
  await db
    .insert(schema.transactions)
    .values(values)
    .onConflictDoUpdate({ target: schema.transactions.providerTransactionId, set: values });
}

const securityRows = [
  { providerSecurityId: 'dev_vti', ticker: 'VTI', name: 'Vanguard Total Stock Market ETF', type: 'etf', closePrice: 29143n, quantity: '31.2400000000', value: 910427n },
  { providerSecurityId: 'dev_vxus', ticker: 'VXUS', name: 'Vanguard Total International Stock ETF', type: 'etf', closePrice: 6812n, quantity: '34.0000000000', value: 231608n },
  { providerSecurityId: 'dev_bnd', ticker: 'BND', name: 'Vanguard Total Bond Market ETF', type: 'etf', closePrice: 7211n, quantity: '14.2000000000', value: 102396n },
];

for (const row of securityRows) {
  const [security] = await db
    .insert(schema.securities)
    .values({
      providerSecurityId: row.providerSecurityId,
      ticker: row.ticker,
      name: row.name,
      type: row.type,
      closePrice: row.closePrice,
      closePriceAsOf: '2026-08-26',
      currency: 'USD',
    })
    .onConflictDoUpdate({
      target: schema.securities.providerSecurityId,
      set: { closePrice: row.closePrice, closePriceAsOf: '2026-08-26' },
    })
    .returning();

  const holding = {
    accountId: accountIds.get('dev_brokerage')!,
    securityId: security.id,
    quantity: row.quantity,
    institutionPrice: row.closePrice,
    institutionValue: row.value,
    costBasis: null,
    currency: 'USD',
    asOf: new Date(),
  };
  await db
    .insert(schema.investmentHoldings)
    .values(holding)
    .onConflictDoUpdate({
      target: [schema.investmentHoldings.accountId, schema.investmentHoldings.securityId],
      set: holding,
    });
}

console.log('seeded: 1 institution, 3 accounts, 6 transactions, 3 holdings');
await sql.end();
