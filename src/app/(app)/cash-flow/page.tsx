import Link from 'next/link';
import { and, eq, gte, lte } from 'drizzle-orm';
import { db } from '@/db';
import { categories, transactionSplits, transactions } from '@/db/schema';
import { CashFlowCategoryRow, type CategoryMerchant } from '@/components/CashFlowCategoryRow';
import { ConnectButton } from '@/components/ConnectButton';
import { MonthBars } from '@/components/MonthBars';
import { MonthStepper } from '@/components/MonthStepper';
import { InOutBars } from '@/components/InOutBars';
import { CompositionBar } from '@/components/CompositionBar';
import { SectionHeader } from '@/components/Row';
import { getCashFlow } from '@/lib/cashflow/service';
import { getShellStatus } from '@/lib/insights';
import { format, subtract, type Money } from '@/lib/money';
import { formatDay, formatMonthName, formatMonthYearLong, formatPercent } from '@/lib/format';

export const dynamic = 'force-dynamic';

/**
 * Cash Flow: where the money went this month, and where the month is heading.
 *
 * Spending leads because it is the part of cash flow a person steers; income
 * is usually fixed. The projection is shown beside what a typical month costs,
 * so "on pace for $4,082" has something to be read against — and the sentence
 * beside it says how that figure was reached, because it is not the
 * straight-line extrapolation the phrase "on pace" usually implies.
 *
 * No budgets, no targets, no "$482 / $600". Categories describe.
 */
export default async function CashFlowPage({
  searchParams,
}: {
  searchParams: Promise<{ month?: string }>;
}) {
  const { month: requested } = await searchParams;
  const [view, queue] = await Promise.all([
    getCashFlow(requested && /^\d{4}-\d{2}$/.test(requested) ? requested : undefined),
    getShellStatus(),
  ]);

  if (!view) {
    return (
      <div className="flex min-h-[70dvh] flex-col justify-center">
        <h1 className="text-large font-semibold tracking-tight text-text">No transactions yet</h1>
        <p className="mt-2 max-w-sm text-body leading-relaxed text-text-secondary">
          Connect a checking account or card to see income and spending by month.
        </p>
        <div className="mt-6 max-w-sm">
          <ConnectButton label="Connect an account" />
        </div>
      </div>
    );
  }

  const whole = (m: Money) => format(m, { compactCents: true });

  const monthStart = `${view.currentMonth}-01`;
  const monthFinish = monthEnd(view.currentMonth);
  const [monthTxRows, splitRows] = await Promise.all([
    db
      .select({
        id: transactions.id,
        amount: transactions.amount,
        merchantName: transactions.merchantName,
        originalDescription: transactions.originalDescription,
        kind: categories.kind,
        slug: categories.slug,
      })
      .from(transactions)
      .leftJoin(categories, eq(categories.id, transactions.categoryId))
      .where(
        and(
          gte(transactions.date, monthStart),
          lte(transactions.date, monthFinish),
          eq(transactions.excludedFromSpending, false),
        ),
      ),
    db
      .select({
        transactionId: transactionSplits.transactionId,
        amount: transactionSplits.amount,
        kind: categories.kind,
        slug: categories.slug,
      })
      .from(transactionSplits)
      .innerJoin(categories, eq(categories.id, transactionSplits.categoryId)),
  ]);

  const splitsByTx = new Map<string, typeof splitRows>();
  for (const s of splitRows) {
    const bucket = splitsByTx.get(s.transactionId);
    if (bucket) bucket.push(s);
    else splitsByTx.set(s.transactionId, [s]);
  }

  const merchantTotals = new Map<string, Map<string, bigint>>();
  const addMerchant = (slug: string, merchant: string, minor: bigint) => {
    let byMerchant = merchantTotals.get(slug);
    if (!byMerchant) {
      byMerchant = new Map();
      merchantTotals.set(slug, byMerchant);
    }
    byMerchant.set(merchant, (byMerchant.get(merchant) ?? 0n) + minor);
  };

  for (const row of monthTxRows) {
    const merchant = row.merchantName ?? row.originalDescription;
    const parts = splitsByTx.get(row.id);
    if (parts) {
      for (const part of parts) {
        if (part.kind !== 'spending') continue;
        addMerchant(part.slug, merchant, -part.amount);
      }
      continue;
    }
    if (row.kind !== 'spending') continue;
    addMerchant(row.slug ?? 'uncategorized', merchant, -row.amount);
  }

  const topMerchantsByCategory = new Map<string, CategoryMerchant[]>();
  for (const [slug, byMerchant] of merchantTotals) {
    const top = [...byMerchant.entries()]
      .filter(([, minor]) => minor > 0n)
      .sort((a, b) => (b[1] > a[1] ? 1 : b[1] < a[1] ? -1 : 0))
      .slice(0, 3)
      .map(([merchant, minor]) => ({
        merchant,
        amount: whole({ minor, currency: view.currency }),
      }));
    topMerchantsByCategory.set(slug, top);
  }

  const current = view.current;
  const spent = current?.spending ?? { minor: 0n, currency: view.currency };
  const income = current?.income ?? { minor: 0n, currency: view.currency };
  const projection = view.projection.status === 'ok' ? view.projection : null;
  const typical = view.baseline.status === 'ok' ? view.baseline.typical : null;
  const remainder = projection ? subtract(projection.projected, spent) : null;
  const isThisMonth = view.currentMonth === view.thisMonth;
  const dayOfMonth = Number(view.today.slice(8));

  const total = view.byCategory.reduce((acc, c) => acc + c.amount.minor, 0n);
  const share = (m: Money) => (total > 0n ? Number((m.minor * 10_000n) / total) / 10_000 : 0);

  const index = view.availableMonths.indexOf(view.currentMonth);
  const step = (to: number) => {
    const target = view.availableMonths[to];
    return target && target !== view.thisMonth ? `/cash-flow?month=${target}` : target ? '/cash-flow' : null;
  };
  const previousHref = index > 0 ? step(index - 1) : null;
  const nextHref = index >= 0 && index < view.availableMonths.length - 1 ? step(index + 1) : null;

  /** The headline, which says how much of the month it covers. */
  const heading = isThisMonth ? `Spent, ${dayOfMonth} day${dayOfMonth === 1 ? '' : 's'} in` : 'Spent';

  /*
   * The sentence must describe the projection Slope actually computes. It is
   * not a daily rate carried forward: month-to-date is divided by the share of
   * a month that has usually been spent by this day, taken as a median across
   * complete months. Saying "at your usual daily pace" would be a plain lie
   * about a number deliberately built not to be that.
   */
  const pace = projection ? (
    <>
      On pace for <span className="font-medium text-text">{whole(projection.projected)}</span>
      {typical && ` · typical month ${whole(typical)}`}
    </>
  ) : typical ? (
    `Typical month ${whole(typical)}`
  ) : (
    'A projection appears after a few months of history'
  );

  const savingsRate =
    current && income.minor > 0n && current.net.minor >= 0n
      ? Math.round(Number((current.net.minor * 10_000n) / income.minor) / 100)
      : null;

  const netSummary = current && (
    <span
      data-money
      className={`shrink-0 text-body font-medium ${current.net.minor >= 0n ? 'text-positive' : 'text-negative'}`}
    >
      {format(current.net, { compactCents: true, signed: true })} net
      {savingsRate !== null && (
        <span className="font-normal text-text-secondary"> · {savingsRate}% saved</span>
      )}
    </span>
  );

  const bars = (
    <MonthBars
      currency={view.currency}
      currentMonth={view.currentMonth}
      typical={typical ? typical.minor.toString() : null}
      projectedRemainder={remainder ? remainder.minor.toString() : null}
      months={[...view.history, ...(current ? [current] : [])]
        .filter((m, i, all) => all.findIndex((o) => o.month === m.month) === i)
        .map((m) => ({
          month: m.month,
          income: m.income.minor.toString(),
          spending: m.spending.minor.toString(),
          net: m.net.minor.toString(),
          complete: view.complete.includes(m.month),
        }))}
    />
  );

  const categoryRows = view.byCategory.map((category, i) => (
    <CashFlowCategoryRow
      key={category.slug}
      name={category.name}
      amount={whole(category.amount)}
      percent={formatPercent(share(category.amount))}
      swatchIndex={i < 3 ? i : null}
      href={`/cash-flow/${category.slug}${view.currentMonth !== view.thisMonth ? `?month=${view.currentMonth}` : ''}`}
      topMerchants={topMerchantsByCategory.get(category.slug) ?? []}
    />
  ));

  const footnote = (
    <>
      Transfers between your own accounts are excluded.
      {view.earliestData && ` History from ${formatDay(view.earliestData, view.today)}.`}
      {view.baseline.status === 'unavailable' &&
        ` A typical month needs ${view.baseline.monthsRequired} complete months; there are ${view.baseline.monthsAvailable} so far.`}
    </>
  );

  return (
    <>
      {/* ---------------------------------------------------------------- phone */}
      <div className="md:hidden">
        <header className="flex items-center justify-between pt-[calc(var(--safe-top)+11px)]">
          <h1 className="text-title font-semibold tracking-[-0.01em]">Cash Flow</h1>
          <MonthStepper
            label={formatMonthName(view.currentMonth)}
            previousHref={previousHref}
            nextHref={nextHref}
          />
        </header>

        <section className="pt-6">
          <span className="text-body text-text-secondary">{heading}</span>
          <h2 data-money className="mt-1 text-hero font-semibold tracking-[-0.03em]">
            {whole(spent)}
          </h2>
          <p className="mt-1.5 text-body text-text-secondary">{pace}</p>
        </section>

        <section className="mt-6">
          <InOutBars income={income} spending={spent} projectedRemainder={remainder} />
          <div className="mt-0.5 flex items-baseline justify-between gap-3">
            <span className="text-secondary text-text-muted">
              {remainder && remainder.minor > 0n
                ? `Hatched: ${whole(remainder)} more by ${formatDay(monthEnd(view.currentMonth), view.today)} if the month finishes like a typical one.`
                : null}
            </span>
            {netSummary}
          </div>
        </section>

        <section className="mt-8">
          <SectionHeader
            as="h3"
            aside={<Legend />}
          >
            Last six months
          </SectionHeader>
          <div className="mt-2.5">{bars}</div>
        </section>

        {view.byCategory.length > 0 && (
          <section className="mt-7">
            <SectionHeader
              as="h3"
              aside={
                <span className="text-small text-text-muted">
                  {view.byCategory.length} categor{view.byCategory.length === 1 ? 'y' : 'ies'}
                </span>
              }
            >
              Where it went
            </SectionHeader>
            <CompositionBar
              className="mt-2.5"
              segments={view.byCategory.slice(0, 3).map((c) => ({
                key: c.slug,
                label: c.name,
                weight: share(c.amount),
              })).concat(
                view.byCategory.length > 3
                  ? [{
                      key: 'rest',
                      label: 'Everything else',
                      weight: view.byCategory.slice(3).reduce((sum, c) => sum + share(c.amount), 0),
                    }]
                  : [],
              )}
            />
            <div className="mt-2.5 [&>:last-child]:border-b [&>:last-child]:border-hairline">{categoryRows}</div>
          </section>
        )}

        <p className="mt-3 text-small leading-normal text-text-muted">{footnote}</p>
      </div>

      {/* --------------------------------------------------------------- laptop */}
      <div className="hidden md:block">
        <header className="flex flex-wrap items-center justify-between gap-6">
          <div className="flex items-center gap-[18px]">
            <h1 className="text-title font-semibold tracking-[-0.01em]">Cash Flow</h1>
            <MonthStepper
              size="sm"
              label={formatMonthYearLong(`${view.currentMonth}-01`)}
              previousHref={previousHref}
              nextHref={nextHref}
            />
          </div>
        </header>

        <div className="mt-7 grid grid-cols-2">
          <section className="pr-10">
            <span className="text-body text-text-secondary">{heading}</span>
            <p data-money className="mt-1 text-hero-lg font-semibold leading-none tracking-[-0.03em]">
              {whole(spent)}
            </p>
            <p className="mt-2.5 text-body leading-normal text-text-secondary">{pace}</p>
          </section>
          <section className="flex flex-col justify-center gap-2.5 border-l border-hairline pl-10">
            <InOutBars income={income} spending={spent} projectedRemainder={remainder} />
            <div className="mt-1 flex items-baseline justify-between gap-3">
              <span className="text-secondary text-text-muted">
                {remainder && remainder.minor > 0n ? `Hatched: ${whole(remainder)} still projected` : null}
              </span>
              {netSummary}
            </div>
          </section>
        </div>

        <section className="mt-10">
          <div className="flex items-baseline justify-between">
            <h2 className="text-body font-semibold">Last twelve months</h2>
            <Legend />
          </div>
          <div className="mt-3">
            <MonthBars
              currency={view.currency}
              currentMonth={view.currentMonth}
              typical={typical ? typical.minor.toString() : null}
              projectedRemainder={remainder ? remainder.minor.toString() : null}
              count={12}
              width={720}
              height={200}
              barWidth={18}
              months={[...view.history, ...(current ? [current] : [])]
                .filter((m, i, all) => all.findIndex((o) => o.month === m.month) === i)
                .map((m) => ({
                  month: m.month,
                  income: m.income.minor.toString(),
                  spending: m.spending.minor.toString(),
                  net: m.net.minor.toString(),
                  complete: view.complete.includes(m.month),
                }))}
            />
          </div>
        </section>

        <div className="mt-10 grid grid-cols-[1.3fr_1fr] border-t border-hairline pt-6">
          <section className="min-w-0 pr-10">
            <div className="flex items-baseline justify-between">
              <h2 className="text-body font-semibold">Where it went</h2>
              <span className="text-small text-text-muted">
                {view.byCategory.length} categor{view.byCategory.length === 1 ? 'y' : 'ies'} · click for history
              </span>
            </div>
            <CompositionBar
              className="mt-3"
              segments={view.byCategory.slice(0, 3).map((c) => ({
                key: c.slug,
                label: c.name,
                weight: share(c.amount),
              })).concat(
                view.byCategory.length > 3
                  ? [{
                      key: 'rest',
                      label: 'Everything else',
                      weight: view.byCategory.slice(3).reduce((sum, c) => sum + share(c.amount), 0),
                    }]
                  : [],
              )}
            />
            <div className="mt-3 [&>:last-child]:border-b [&>:last-child]:border-hairline">{categoryRows}</div>
          </section>

          <section className="min-w-0 border-l border-hairline pl-10">
            <h2 className="text-body font-semibold">Worth knowing</h2>
            <div className="mt-2.5 [&>:last-child]:border-b [&>:last-child]:border-hairline">
              {view.byCategory[0] && (
                <div className="border-t border-hairline py-3.5">
                  <p className="text-compact">
                    {view.byCategory[0].name} is {formatPercent(share(view.byCategory[0].amount))} of spending so far.
                  </p>
                  <p className="mt-1 text-secondary text-text-muted">
                    {whole(view.byCategory[0].amount)} of {whole(spent)}.
                  </p>
                </div>
              )}
              {queue.splitCandidates > 0 && (
                <div className="border-t border-hairline py-3.5">
                  <p className="text-compact">
                    {queue.splitCandidates === 1
                      ? 'One charge over $100 may be shared.'
                      : `${queue.splitCandidates} charges over $100 may be shared.`}
                  </p>
                  <p className="mt-1 text-secondary text-text-muted">
                    Splitting would lower the categories they sit in.{' '}
                    <Link href="/transactions?filter=split" className="font-medium text-accent">
                      Review
                    </Link>
                  </p>
                </div>
              )}
              {queue.uncategorized > 0 && (
                <div className="border-t border-hairline py-3.5">
                  <p className="text-compact">
                    {queue.uncategorized === 1
                      ? 'One transaction has no category.'
                      : `${queue.uncategorized} transactions have no category.`}
                  </p>
                  <p className="mt-1 text-secondary text-text-muted">
                    They are left out of these totals until you file them.
                  </p>
                </div>
              )}
            </div>
            <p className="mt-3.5 text-small leading-normal text-text-muted">{footnote}</p>
          </section>
        </div>
      </div>
    </>
  );
}

/** The two colours, named once, beside the chart that uses them. */
function Legend() {
  return (
    <span className="text-small text-text-muted">
      <span aria-hidden className="mr-1.5 inline-block size-2 rounded-bar bg-positive align-[-1px]" />
      In
      <span aria-hidden className="ml-3 mr-1.5 inline-block size-2 rounded-bar bg-text align-[-1px]" />
      Out
    </span>
  );
}

/** The last day of a 'YYYY-MM' month, as a financial date. */
function monthEnd(month: string): string {
  const [year, m] = month.split('-').map(Number);
  return new Date(Date.UTC(year, m, 0)).toISOString().slice(0, 10);
}
