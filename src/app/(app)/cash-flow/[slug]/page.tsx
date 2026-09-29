import { notFound } from 'next/navigation';
import { and, desc, eq } from 'drizzle-orm';
import { db } from '@/db';
import { accounts, categories, transactions } from '@/db/schema';
import { BackLink } from '@/components/BackLink';
import { HeroLabel } from '@/components/ScrubHero';
import { ListGroup, ListRow } from '@/components/ListRow';
import { getCashFlow } from '@/lib/cashflow/service';
import { median, monthKeyOf } from '@/lib/cashflow/monthly';
import { format, type Money } from '@/lib/money';
import { formatMonthName, formatMonthYear, formatRelativeDay } from '@/lib/format';

export const dynamic = 'force-dynamic';

/** Same rule as the Cash Flow baseline: six complete months, or nothing. */
const MONTHS_FOR_TYPICAL = 6;

/**
 * Category detail (spec §9): this month in one category, against what a
 * normal month in it looks like, and the transactions behind the number.
 *
 * "Typical" is the median of the last six complete months, counting a month
 * with nothing in the category as zero — leaving those out would make an
 * occasional category look like a monthly one.
 */
export default async function CategoryPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;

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
    getCashFlow(),
  ]);

  const today = cashFlow?.today ?? rows[0]?.date ?? '1970-01-01';
  const currentMonth = monthKeyOf(today);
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

  const current = byMonth.get(currentMonth) ?? 0n;
  const shownMonths = [...complete.slice(-12), currentMonth]
    .filter((m, i, all) => all.indexOf(m) === i)
    .reverse();
  const peak = shownMonths.reduce((max, m) => {
    const v = byMonth.get(m) ?? 0n;
    return v > max ? v : max;
  }, 1n);
  const currentRows = rows.filter((r) => monthKeyOf(r.date) === currentMonth);
  const listed = currentRows.length > 0 ? currentRows : rows.slice(0, 20);

  return (
    <>
      <BackLink href="/cash-flow">Cash Flow</BackLink>

      <section>
        <HeroLabel>
          {category.name} in {formatMonthName(currentMonth)}
        </HeroLabel>
        <p data-money className="mt-1 text-hero font-semibold tracking-tight text-text">
          {whole(current)}
        </p>
        <p className="mt-1.5 text-[13px] text-text-muted">
          {typical ? (
            <>
              Typical month {whole(typical.minor)}
              {typical.minor > 0n && current > typical.minor && (
                <span className="text-text-secondary"> · {whole(current - typical.minor)} more so far</span>
              )}
            </>
          ) : (
            `A typical month appears after ${MONTHS_FOR_TYPICAL} complete months`
          )}
        </p>
      </section>

      {shownMonths.length > 1 && (
        <div className="mt-8">
          <ListGroup title="By month">
            {shownMonths.map((month) => {
              const amount = byMonth.get(month) ?? 0n;
              const share = Number((amount * 1000n) / peak) / 10;
              return (
                <ListRow
                  key={month}
                  title={month === currentMonth ? `${formatMonthYear(`${month}-01`)} so far` : formatMonthYear(`${month}-01`)}
                  detail={
                    <span className="mt-1.5 block h-1 w-full overflow-hidden rounded-full bg-card-active" aria-hidden>
                      <span
                        className={`block h-full rounded-full ${month === currentMonth ? 'bg-brand' : 'bg-text-muted'}`}
                        style={{ width: `${Math.max(share, amount > 0n ? 1 : 0)}%` }}
                      />
                    </span>
                  }
                  value={whole(amount)}
                />
              );
            })}
          </ListGroup>
        </div>
      )}

      {listed.length > 0 && (
        <div className="mt-8">
          <ListGroup title={currentRows.length > 0 ? `In ${formatMonthName(currentMonth)}` : 'Most recent'}>
            {listed.map((row) => (
              <ListRow
                key={row.id}
                href={`/transactions/${row.id}`}
                title={row.merchantName ?? row.originalDescription}
                detail={`${row.pending ? 'Pending · ' : ''}${formatRelativeDay(row.date, today)} · ${row.accountName}`}
                value={
                  <span className={row.amount > 0n ? 'text-positive' : undefined}>
                    {format({ minor: row.amount, currency: row.currency }, { signed: true })}
                  </span>
                }
                chevron={false}
              />
            ))}
          </ListGroup>
        </div>
      )}
    </>
  );
}
