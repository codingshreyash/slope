/**
 * Development helper: a realistic, deterministic household so every screen can
 * be looked at in a populated state without Plaid credentials. Refuses to run
 * in production.
 *
 * The data is provider-shaped — Plaid categories, Plaid-style ids, balances as
 * institutions report them — and is then run through the same classification,
 * transfer-matching and subscription-detection pass a real sync ends with. The
 * UI therefore shows what the real pipeline makes of it, not what this script
 * hoped it would.
 *
 * Shape of the story (dates are relative to today, so it never goes stale):
 *   - Cash accounts have ~11 months of transactions, so cash-flow history and
 *     derived balances go back that far.
 *   - Investment accounts were connected ~6.5 months ago. Their history is the
 *     daily snapshots recorded since, with a three-day gap where the job did
 *     not run — so the net-worth chart honestly starts at the connection date.
 *   - The S&P 500 series is SYNTHETIC, generated from the same market factor as
 *     the demo portfolio. Production fetches the real index; this environment
 *     may not reach it.
 *
 *   pnpm dev:seed                  healthy connections
 *   pnpm dev:seed --needs-attention  one institution needs to be reconnected
 *
 * `pnpm dev:clear` removes everything it created.
 */
import { config } from 'dotenv';
config({ path: '.env.local', quiet: true });

if (process.env.NODE_ENV === 'production') {
  console.error('dev-seed is not available in production.');
  process.exit(1);
}

const needsAttention = process.argv.includes('--needs-attention');

const { db, sql } = await import('../src/db/index.js');
const schema = await import('../src/db/schema.js');
const { sealAccessToken } = await import('../src/lib/plaid/token.js');
const { env } = await import('../src/lib/env.js');
const { todayInTimeZone, addDays } = await import('../src/lib/dates.js');
const { applyClassification } = await import('../src/lib/categories/apply.js');
const { detectSubscriptions } = await import('../src/lib/subscriptions/service.js');
const { recordObservedSnapshots } = await import('../src/lib/networth/service.js');
const { storeBenchmarkPrices, SP500 } = await import('../src/lib/portfolio/benchmark.js');

// ---------------------------------------------------------------------------
// Deterministic randomness, so two runs produce the same household.
// ---------------------------------------------------------------------------
let seed = 0x5107e;
function rand(): number {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = seed;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
const between = (lo: number, hi: number) => lo + rand() * (hi - lo);
/** Whole cents between two dollar figures. Integer from here on. */
const cents = (lo: number, hi: number) => BigInt(Math.round(between(lo, hi) * 100));
const pick = <T,>(items: readonly T[]): T => items[Math.floor(rand() * items.length)];
function gauss(): number {
  const u = Math.max(rand(), 1e-9);
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * rand());
}

const today = todayInTimeZone(env().SLOPE_TZ);
const cashStart = addDays(today, -330);
const connectedOn = addDays(today, -198);
const gapDays = new Set([addDays(today, -88), addDays(today, -87), addDays(today, -86)]);
const dow = (d: string) => new Date(`${d}T12:00:00Z`).getUTCDay();
const dom = (d: string) => Number(d.slice(8, 10));
const monthOf = (d: string) => d.slice(0, 7);

function* days(from: string, to: string) {
  for (let d = from; d <= to; d = addDays(d, 1)) yield d;
}

// ---------------------------------------------------------------------------
// Institutions and accounts.
// ---------------------------------------------------------------------------
async function institution(plaidId: string, name: string, itemId: string, status = 'active') {
  const [inst] = await db
    .insert(schema.institutions)
    .values({ plaidInstitutionId: plaidId, name })
    .onConflictDoUpdate({ target: schema.institutions.plaidInstitutionId, set: { name } })
    .returning();
  const values = {
    institutionId: inst.id,
    providerItemId: itemId,
    accessToken: sealAccessToken(`access-development-${itemId}`),
    status,
    errorCode: status === 'active' ? null : 'ITEM_LOGIN_REQUIRED',
    lastSuccessfulSync: status === 'active' ? new Date() : new Date(Date.now() - 3 * 86_400_000),
  };
  const [item] = await db
    .insert(schema.plaidItems)
    .values(values)
    .onConflictDoUpdate({ target: schema.plaidItems.providerItemId, set: values })
    .returning();
  return item;
}

const chase = await institution('ins_dev_chase', 'Chase', 'item_dev_chase');
const fidelity = await institution(
  'ins_dev_fidelity',
  'Fidelity',
  'item_dev_fidelity',
  needsAttention ? 'reconnect_required' : 'active',
);

interface AccountDef {
  key: string;
  itemId: string;
  name: string;
  officialName: string | null;
  type: string;
  subtype: string;
  mask: string;
}
const ACCOUNTS: AccountDef[] = [
  { key: 'checking', itemId: chase.id, name: 'Total Checking', officialName: 'Chase Total Checking', type: 'depository', subtype: 'checking', mask: '4412' },
  { key: 'savings', itemId: chase.id, name: 'Savings', officialName: 'Chase Savings', type: 'depository', subtype: 'savings', mask: '8820' },
  { key: 'card', itemId: chase.id, name: 'Sapphire Preferred', officialName: 'Chase Sapphire Preferred', type: 'credit', subtype: 'credit card', mask: '9931' },
  { key: 'brokerage', itemId: fidelity.id, name: 'Individual', officialName: 'Fidelity Individual Brokerage', type: 'investment', subtype: 'brokerage', mask: '2210' },
  { key: 'retirement', itemId: fidelity.id, name: '401(k)', officialName: 'Acme Corp 401(k) Plan', type: 'investment', subtype: '401k', mask: '7781' },
];

// ---------------------------------------------------------------------------
// Cash transactions, in Slope's sign: positive into the account.
// ---------------------------------------------------------------------------
interface Txn {
  id: string;
  account: 'checking' | 'savings' | 'card';
  merchant: string | null;
  description: string;
  amount: bigint;
  date: string;
  pending: boolean;
  primary: string | null;
  detailed: string | null;
}
const txns: Txn[] = [];
let n = 0;
function txn(account: Txn['account'], date: string, amount: bigint, merchant: string | null, description: string, primary: string | null, detailed: string | null = null) {
  const pending = date > addDays(today, -2) && account === 'card';
  txns.push({ id: `dev_txn_${++n}`, account, merchant, description, amount, date, pending, primary, detailed });
}

const DINING = ['Sweetgreen', 'Joe’s Pizza', 'Cafe Mogador', 'Shake Shack', 'Los Tacos No. 1', 'Blue Bottle Coffee', 'Via Carota'];
const GROCERY = ['Whole Foods Market', 'Trader Joe’s', 'Wegmans'];
const SHOP = ['Amazon', 'Uniqlo', 'Target', 'Apple', 'Muji'];

let payday = cashStart;
while (dow(payday) !== 5) payday = addDays(payday, 1);
const paydays = new Set<string>();
for (let d = payday; d <= today; d = addDays(d, 14)) paydays.add(d);

// Card purchases by calendar month, so the autopay can settle each statement.
const cardByMonth = new Map<string, bigint>();
/** A statement line the way a card network prints it: the name, then a store number. */
const line = (merchant: string) => `${merchant.toUpperCase().replace(/[’']/g, ' ')} #${1000 + Math.floor(rand() * 8999)}`;

function card(date: string, amount: bigint, merchant: string, description: string, primary: string, detailed: string | null = null, mayBeUnknown = true) {
  // Plaid files a share of real card transactions as OTHER: "we don't know".
  const unknown = mayBeUnknown && ['FOOD_AND_DRINK', 'GENERAL_MERCHANDISE'].includes(primary) && rand() < 0.12;
  txn('card', date, amount, merchant, description, unknown ? 'OTHER' : primary, unknown ? 'OTHER_OTHER' : detailed);
  cardByMonth.set(monthOf(date), (cardByMonth.get(monthOf(date)) ?? 0n) + amount);
}

const netflixRaise = addDays(today, -70);

for (const d of days(cashStart, today)) {
  if (paydays.has(d)) {
    txn('checking', d, 341218n, 'Acme Corp', 'ACME CORP PAYROLL PPD', 'INCOME', 'INCOME_WAGES');
  }
  if (dom(d) === 1) {
    txn('checking', d, -215000n, null, 'ZELLE RENT 11 BEDFORD ST MGMT', 'RENT_AND_UTILITIES', 'RENT_AND_UTILITIES_RENT');
    txn('savings', d, cents(4, 9), null, 'INTEREST PAYMENT', 'INCOME', 'INCOME_INTEREST_EARNED');
  }
  if (dom(d) === 12) {
    txn('checking', d, -cents(62, 148), 'Con Edison', 'CON ED OF NY INTELL CK', 'RENT_AND_UTILITIES', 'RENT_AND_UTILITIES_GAS_AND_ELECTRICITY');
  }
  if (dom(d) === 16) {
    txn('checking', d, -50000n, null, 'ONLINE TRANSFER TO SAV ...8820', 'TRANSFER_OUT', 'TRANSFER_OUT_SAVINGS');
    txn('savings', d, 50000n, null, 'ONLINE TRANSFER FROM CHK ...4412', 'TRANSFER_IN', 'TRANSFER_IN_SAVINGS');
  }
  if (dom(d) === 20) {
    txn('checking', d, -100000n, 'Fidelity', 'FID BKG SVC LLC MONEYLINE', 'TRANSFER_OUT', 'TRANSFER_OUT_INVESTMENT_AND_RETIREMENT_FUNDS');
  }
  if (dom(d) === 3) txn('checking', d, -4500n, 'Equinox', 'EQUINOX MEMBERSHIP', 'PERSONAL_CARE', 'PERSONAL_CARE_GYMS_AND_FITNESS_CENTERS');

  // Card: the statement for last month is paid on the 5th.
  if (dom(d) === 5) {
    const prevMonth = monthOf(addDays(d, -10));
    const owed = -(cardByMonth.get(prevMonth) ?? 0n);
    if (owed > 0n) {
      txn('checking', d, -owed, 'Chase', 'CHASE CREDIT CRD AUTOPAY', 'LOAN_PAYMENTS', 'LOAN_PAYMENTS_CREDIT_CARD_PAYMENT');
      txn('card', d, owed, null, 'AUTOMATIC PAYMENT - THANK YOU', 'LOAN_PAYMENTS', 'LOAN_PAYMENTS_CREDIT_CARD_PAYMENT');
    }
  }

  // Subscriptions on the card.
  if (dom(d) === 7) card(d, d >= netflixRaise ? -1799n : -1549n, 'Netflix', 'NETFLIX.COM', 'ENTERTAINMENT', 'ENTERTAINMENT_TV_AND_MOVIES');
  if (dom(d) === 14) card(d, -1199n, 'Spotify', 'SPOTIFY USA', 'ENTERTAINMENT', 'ENTERTAINMENT_MUSIC_AND_AUDIO');
  if (dom(d) === 22) card(d, -299n, 'Apple', 'APPLE.COM/BILL', 'GENERAL_MERCHANDISE', 'GENERAL_MERCHANDISE_ELECTRONICS');
  if (dom(d) === 9) card(d, -2000n, 'OpenAI', 'OPENAI *CHATGPT SUBSCR', 'GENERAL_SERVICES', 'GENERAL_SERVICES_OTHER_GENERAL_SERVICES');
  if (dom(d) === 18) card(d, -6500n, 'Verizon', 'VERIZON WIRELESS PAYMENTS', 'RENT_AND_UTILITIES', 'RENT_AND_UTILITIES_TELEPHONE');

  // Everyday spending.
  if (dow(d) === 0 || (dow(d) === 3 && rand() < 0.5)) {
    { const m = pick(GROCERY); card(d, -cents(38, 142), m, line(m), 'FOOD_AND_DRINK', 'FOOD_AND_DRINK_GROCERIES'); }
  }
  if (rand() < 0.32) { const m = pick(DINING); card(d, -cents(9, 68), m, line(m), 'FOOD_AND_DRINK', 'FOOD_AND_DRINK_RESTAURANT'); }
  if (rand() < 0.12) card(d, -cents(11, 34), 'Uber', 'UBER *TRIP', 'TRANSPORTATION', 'TRANSPORTATION_TAXIS_AND_RIDE_SHARES');
  if (rand() < 0.08) { const m = pick(SHOP); card(d, -cents(14, 160), m, line(m), 'GENERAL_MERCHANDISE'); }
  if (dow(d) === 1 && rand() < 0.5) card(d, -290n, 'MTA', 'MTA*NYCT PAYGO', 'TRANSPORTATION', 'TRANSPORTATION_PUBLIC_TRANSIT');
}

// A trip, a refund, and the ambiguous movement a real ledger always has.
const trip = addDays(today, -104);
card(trip, -41260n, 'Delta', 'DELTA AIR LINES', 'TRAVEL', 'TRAVEL_FLIGHTS');
card(addDays(trip, 12), -68420n, 'Hotel Esencia', 'HOTEL ESENCIA TULUM', 'TRAVEL', 'TRAVEL_LODGING');
card(addDays(today, -19), 3499n, 'Amazon', 'AMAZON.COM REFUND', 'GENERAL_MERCHANDISE');
txn('checking', addDays(today, -11), -8400n, 'Venmo', 'VENMO PAYMENT 1043227', 'TRANSFER_OUT', 'TRANSFER_OUT_TRANSFER_OUT_TO_APPS');
txn('checking', addDays(today, -6), 4250n, 'Venmo', 'VENMO CASHOUT', 'TRANSFER_IN', 'TRANSFER_IN_TRANSFER_IN_FROM_APPS');
txn('checking', addDays(today, -3), -12000n, null, 'ATM WITHDRAWAL 0921 BLEECKER ST', 'TRANSFER_OUT', 'TRANSFER_OUT_WITHDRAWAL');

// Zelle both ways: to the owner's own account at a bank Slope does not see
// (a transfer, recognised by name), and to and from a friend (not one).
txn('checking', addDays(today, -40), -150000n, 'Zelle', 'Zelle payment to Alex Morgan JPM99b3kx2', 'TRANSFER_OUT', 'TRANSFER_OUT_ACCOUNT_TRANSFER');
txn('checking', addDays(today, -9), -6000n, 'Zelle', 'Zelle payment to Jamie Chen JPM99c4r1', 'TRANSFER_OUT', 'TRANSFER_OUT_ACCOUNT_TRANSFER');
txn('checking', addDays(today, -8), 4500n, 'Zelle', 'Zelle payment from Jamie Chen WFCT0Q9', 'TRANSFER_IN', 'TRANSFER_IN_ACCOUNT_TRANSFER');

// Dinners big enough that someone else probably ate too.
// Never OTHER: these exist to show the split prompt, which needs Dining.
card(addDays(today, -4), -18640n, 'Carbone', 'CARBONE NEW YORK', 'FOOD_AND_DRINK', 'FOOD_AND_DRINK_RESTAURANT', false);
card(addDays(today, -16), -14275n, 'Lilia', 'LILIA BROOKLYN', 'FOOD_AND_DRINK', 'FOOD_AND_DRINK_RESTAURANT', false);

/*
 * Two older months imported from a debit-card statement on checking: no merchant enrichment and
 * no bank category, only the raw line — what a CSV import really provides.
 * History-based categorization is what files these.
 */
const imported: Txn[] = [];
for (const d of days(addDays(cashStart, -60), addDays(cashStart, -1))) {
  const push = (merchant: string, amount: bigint) =>
    imported.push({ id: `dev_csv_${++n}`, account: 'checking', merchant: null, description: `${line(merchant)} NEW YORK NY`, amount, date: d, pending: false, primary: null, detailed: null });
  if (dow(d) === 0) push(pick(GROCERY), -cents(40, 130));
  if (rand() < 0.3) push(pick(DINING), -cents(10, 60));
  if (rand() < 0.06) push(pick(SHOP), -cents(15, 120));
}

const OPENING: Record<Txn['account'], bigint> = {
  checking: 684210n,
  savings: 1850000n,
  // Owed, as the institution reports it. Paid down by the first autopay.
  card: 0n,
};

function currentBalance(key: Txn['account']): bigint {
  const flow = txns.filter((t) => t.account === key).reduce((acc, t) => acc + t.amount, 0n);
  // A card balance is an amount owed: money out of the card raises it.
  return key === 'card' ? OPENING.card - flow : OPENING[key] + flow;
}

// ---------------------------------------------------------------------------
// Investments: one market factor drives both the portfolio and the benchmark.
// ---------------------------------------------------------------------------
const market = new Map<string, number>();
let level = 5210.4;
const spx: { date: string; close: bigint }[] = [];
for (const d of days(addDays(cashStart, -30), today)) {
  if (dow(d) === 0 || dow(d) === 6) continue;
  const r = 0.00045 + 0.0085 * gauss();
  market.set(d, r);
  level *= 1 + r;
  spx.push({ date: d, close: BigInt(Math.round(level * 100)) });
}

interface Flow { key: string; date: string; amount: bigint; type: string; subtype: string; flowType: string; description: string }
const flows: Flow[] = [];
const snapshots: { key: string; date: string; balance: bigint }[] = [];
const value = { brokerage: 8412000, retirement: 6190000 }; // cents, as numbers only for the random walk

for (const d of days(connectedOn, today)) {
  const r = market.get(d);
  if (r !== undefined) {
    value.brokerage *= 1 + r * 1.05 + 0.0004 * gauss();
    value.retirement *= 1 + r * 0.8 + 0.0003 * gauss();
  }
  if (dom(d) === 20 && d > connectedOn) {
    value.brokerage += 100000;
    flows.push({ key: 'brokerage', date: d, amount: 100000n, type: 'transfer', subtype: 'deposit', flowType: 'contribution', description: 'Electronic Funds Transfer Received' });
  }
  if (paydays.has(d) && d > connectedOn) {
    value.retirement += 45000 + 22500;
    flows.push({ key: 'retirement', date: d, amount: 45000n, type: 'cash', subtype: 'contribution', flowType: 'contribution', description: 'Employee Contribution' });
    flows.push({ key: 'retirement', date: d, amount: 22500n, type: 'cash', subtype: 'contribution', flowType: 'contribution', description: 'Employer Match' });
  }
  if (dom(d) === 28 && [3, 6, 9, 12].includes(Number(d.slice(5, 7)))) {
    const dividend = BigInt(Math.round(value.brokerage * 0.0038));
    flows.push({ key: 'brokerage', date: d, amount: dividend, type: 'cash', subtype: 'dividend', flowType: 'internal', description: 'Dividend Received VTI' });
  }
  if (!gapDays.has(d)) {
    snapshots.push({ key: 'brokerage', date: d, balance: BigInt(Math.round(value.brokerage)) });
    snapshots.push({ key: 'retirement', date: d, balance: BigInt(Math.round(value.retirement)) });
  }
}

const investmentBalance = {
  brokerage: BigInt(Math.round(value.brokerage)),
  retirement: BigInt(Math.round(value.retirement)),
};

// ---------------------------------------------------------------------------
// Write it.
// ---------------------------------------------------------------------------
const accountIds = new Map<string, string>();
for (const def of ACCOUNTS) {
  const balance =
    def.key === 'brokerage' || def.key === 'retirement'
      ? investmentBalance[def.key]
      : currentBalance(def.key as Txn['account']);
  const values = {
    plaidItemId: def.itemId,
    providerAccountId: `dev_${def.key}`,
    name: def.name,
    officialName: def.officialName,
    type: def.type,
    subtype: def.subtype,
    mask: def.mask,
    currentBalance: balance,
    availableBalance: def.key === 'card' ? 1500000n - balance : def.type === 'depository' ? balance : null,
    currency: 'USD',
    balanceAsOf: new Date(),
  };
  const [row] = await db
    .insert(schema.accounts)
    .values(values)
    .onConflictDoUpdate({ target: schema.accounts.providerAccountId, set: values })
    .returning();
  accountIds.set(def.key, row.id);
}

const txnRows = [...txns, ...imported].map((t) => ({
  accountId: accountIds.get(t.account)!,
  providerTransactionId: t.id,
  merchantName: t.merchant,
  originalDescription: t.description,
  amount: t.amount,
  currency: 'USD',
  date: t.date,
  pending: t.pending,
  providerCategoryPrimary: t.primary,
  providerCategoryDetailed: t.detailed,
  source: t.id.startsWith('dev_csv_') ? 'csv' : 'plaid',
}));
for (let i = 0; i < txnRows.length; i += 500) {
  await db
    .insert(schema.transactions)
    .values(txnRows.slice(i, i + 500))
    .onConflictDoNothing({ target: schema.transactions.providerTransactionId });
}

for (let i = 0; i < snapshots.length; i += 500) {
  await db
    .insert(schema.accountSnapshots)
    .values(
      snapshots.slice(i, i + 500).map((s) => ({
        accountId: accountIds.get(s.key)!,
        date: s.date,
        balance: s.balance,
        currency: 'USD',
        source: 'observed',
      })),
    )
    .onConflictDoNothing();
}

await db
  .insert(schema.investmentCashFlows)
  .values(
    flows.map((f, i) => ({
      accountId: accountIds.get(f.key)!,
      providerTransactionId: `dev_inv_${i}`,
      date: f.date,
      amount: f.amount,
      currency: 'USD',
      flowType: f.flowType,
      providerType: f.type,
      providerSubtype: f.subtype,
      description: f.description,
    })),
  )
  .onConflictDoNothing();

const HOLDINGS = [
  { account: 'brokerage', id: 'dev_vti', ticker: 'VTI', name: 'Vanguard Total Stock Market ETF', type: 'etf', price: 31642n, weight: 0.58 },
  { account: 'brokerage', id: 'dev_vxus', ticker: 'VXUS', name: 'Vanguard Total International Stock ETF', type: 'etf', price: 7106n, weight: 0.19 },
  { account: 'brokerage', id: 'dev_bnd', ticker: 'BND', name: 'Vanguard Total Bond Market ETF', type: 'etf', price: 7389n, weight: 0.1 },
  { account: 'brokerage', id: 'dev_aapl', ticker: 'AAPL', name: 'Apple Inc.', type: 'equity', price: 25488n, weight: 0.1 },
  { account: 'brokerage', id: 'dev_spaxx', ticker: 'SPAXX', name: 'Fidelity Government Money Market', type: 'cash', price: 100n, weight: 0.03 },
  { account: 'retirement', id: 'dev_vttsx', ticker: 'VTTSX', name: 'Vanguard Target Retirement 2060 Fund', type: 'mutual fund', price: 5412n, weight: 0.86 },
  { account: 'retirement', id: 'dev_fxaix', ticker: 'FXAIX', name: 'Fidelity 500 Index Fund', type: 'mutual fund', price: 22391n, weight: 0.14 },
] as const;

for (const key of ['brokerage', 'retirement'] as const) {
  const rows = HOLDINGS.filter((h) => h.account === key);
  const total = investmentBalance[key];
  let allocated = 0n;
  for (const [i, h] of rows.entries()) {
    // The last position takes the remainder, so holdings sum to the balance exactly.
    const holdingValue =
      i === rows.length - 1 ? total - allocated : (total * BigInt(Math.round(h.weight * 10_000))) / 10_000n;
    allocated += holdingValue;
    const [security] = await db
      .insert(schema.securities)
      .values({ providerSecurityId: h.id, ticker: h.ticker, name: h.name, type: h.type, closePrice: h.price, closePriceAsOf: today, currency: 'USD' })
      .onConflictDoUpdate({ target: schema.securities.providerSecurityId, set: { closePrice: h.price, closePriceAsOf: today } })
      .returning();
    // Share count to four places, as a decimal string. Display only.
    const shares = (holdingValue * 10_000n) / h.price;
    const quantity = `${shares / 10_000n}.${String(shares % 10_000n).padStart(4, '0')}`;
    const holding = {
      accountId: accountIds.get(key)!,
      securityId: security.id,
      quantity,
      institutionPrice: h.price,
      institutionValue: holdingValue,
      costBasis: null,
      currency: 'USD',
      asOf: new Date(),
    };
    await db
      .insert(schema.investmentHoldings)
      .values(holding)
      .onConflictDoUpdate({ target: [schema.investmentHoldings.accountId, schema.investmentHoldings.securityId], set: holding });
  }
}

await storeBenchmarkPrices(SP500, spx);

// The owner, and how payment apps print their name. dev:session reuses this row.
const [owner] = await db.select().from(schema.users).limit(1);
if (owner) {
  if (owner.transferNames.length === 0) {
    await db.update(schema.users).set({ transferNames: ['Alex Morgan'] });
  }
} else {
  await db.insert(schema.users).values({ handle: 'dev', displayName: 'Alex Morgan', transferNames: ['Alex Morgan'] });
}

// The same pass a real sync ends with.
await recordObservedSnapshots();
const classification = await applyClassification();
const subscriptions = await detectSubscriptions();

console.log(
  `seeded: 2 institutions, ${ACCOUNTS.length} accounts, ${txns.length} transactions, ` +
    `${snapshots.length} investment snapshots, ${flows.length} investment flows. ` +
    `${classification.transferPairs} transfer pairs, ${classification.uncategorized} uncategorized, ` +
    `${subscriptions.detected} subscriptions.` +
    (needsAttention ? ' Fidelity needs to be reconnected.' : ''),
);
await sql.end();
