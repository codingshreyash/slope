import 'server-only';
import { and, asc, eq, gte, inArray, lte, sql } from 'drizzle-orm';
import { db } from '@/db';
import { accountSnapshots, accounts, institutions, investmentCashFlows, investmentHoldings, plaidItems, securities } from '@/db/schema';
import { env } from '@/lib/env';
import { todayInTimeZone, type FinancialDate } from '@/lib/dates';
import { sum, zero, type Money } from '@/lib/money';
import { rangeStart, selectableRanges, type RangeKey } from '@/lib/networth/series';
import { getBenchmarkPrices, SP500 } from './benchmark';
import { priceReturn, timeWeightedReturn, type TwrResult, type Valuation } from './twr';
import { investmentReturn, xirr, type XirrResult } from './xirr';

/** Plaid security types, grouped into buckets the data can actually support. */
const ALLOCATION_BUCKETS: Readonly<Record<string, string>> = {
  equity: 'Equities',
  etf: 'ETFs',
  'mutual fund': 'Mutual funds',
  'fixed income': 'Fixed income',
  cash: 'Cash',
  cryptocurrency: 'Crypto',
  derivative: 'Derivatives',
};

function allocationBucket(securityType: string | null): string {
  if (!securityType) return 'Other';
  return ALLOCATION_BUCKETS[securityType.toLowerCase()] ?? 'Other';
}

export interface HoldingRow {
  id: string;
  accountId: string;
  accountName: string;
  accountMask: string | null;
  institutionName: string;
  ticker: string | null;
  name: string | null;
  type: string | null;
  quantity: string;
  value: Money | null;
}

export interface PortfolioAccount {
  id: string;
  name: string;
  mask: string | null;
  institutionName: string;
  value: Money | null;
  contributions: Money;
  withdrawals: Money;
  /** Earliest cash flow Slope holds — the limit of what can be said. */
  flowsSince: FinancialDate | null;
}

export interface PortfolioView {
  missingHoldings: boolean;
  performanceUnavailable: string | null;
  currency: string;
  today: FinancialDate;
  range: RangeKey;
  totalValue: Money | null;
  balanceUnavailable: string | null;
  /**
   * What the priced holdings add up to. Normally within pennies of
   * totalValue; it drifts when the institution reprices securities and the
   * account balance at different moments, and the allocation below is a
   * breakdown of this figure rather than of the headline.
   */
  holdingsTotal: Money;
  accounts: PortfolioAccount[];
  holdings: HoldingRow[];
  allocation: { bucket: string; value: Money; fraction: number }[];
  contributions: Money;
  withdrawals: Money;
  /** Money-weighted return, when a starting value is known. */
  personal: XirrResult;
  /** Time-weighted return, for comparison against the index. */
  timeWeighted: TwrResult;
  benchmark: { label: string; rate: number } | { label: string; unavailable: string };
  /** Why a return cannot be shown, when it cannot. */
  returnBlocked: string | null;
  /**
   * Ranges that render something different from ALL. Same reasoning as the
   * net-worth hero: a portfolio with three recorded valuations draws the same
   * picture for every button, and offering all of them says otherwise.
   */
  selectableRanges: RangeKey[];
  /** First and last complete valuation in the window. */
  opening: { date: FinancialDate; value: Money } | null;
  closing: { date: FinancialDate; value: Money } | null;
  /**
   * What the investments earned in dollars: closing − opening − net money
   * added. Exact, and the figure a deposit can never inflate.
   */
  gain: Money | null;
  /** Days between opening and closing valuation. */
  windowDays: number;
  /** Complete daily valuations in the window, for the chart. */
  series: { date: FinancialDate; value: string }[];
  /**
   * "What you put in": the opening valuation plus every contribution and
   * withdrawal since, carried forward day by day.
   *
   * Drawn under the value line, the gap between the two is market gain — the
   * one reading that makes a deposit visibly not a return. It starts at the
   * opening value rather than at zero because everything before the window is
   * already inside that figure; starting at zero would draw the whole
   * portfolio as though it had been contributed during the window.
   */
  contributionSeries: { date: FinancialDate; value: string }[];
}

/**
 * The portfolio, or one account of it. Scoping by account runs exactly the same
 * valuation and return logic over that account's holdings, snapshots and
 * flows, so an account's figures cannot be computed differently from the
 * whole's.
 */
export async function getPortfolio(
  requested: RangeKey,
  { accountId }: { accountId?: string } = {},
): Promise<PortfolioView | null> {
  const today = todayInTimeZone(env().SLOPE_TZ);

  const accountRows = await db
    .select({ account: accounts, institution: institutions })
    .from(accounts)
    .innerJoin(plaidItems, eq(plaidItems.id, accounts.plaidItemId))
    .innerJoin(institutions, eq(institutions.id, plaidItems.institutionId))
    .where(and(inArray(accounts.type, ['investment', 'brokerage']), accountId ? eq(accounts.id, accountId) : undefined))
    .orderBy(asc(accounts.name));

  if (accountRows.length === 0) return null;
  const investmentAccountIds = accountRows.map(({ account }) => account.id);
  const accountsById = new Map(accountRows.map((row) => [row.account.id, row]));
  const holdingRows = await db
    .select({ holding: investmentHoldings, security: securities })
    .from(investmentHoldings)
    .innerJoin(securities, eq(securities.id, investmentHoldings.securityId))
    .where(inArray(investmentHoldings.accountId, investmentAccountIds));

  const currency = accountRows.find(({ account }) => account.currency)?.account.currency
    ?? holdingRows.find(({ holding }) => holding.currency)?.holding.currency
    ?? 'USD';

  const holdings: HoldingRow[] = holdingRows.map((r) => {
    const { account, institution } = accountsById.get(r.holding.accountId)!;
    return {
      id: r.holding.id,
      accountId: account.id,
      accountName: account.name,
      accountMask: account.mask,
      institutionName: institution.name,
      ticker: r.security.ticker,
      name: r.security.name,
      type: r.security.type,
      quantity: r.holding.quantity,
      value:
        r.holding.institutionValue !== null && r.holding.currency
          ? { minor: r.holding.institutionValue, currency: r.holding.currency }
          : null,
    };
  });

  /*
   * The portfolio is worth what the institutions say the accounts are worth.
   *
   * Summing holdings instead gave a different answer: Home read $149,000.00
   * and Portfolio read $150,000.00 for the same three accounts, because
   * per-security prices and the account balance are refreshed at different
   * moments. Two screens answering one question two ways is the failure this
   * project exists to avoid, and the balance is the figure the institution
   * stands behind — it is also what net worth already uses.
   *
   * Holdings keep their job, which is saying what the money is *in*.
   */
  const balanceByAccount = new Map<string, Money>();
  for (const row of accountRows) {
    if (row.account.currentBalance === null || !row.account.currency) continue;
    balanceByAccount.set(row.account.id, {
      minor: row.account.currentBalance,
      currency: row.account.currency,
    });
  }

  const balances = [...balanceByAccount.values()];
  const mixedCurrencies = new Set(accountRows.map(({ account }) => account.currency).filter(Boolean)).size > 1;
  const balanceUnavailable = mixedCurrencies
    ? 'Portfolio total is unavailable for accounts in different currencies.'
    : balances.length !== accountRows.length
      ? 'Portfolio total is unavailable until every account reports a balance.'
      : null;
  const totalValue = balanceUnavailable ? null : sum(balances, currency);

  const holdingsValues = holdings.map((h) => h.value).filter((v): v is Money => v !== null);
  const canCombineHoldings = !mixedCurrencies && holdingsValues.every((value) => value.currency === currency);
  const holdingsTotal = canCombineHoldings ? sum(holdingsValues, currency) : zero(currency);

  // Allocation from the security type. Plaid does not say whether an equity is
  // domestic or international, so Slope does not claim to know either.
  const buckets = new Map<string, bigint>();
  for (const holding of holdings) {
    if (!canCombineHoldings || !holding.value) continue;
    const bucket = allocationBucket(holding.type);
    buckets.set(bucket, (buckets.get(bucket) ?? 0n) + holding.value.minor);
  }
  const allocation = [...buckets.entries()]
    .map(([bucket, minor]) => ({
      bucket,
      value: { minor, currency } as Money,
      // Of the priced holdings, not of the account balance — the two differ
      // by whatever cash and pending activity the balance includes.
      fraction: holdingsTotal.minor === 0n ? 0 : Number(minor) / Number(holdingsTotal.minor),
    }))
    .sort((a, b) => (b.value.minor > a.value.minor ? 1 : -1));

  const accountsWithHoldings = new Set(holdings.map((h) => h.accountId));
  // A balance-only connection may also lack the investment transactions
  // required to distinguish deposits and withdrawals from performance.
  const missingHoldings = investmentAccountIds.some((id) => !accountsWithHoldings.has(id));
  const accountReturnBlocked = mixedCurrencies
    ? 'Return is unavailable for accounts in different currencies.'
    : missingHoldings
      ? 'Return is unavailable until holdings are available for every account in view.'
      : null;

  // Portfolio valuations come from snapshots. Without one at the start of the
  // period there is no opening value, and therefore no honest return.
  const snapshots = await db
    .select({
      date: accountSnapshots.date,
      total: sql<string>`sum(${accountSnapshots.balance})`,
      accounts: sql<number>`count(*)::int`,
    })
    .from(accountSnapshots)
    .where(
      and(
        inArray(accountSnapshots.accountId, investmentAccountIds),
        lte(accountSnapshots.date, today),
        eq(accountSnapshots.currency, currency),
      ),
    )
    .groupBy(accountSnapshots.date)
    .orderBy(asc(accountSnapshots.date));

  // Only dates covering every investment account can be summed.
  const complete = mixedCurrencies ? [] : snapshots.filter((s) => s.accounts === investmentAccountIds.length);
  const allValuations: Valuation[] = complete.map((s) => ({
    date: s.date,
    value: BigInt(s.total),
  }));

  /*
   * The earliest complete valuation bounds every range. A range that reaches
   * past it draws exactly what ALL draws, so it is not offered — and a request
   * for one (including the YTD default) is answered as ALL, which is what it
   * would have shown anyway. Answering it under its own name left no button
   * highlighted.
   */
  const ranges = selectableRanges(
    allValuations[0]?.date ?? null,
    today,
    allValuations[allValuations.length - 1]?.date ?? null,
  );
  const range: RangeKey = ranges.includes(requested) ? requested : 'ALL';
  const from = rangeStart(range, today) ?? '1970-01-01';
  const valuations = allValuations.filter((v) => v.date >= from);



  const flows = await db
    .select()
    .from(investmentCashFlows)
    .where(
      and(
        inArray(investmentCashFlows.accountId, investmentAccountIds),
        gte(investmentCashFlows.date, from),
        lte(investmentCashFlows.date, today),
      ),
    )
    .orderBy(asc(investmentCashFlows.date));

  const externalFlows = flows.filter((f) => f.flowType !== 'internal');

  /*
   * Only flows inside the measured window count.
   *
   * The opening valuation already contains every contribution made before it —
   * that is what a balance is. Counting those again as fresh money says the
   * owner invested far more than they did, and the return collapses: with a
   * $150,000.00 opening value and $40,000.00 of earlier contributions counted
   * twice, this reported −99.92%.
   *
   * Snapshots are end-of-day, so a flow dated on the opening day is inside the
   * opening figure too, and the window is exclusive at the start.
   */
  const openedOn = valuations[0]?.date ?? null;
  const closedOn = valuations[valuations.length - 1]?.date ?? null;
  const flowsInWindow =
    openedOn && closedOn
      ? externalFlows.filter((f) => f.date > openedOn && f.date <= closedOn)
      : [];

  /*
   * The contributions shown are the ones inside the window, so that the
   * opening value, what was added and what the market did sum to the closing
   * value exactly. Counting flows from before the opening valuation here
   * would make that reconciliation fail by exactly those flows.
   */
  const contributions = flowsInWindow
    .filter((f) => f.flowType === 'contribution')
    .reduce((acc, f) => acc + f.amount, 0n);
  const withdrawals = flowsInWindow
    .filter((f) => f.flowType === 'withdrawal')
    .reduce((acc, f) => acc + f.amount, 0n);

  const missingData = accountReturnBlocked ?? (flowsInWindow.some((f) => f.currency !== currency)
    ? 'Return is unavailable when money moved in a different currency.'
    : null);

  const opening = valuations[0] ?? null;
  const closing = valuations[valuations.length - 1] ?? null;

  const contributionSeries = (() => {
    if (!opening || missingData) return [];
    let cumulative = 0n;
    let next = 0;
    return valuations.map((v) => {
      while (next < flowsInWindow.length && flowsInWindow[next].date <= v.date) {
        // Contributions are stored positive and withdrawals negative, so the
        // running total is net money added without special-casing either.
        cumulative += flowsInWindow[next].amount;
        next += 1;
      }
      return { date: v.date, value: (opening.value + cumulative).toString() };
    });
  })();
  const gain =
    !missingData && opening && closing && valuations.length >= 2
      ? investmentReturn({
          startValue: opening.value,
          endValue: closing.value,
          contributions,
          // Stored negative (money out); the formula takes a magnitude.
          withdrawals: -withdrawals,
        })
      : null;

  const timeWeighted: TwrResult = missingData
    ? { status: 'unavailable', reason: missingData }
    : timeWeightedReturn(
        valuations,
        flowsInWindow.map((f) => ({ date: f.date, amount: f.amount })),
      );

  /*
   * A money-weighted return is an annual rate. Over a window of days it
   * annualises noise: this portfolio moved -0.556% in one day, which XIRR
   * faithfully reports as -86.92% a year. The arithmetic is right and the
   * number is not an answer to any question the owner has — nobody lost 87%.
   *
   * Below a month there is nothing honest to say, so nothing is said.
   */
  const windowDays =
    openedOn && closedOn
      ? Math.round(
          (Date.parse(`${closedOn}T00:00:00Z`) - Date.parse(`${openedOn}T00:00:00Z`)) / 86_400_000,
        )
      : 0;
  const MIN_DAYS_TO_ANNUALISE = 30;

  const personal: XirrResult = missingData
    ? { status: 'unavailable', reason: missingData }
    : windowDays < MIN_DAYS_TO_ANNUALISE
      ? ({
          status: 'unavailable',
          reason:
            `A money-weighted return is an annual rate, and Slope has ${windowDays === 1 ? 'one day' : `${windowDays} days`} ` +
            `of portfolio value to work from. Annualising that turns an ordinary day into a ` +
            `figure that looks like a catastrophe. It appears once there is a month to measure.`,
        } as XirrResult)
      : valuations.length >= 2
      ? xirr([
          { date: valuations[0].date, amount: -valuations[0].value },
          ...flowsInWindow.map((f) => ({ date: f.date, amount: -f.amount })),
          { date: valuations[valuations.length - 1].date, amount: valuations[valuations.length - 1].value },
        ])
      : ({
          status: 'unavailable',
          reason: 'No portfolio value is recorded at the start of this period.',
        } as XirrResult);

  const returnBlocked = missingData ?? (
    valuations.length >= 2
      ? null
      : `Slope has ${valuations.length === 1 ? 'one' : 'no'} recorded portfolio value in this ` +
        `period. A return needs a value at both ends — the opening figure cannot be ` +
        `reconstructed, because a market move leaves no transaction behind. Values are ` +
        `recorded daily from now on.`);

  /*
   * The benchmark must cover the same days the portfolio return does.
   *
   * Measured over the requested range instead, this put a year-to-date S&P
   * figure beside a two-day personal one and invited the reader to compare
   * them. Where there is no portfolio window there is nothing to compare
   * against either.
   */
  const benchmarkPricesInRange =
    openedOn && closedOn ? await getBenchmarkPrices(SP500, openedOn, closedOn) : [];
  const benchmarkReturn = priceReturn(benchmarkPricesInRange);

  const perAccount: PortfolioAccount[] = accountRows.map(({ account, institution }) => {
    const { id } = account;
    const accountFlows = flowsInWindow.filter((f) => f.accountId === id && f.currency === currency);
    const dates = externalFlows.filter((f) => f.accountId === id).map((f) => f.date).sort();

    return {
      id,
      name: account.name,
      mask: account.mask,
      institutionName: institution.name,
      value: balanceByAccount.get(id) ?? null,
      contributions: {
        minor: accountFlows
          .filter((f) => f.flowType === 'contribution')
          .reduce((acc, f) => acc + f.amount, 0n),
        currency,
      },
      withdrawals: {
        minor: accountFlows
          .filter((f) => f.flowType === 'withdrawal')
          .reduce((acc, f) => acc + f.amount, 0n),
        currency,
      },
      flowsSince: dates[0] ?? null,
    };
  });

  return {
    missingHoldings,
    performanceUnavailable: missingData,
    currency,
    today,
    range,
    totalValue,
    balanceUnavailable,
    holdingsTotal,
    accounts: perAccount,
    holdings,
    allocation,
    contributions: { minor: contributions, currency },
    withdrawals: { minor: withdrawals, currency },
    personal,
    timeWeighted,
    benchmark:
      benchmarkReturn.status === 'ok'
        ? { label: 'S&P 500', rate: benchmarkReturn.rate }
        : { label: 'S&P 500', unavailable: benchmarkReturn.reason },
    returnBlocked,
    selectableRanges: ranges,
    opening: opening ? { date: opening.date, value: { minor: opening.value, currency } } : null,
    closing: closing ? { date: closing.date, value: { minor: closing.value, currency } } : null,
    gain: gain === null ? null : { minor: gain, currency },
    windowDays,
    series: valuations.map((v) => ({ date: v.date, value: v.value.toString() })),
    contributionSeries,
  };
}

export { investmentReturn };
