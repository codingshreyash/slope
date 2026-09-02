import Link from 'next/link';
import { notFound } from 'next/navigation';
import { and, desc, eq } from 'drizzle-orm';
import { db } from '@/db';
import { accounts, categories, transactions } from '@/db/schema';
import { Amount } from '@/components/Amount';
import { ScreenHeading } from '@/components/Placeholder';
import { env } from '@/lib/env';
import { todayInTimeZone } from '@/lib/dates';
import { monthKeyOf } from '@/lib/cashflow/monthly';
import { format } from '@/lib/money';

export const dynamic = 'force-dynamic';

/**
 * Category detail (spec §9).
 *
 * Current spending, the same category across previous months, and the
 * transactions behind the number. Deviation from a baseline is shown only once
 * a real baseline exists — a "31% above typical" computed from two months
 * would be a confident-sounding invention.
 */
export default async function CategoryPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;

  const [category] = await db
    .select()
    .from(categories)
    .where(eq(categories.slug, slug))
    .limit(1);

  if (!category) notFound();

  const rows = await db
    .select({
      id: transactions.id,
      date: transactions.date,
      amount: transactions.amount,
      currency: transactions.currency,
      merchantName: transactions.merchantName,
      originalDescription: transactions.originalDescription,
      excluded: transactions.excludedFromSpending,
      accountName: accounts.name,
    })
    .from(transactions)
    .innerJoin(accounts, eq(accounts.id, transactions.accountId))
    .where(and(eq(transactions.categoryId, category.id), eq(transactions.excludedFromSpending, false)))
    .orderBy(desc(transactions.date));

  const today = todayInTimeZone(env().SLOPE_TZ);
  const currentMonth = monthKeyOf(today);
  const currency = rows[0]?.currency ?? 'USD';

  const byMonth = new Map<string, bigint>();
  for (const row of rows) {
    const month = monthKeyOf(row.date);
    byMonth.set(month, (byMonth.get(month) ?? 0n) - row.amount);
  }

  const months = [...byMonth.entries()].sort(([a], [b]) => b.localeCompare(a));
  const currentTotal = byMonth.get(currentMonth) ?? 0n;
  const currentRows = rows.filter((r) => monthKeyOf(r.date) === currentMonth);

  return (
    <>
      <p className="mb-4">
        <Link href="/cash-flow" className="text-label text-text-muted">
          ← Cash Flow
        </Link>
      </p>
      <ScreenHeading>{category.name}</ScreenHeading>

      <section className="rounded-xl border border-border bg-card px-5 py-5">
        <h2 className="text-label uppercase tracking-wider text-text-muted">This month</h2>
        <p data-money className="mt-2 text-hero font-semibold tracking-tight text-text">
          {format({ minor: currentTotal, currency })}
        </p>
        <p className="mt-2 text-label leading-relaxed text-text-muted">
          {/*
            No "% above typical" until six complete months exist. Computing a
            deviation from two months would be a confident-sounding invention.
          */}
          Comparison against a typical month appears once Slope has six complete months.
        </p>
      </section>

      {months.length > 1 && (
        <section className="mt-4 overflow-hidden rounded-xl border border-border bg-card">
          <header className="border-b border-border px-5 py-4">
            <h2 className="text-body font-medium text-text">By month</h2>
          </header>
          <ul>
            {months.map(([month, amount]) => (
              <li
                key={month}
                className="flex items-baseline justify-between gap-4 border-b border-border px-5 py-3 last:border-b-0"
              >
                <span className="text-body text-text">
                  {new Date(`${month}-01T00:00:00Z`).toLocaleDateString('en-US', {
                    month: 'long',
                    year: 'numeric',
                    timeZone: 'UTC',
                  })}
                </span>
                <Amount
                  minor={amount}
                  currency={currency}
                  className="shrink-0 text-body text-text"
                />
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="mt-4 overflow-hidden rounded-xl border border-border bg-card">
        <header className="border-b border-border px-5 py-4">
          <h2 className="text-body font-medium text-text">
            {currentRows.length > 0 ? 'This month’s transactions' : 'Most recent'}
          </h2>
        </header>
        <ul>
          {(currentRows.length > 0 ? currentRows : rows.slice(0, 30)).map((row) => (
            <li key={row.id}>
              <Link
                href={`/transactions/${row.id}`}
                className="flex items-baseline justify-between gap-4 border-b border-border px-5 py-3 transition-colors last:border-b-0 active:bg-card-active"
              >
                <span className="min-w-0">
                  <span className="block truncate text-body text-text">
                    {row.merchantName ?? row.originalDescription}
                  </span>
                  <span className="mt-0.5 block truncate text-label text-text-muted">
                    {row.date} · {row.accountName}
                  </span>
                </span>
                <Amount
                  minor={row.amount}
                  currency={row.currency}
                  className="shrink-0 text-body text-text"
                />
              </Link>
            </li>
          ))}
        </ul>
      </section>
    </>
  );
}
