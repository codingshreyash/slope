import Link from 'next/link';
import { Amount } from '@/components/Amount';
import { IncomeSpendingBars } from '@/components/IncomeSpendingBars';
import { Placeholder, ScreenHeading } from '@/components/Placeholder';
import { getCashFlow } from '@/lib/cashflow/service';
import { format } from '@/lib/money';

export const dynamic = 'force-dynamic';

/**
 * Cash Flow (spec §8).
 *
 * Answers where money went and where the month is heading — and says plainly
 * when it cannot yet answer the second part. "Typical" needs six complete
 * months and a projection needs a few days of the month behind it; neither is
 * approximated from less.
 *
 * No budgets, no targets, no `$482 / $600` (spec §9). Categories describe.
 */
export default async function CashFlowPage() {
  const view = await getCashFlow();

  if (!view) {
    return (
      <>
        <ScreenHeading>Cash Flow</ScreenHeading>
        <Placeholder
          title="No transactions yet"
          body="Income, spending and the month-end projection need at least one linked account with transaction history."
        />
      </>
    );
  }

  const monthName = new Date(`${view.currentMonth}-01T00:00:00Z`).toLocaleDateString('en-US', {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  });
  const dayOfMonth = Number(view.today.slice(8));

  return (
    <>
      <ScreenHeading>Cash Flow</ScreenHeading>

      <section className="rounded-xl border border-border bg-card px-5 py-5">
        <h2 className="text-label uppercase tracking-wider text-text-muted">{monthName}</h2>

        <p data-money className="mt-2 text-hero font-semibold tracking-tight text-text">
          {view.current ? format(view.current.net, { signed: true }) : format({ minor: 0n, currency: view.currency })}
        </p>
        <p className="mt-1 text-label text-text-muted">
          net · day {dayOfMonth} of the month
        </p>

        <dl className="mt-5 grid grid-cols-2 gap-x-4 gap-y-4 border-t border-border pt-4">
          <div>
            <dt className="text-label text-text-muted">Income</dt>
            <dd className="mt-0.5 text-body text-text">
              <Amount
                minor={view.current?.income.minor ?? 0n}
                currency={view.currency}
              />
            </dd>
          </div>
          <div>
            <dt className="text-label text-text-muted">Spent</dt>
            <dd className="mt-0.5 text-body text-text">
              <Amount
                minor={view.current?.spending.minor ?? 0n}
                currency={view.currency}
              />
            </dd>
          </div>
          <div>
            <dt className="text-label text-text-muted">Projected month end</dt>
            <dd className="mt-0.5 text-body text-text">
              {view.projection.status === 'ok' ? (
                <Amount minor={view.projection.projected.minor} currency={view.currency} />
              ) : (
                <span className="text-text-muted">—</span>
              )}
            </dd>
          </div>
          <div>
            <dt className="text-label text-text-muted">Typical month</dt>
            <dd className="mt-0.5 text-body text-text">
              {view.baseline.status === 'ok' ? (
                <Amount minor={view.baseline.typical.minor} currency={view.currency} />
              ) : (
                <span className="text-text-muted">—</span>
              )}
            </dd>
          </div>
        </dl>
      </section>

      {/*
        The last two years at most: further back the bars are too thin to read
        on a phone, and older months answer a different question than "where is
        this going".
      */}
      <div className="mt-4">
        <IncomeSpendingBars
          currency={view.currency}
          months={[...view.history, ...(view.current ? [view.current] : [])]
            .filter((m, i, all) => all.findIndex((o) => o.month === m.month) === i)
            .sort((a, b) => a.month.localeCompare(b.month))
            .slice(-24)
            .map((m) => ({
              month: m.month,
              income: m.income.minor.toString(),
              spending: m.spending.minor.toString(),
              net: m.net.minor.toString(),
              complete: view.complete.includes(m.month),
            }))}
        />
      </div>

      {(view.projection.status === 'unavailable' || view.baseline.status === 'unavailable') && (
        <section className="mt-4 rounded-xl border border-border bg-card px-5 py-4">
          <h2 className="text-body font-medium text-text">Not enough history yet</h2>
          <ul className="mt-2 space-y-2 text-body leading-relaxed text-text-secondary">
            {view.baseline.status === 'unavailable' && (
              <li>
                <span className="text-text">Typical month</span> is the median of the previous{' '}
                {view.baseline.monthsRequired} complete months. Slope has{' '}
                {view.baseline.monthsAvailable}
                {view.earliestData ? ` — history starts ${view.earliestData}` : ''}. A median of
                two months is not typical of anything.
              </li>
            )}
            {view.projection.status === 'unavailable' && (
              <li>
                <span className="text-text">Projection</span> — {view.projection.reason}
              </li>
            )}
          </ul>
        </section>
      )}

      {view.byCategory.length > 0 && (
        <section className="mt-4 overflow-hidden rounded-xl border border-border bg-card">
          <header className="border-b border-border px-5 py-4">
            <h2 className="text-body font-medium text-text">Spending this month</h2>
          </header>
          <ul>
            {view.byCategory.map((category) => (
              <li key={category.slug}>
                <Link
                  href={`/cash-flow/${category.slug}`}
                  className="flex items-baseline justify-between gap-4 border-b border-border px-5 py-3 transition-colors last:border-b-0 active:bg-card-active"
                >
                  <span className="min-w-0 truncate text-body text-text">{category.name}</span>
                  <Amount
                    minor={category.amount.minor}
                    currency={category.amount.currency}
                    className="shrink-0 text-body text-text"
                  />
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      {view.history.length > 0 && (
        <section className="mt-4 overflow-hidden rounded-xl border border-border bg-card">
          <header className="border-b border-border px-5 py-4">
            <h2 className="text-body font-medium text-text">Previous months</h2>
          </header>
          <ul>
            {view.history.map((month) => {
              const complete = view.complete.includes(month.month);
              return (
                <li
                  key={month.month}
                  className="flex items-baseline justify-between gap-4 border-b border-border px-5 py-3 last:border-b-0"
                >
                  <span className="min-w-0">
                    <span className="block text-body text-text">
                      {new Date(`${month.month}-01T00:00:00Z`).toLocaleDateString('en-US', {
                        month: 'long',
                        year: 'numeric',
                        timeZone: 'UTC',
                      })}
                    </span>
                    {!complete && (
                      <span className="mt-0.5 block text-label text-text-muted">
                        partial — history begins mid-month
                      </span>
                    )}
                  </span>
                  <span className="shrink-0 text-right">
                    <Amount
                      minor={month.spending.minor}
                      currency={view.currency}
                      className="block text-body text-text"
                    />
                    <span className="mt-0.5 block text-label text-text-muted">spent</span>
                  </span>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      <p className="mt-5 px-1 text-label leading-relaxed text-text-muted">
        Transfers between your own accounts, excluded transactions and anything uncategorized
        count as neither income nor spending. Categories describe where money went — Slope sets
        no budgets.
      </p>
    </>
  );
}
