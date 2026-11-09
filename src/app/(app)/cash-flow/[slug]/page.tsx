import Link from 'next/link';
import { notFound } from 'next/navigation';
import { and, desc, eq } from 'drizzle-orm';
import { db } from '@/db';
import { accounts, categories, transactions } from '@/db/schema';
import { BackLink } from '@/components/BackLink';
import { MonthStepper } from '@/components/MonthStepper';
import { SectionHeader } from '@/components/Row';
import { getCashFlow } from '@/lib/cashflow/service';
import { median, monthKeyOf } from '@/lib/cashflow/monthly';
import { format, ratio, type Money } from '@/lib/money';
import { formatLedgerDay, formatMonthName, formatMonthYear, formatPercent } from '@/lib/format';

export const dynamic = 'force-dynamic';

/** Same rule as the Cash Flow baseline: six complete months, or nothing. */
const MONTHS_FOR_TYPICAL = 6;
/** How much history the bar chart shows. */
const CHART_MONTHS = 13;

/**
 * Category detail: one month in one category, against what a normal month in
 * it looks like, and the transactions behind the number.
 *
 * "Typical" is the median of the last six complete months, counting a month
 * with nothing in the category as zero — leaving those out would make an
 * occasional category look like a monthly one.
 */
export default async function CategoryPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ month?: string; months?: string }>;
}) {
  const [{ slug }, { month: requested, months: expand }] = await Promise.all([params, searchParams]);
  const showAllMonths = expand === 'all';

  const [category] = await db.select().from(categories).where(eq(categories.slug, slug)).limit(1);
  if (!category) notFound();

  const [rows, cashFlow] = await Promise.all([
    db
      .select({
        id: transactions.id,
        date: transactions.date,
        amount: transactions.amount,
        currency: transactions.currency,
        merchantName: transactions.merchantName,
        originalDescription: transactions.originalDescription,
        pending: transactions.pending,
        accountName: accounts.name,
      })
      .from(transactions)
      .innerJoin(accounts, eq(accounts.id, transactions.accountId))
      .where(and(eq(transactions.categoryId, category.id), eq(transactions.excludedFromSpending, false)))
      .orderBy(desc(transactions.date)),
    getCashFlow(requested && /^\d{4}-\d{2}$/.test(requested) ? requested : undefined),
  ]);

  const today = cashFlow?.today ?? rows[0]?.date ?? '1970-01-01';
  const thisMonth = cashFlow?.thisMonth ?? monthKeyOf(today);
  const shownMonth = cashFlow?.currentMonth ?? thisMonth;
  const currency = rows[0]?.currency ?? cashFlow?.currency ?? 'USD';
  const money = (minor: bigint): Money => ({ minor, currency });
  const whole = (minor: bigint) => format(money(minor), { compactCents: true });

  // Spending in this category by month, as a positive magnitude.
  const byMonth = new Map<string, bigint>();
  for (const row of rows) {
    const month = monthKeyOf(row.date);
    byMonth.set(month, (byMonth.get(month) ?? 0n) - row.amount);
  }

  const complete = [...(cashFlow?.complete ?? [])].sort();
  const lastComplete = complete.slice(-MONTHS_FOR_TYPICAL);
  const typical =
    lastComplete.length >= MONTHS_FOR_TYPICAL
      ? median(lastComplete.map((m) => money(byMonth.get(m) ?? 0n)), currency)
      : null;

  const amount = byMonth.get(shownMonth) ?? 0n;
  const isThisMonth = shownMonth === thisMonth;

  // Every month the chart may show, oldest first, including empty ones: a
  // month with nothing in this category is a fact about it, not a gap.
  const months = [...complete, thisMonth]
    .filter((m, i, all) => all.indexOf(m) === i)
    .sort()
    .slice(-CHART_MONTHS);
  const peak = months.reduce((max, m) => {
    const v = byMonth.get(m) ?? 0n;
    return v > max ? v : max;
  }, 1n);

  const available = cashFlow?.availableMonths ?? months;
  const index = available.indexOf(shownMonth);
  const stepHref = (to: number) => {
    const target = available[to];
    if (!target) return null;
    return target === thisMonth ? `/cash-flow/${slug}` : `/cash-flow/${slug}?month=${target}`;
  };

  const monthSpending = cashFlow?.current?.spending.minor ?? 0n;
  const monthShare = monthSpending > 0n ? ratio(money(amount), money(monthSpending)) : null;

  const listed = rows.filter((r) => monthKeyOf(r.date) === shownMonth);

  /** "$176 under a typical month", or nothing when there is no typical yet. */
  const against = (() => {
    if (!typical || typical.minor === 0n) return null;
    const delta = amount - typical.minor;
    if (delta === 0n) return <>Exactly a typical month</>;
    const under = delta < 0n;
    return (
      <>
        <span data-money className={`font-medium ${under ? 'text-positive' : 'text-warning'}`}>
          {whole(under ? -delta : delta)} {under ? 'under' : 'over'}
        </span>{' '}
        a typical month
      </>
    );
  })();

  const BASE_Y = 96;
  const TOP_Y = 14;
  const pitch = 350 / months.length;
  const barWidth = Math.min(18, pitch - 8);

  return (
    <>
      <header className="flex items-center justify-between pt-[calc(var(--safe-top)+7px)]">
        <BackLink href="/cash-flow">Cash Flow</BackLink>
        <MonthStepper
          label={formatMonthName(shownMonth)}
          previousHref={index > 0 ? stepHref(index - 1) : null}
          nextHref={index >= 0 && index < available.length - 1 ? stepHref(index + 1) : null}
        />
      </header>

      <section className="pt-[22px]">
        <span className="text-body text-text-secondary">{category.name}</span>
        <h1 data-money className="mt-1 text-hero font-semibold tracking-[-0.03em]">
          {whole(amount)}
        </h1>
        <p className="mt-1.5 text-body text-text-secondary">
          {against ?? `A typical month appears after ${MONTHS_FOR_TYPICAL} complete months`}
          {monthShare !== null && (
            <>
              {' · '}
              {formatPercent(monthShare)} of {formatMonthName(shownMonth)}
            </>
          )}
        </p>
      </section>

      {months.length > 1 && (
        <section className="mt-7">
          <SectionHeader
            aside={typical ? <span className="text-small text-text-muted">typical {whole(typical.minor)}</span> : null}
          >
            Monthly, since {formatMonthYear(`${months[0]}-01`)}
          </SectionHeader>
          <svg
            viewBox="0 0 350 120"
            preserveAspectRatio="none"
            className="mt-2.5 block h-[120px] w-full"
            role="img"
            aria-label={`${category.name} each month from ${formatMonthYear(`${months[0]}-01`)} to ${formatMonthYear(
              `${months[months.length - 1]}-01`,
            )}`}
          >
            <line x1="0" y1={BASE_Y} x2="350" y2={BASE_Y} stroke="var(--color-chart-baseline)" vectorEffect="non-scaling-stroke" />
            {typical && typical.minor > 0n && (
              <line
                x1="0"
                y1={BASE_Y - (Number(typical.minor) / Number(peak)) * (BASE_Y - TOP_Y)}
                x2="350"
                y2={BASE_Y - (Number(typical.minor) / Number(peak)) * (BASE_Y - TOP_Y)}
                stroke="var(--color-chart-grid-strong)"
                strokeDasharray="1 4"
                vectorEffect="non-scaling-stroke"
              />
            )}
            {months.map((m, i) => {
              const v = byMonth.get(m) ?? 0n;
              const h = (Number(v) / Number(peak)) * (BASE_Y - TOP_Y);
              const x = i * pitch + (pitch - barWidth) / 2;
              return (
                <rect
                  key={m}
                  x={x}
                  // A month with nothing still draws a hairline, so the gap
                  // reads as "none" rather than as a month Slope is missing.
                  y={BASE_Y - Math.max(h, 1)}
                  width={barWidth}
                  height={Math.max(h, 1)}
                  rx={h > 3 ? 2 : 0}
                  fill={m === shownMonth ? 'var(--color-accent)' : 'var(--color-text-disabled)'}
                />
              );
            })}
            <g fontSize="10" fill="var(--color-text-muted)" textAnchor="middle">
              {months.map((m, i) => (
                <text
                  key={m}
                  x={i * pitch + pitch / 2}
                  y="113"
                  fill={m === shownMonth ? 'var(--color-text)' : undefined}
                >
                  {initial(m)}
                </text>
              ))}
            </g>
          </svg>
        </section>
      )}

      <section className="mt-6">
        <SectionHeader className="mb-2">{showAllMonths ? 'Every month' : 'Recent months'}</SectionHeader>
        <div className="[&>:last-child]:border-b [&>:last-child]:border-hairline">
          {[...months]
            .reverse()
            .slice(0, showAllMonths ? undefined : 6)
            .map((m) => (
              <div
                key={m}
                className="grid grid-cols-[1fr_80px] items-baseline border-t border-hairline py-[11px]"
              >
                <span className="text-body">
                  {formatMonthName(m)}
                  {m === thisMonth && <span className="text-secondary text-text-muted"> so far</span>}
                </span>
                <span data-money className="text-right text-body">
                  {whole(byMonth.get(m) ?? 0n)}
                </span>
              </div>
            ))}
        </div>
        {months.length > 6 && (
          <Link
            href={`/cash-flow/${slug}?${new URLSearchParams({
              ...(shownMonth === thisMonth ? {} : { month: shownMonth }),
              ...(showAllMonths ? {} : { months: 'all' }),
            })}`}
            scroll={false}
            replace
            className="mt-2.5 inline-block text-secondary font-medium text-accent"
          >
            {showAllMonths ? 'Recent months only' : `All ${months.length} months`}
          </Link>
        )}
      </section>

      <section className="mt-7">
        <SectionHeader
          className="mb-2"
          aside={
            <span className="text-small text-text-muted">
              {listed.length} transaction{listed.length === 1 ? '' : 's'}
            </span>
          }
        >
          In {formatMonthName(shownMonth)}
        </SectionHeader>
        {listed.length === 0 ? (
          <p className="border-t border-hairline py-3.5 text-body text-text-muted">
            Nothing in {category.name} {isThisMonth ? 'this month yet' : `in ${formatMonthName(shownMonth)}`}.
          </p>
        ) : (
          <div className="[&>:last-child]:border-b [&>:last-child]:border-hairline">
            {listed.map((row) => (
              <Link
                key={row.id}
                href={`/transactions/${row.id}`}
                className="flex items-baseline justify-between gap-3 border-t border-hairline py-3 text-text"
              >
                <span className="flex min-w-0 flex-col gap-0.5">
                  <span className="truncate text-body">{row.merchantName ?? row.originalDescription}</span>
                  <span className="truncate text-secondary text-text-muted">
                    {row.pending && 'Pending · '}
                    {formatLedgerDay(row.date, today)} · {row.accountName}
                  </span>
                </span>
                <span data-money className={`shrink-0 text-body ${row.amount > 0n ? 'text-positive' : ''}`}>
                  {format({ minor: row.amount, currency: row.currency }, { signed: true })}
                </span>
              </Link>
            ))}
          </div>
        )}
      </section>
    </>
  );
}

/** "N", "D", "J" — initials are legible under a 13-bar chart; names are not. */
function initial(month: string): string {
  return new Date(`${month}-01T00:00:00Z`)
    .toLocaleDateString('en-US', { month: 'short', timeZone: 'UTC' })
    .charAt(0);
}
