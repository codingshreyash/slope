import Link from 'next/link';
import { eq, sql } from 'drizzle-orm';
import { db } from '@/db';
import { categories, transactions } from '@/db/schema';
import { Amount } from '@/components/Amount';
import { Placeholder, ScreenHeading } from '@/components/Placeholder';
import { getNetWorth, getNetWorthWindow } from '@/lib/networth/service';
import { format } from '@/lib/money';

export const dynamic = 'force-dynamic';

/**
 * Home, Phase 2.
 *
 * One number, derived from real balances and reconciling exactly with the
 * Accounts list. The hero treatment, the trajectory chart and the range
 * selector are Phase 3; this is the number those will be built around.
 *
 * When net worth cannot be computed honestly, this says so and names the
 * account responsible rather than showing a plausible total.
 */
export default async function HomePage() {
  const [netWorth, window, uncategorized] = await Promise.all([
    getNetWorth(),
    getNetWorthWindow(),
    db
      .select({ n: sql<number>`count(*)::int` })
      .from(transactions)
      .innerJoin(categories, eq(categories.id, transactions.categoryId))
      .where(eq(categories.kind, 'uncategorized')),
  ]);

  if (netWorth.status === 'unavailable') {
    return (
      <>
        <ScreenHeading>Home</ScreenHeading>
        <Placeholder
          title={netWorth.accounts.length === 0 ? 'No accounts connected' : 'Net worth unavailable'}
          body={
            netWorth.accounts.length === 0
              ? 'Net worth appears once an institution is linked. Slope will not show a number it cannot derive from real account data.'
              : `${netWorth.reason} Affected: ${netWorth.accounts.join(', ')}.`
          }
        />
      </>
    );
  }

  const since = window.validFrom
    ? new Date(`${window.validFrom}T00:00:00Z`).toLocaleDateString('en-US', {
        month: 'short',
        year: 'numeric',
        timeZone: 'UTC',
      })
    : null;

  const needsReview = uncategorized[0]?.n ?? 0;

  return (
    <>
      <ScreenHeading>Home</ScreenHeading>

      <section className="rounded-xl border border-border bg-card px-5 py-6">
        <h2 className="text-label uppercase tracking-wider text-text-muted">Net worth</h2>
        <p data-money className="mt-2 text-hero font-semibold tracking-tight text-text">
          {format(netWorth.netWorth)}
        </p>

        {/*
          No period change yet: that needs two points in time, and the second
          one only exists once snapshots accumulate. Showing 0% today would be
          a claim about yesterday that Slope cannot make.
        */}
        {/*
          Naming the limiting account only helps when there is more than one —
          with a single account it is obviously the limit, and saying so is
          noise dressed up as precision.
        */}
        {since && (
          <p className="mt-3 text-label text-text-muted">
            Tracking since {since}
            {window.perAccount.length > 1 && window.limitedBy
              ? ` · limited by ${window.limitedBy}`
              : ''}
          </p>
        )}

        <dl className="mt-5 grid grid-cols-2 gap-x-4 gap-y-3 border-t border-border pt-4">
          <div>
            <dt className="text-label text-text-muted">Assets</dt>
            <dd className="mt-0.5 text-body text-text">
              <Amount minor={netWorth.assets.minor} currency={netWorth.assets.currency} />
            </dd>
          </div>
          <div>
            <dt className="text-label text-text-muted">Liabilities</dt>
            <dd className="mt-0.5 text-body text-text">
              <Amount
                minor={netWorth.liabilities.minor}
                currency={netWorth.liabilities.currency}
              />
            </dd>
          </div>
        </dl>
      </section>

      <ul className="mt-4 overflow-hidden rounded-xl border border-border bg-card">
        {netWorth.entries.map((entry) => (
          <li
            key={entry.accountId}
            className="flex items-baseline justify-between gap-4 border-b border-border px-5 py-3 last:border-b-0"
          >
            <span className="min-w-0 truncate text-body text-text">{entry.name}</span>
            <Amount
              minor={entry.contribution.minor}
              currency={entry.contribution.currency}
              className={`shrink-0 text-body ${
                entry.role === 'liability' ? 'text-text-secondary' : 'text-text'
              }`}
            />
          </li>
        ))}
      </ul>

      {needsReview > 0 && (
        <section className="mt-4 rounded-xl border border-border bg-card px-5 py-4">
          <h2 className="text-body font-medium text-text">
            {needsReview} transaction{needsReview === 1 ? '' : 's'} need a category
          </h2>
          <p className="mt-1.5 text-body leading-relaxed text-text-secondary">
            Your bank did not say what these were, so Slope counts them as neither income nor
            spending. Guessing would move a cash-flow total on the strength of nothing.
          </p>
          <p className="mt-3 text-body">
            <Link href="/transactions?filter=uncategorized" className="text-brand underline underline-offset-4">
              Review them
            </Link>
          </p>
        </section>
      )}

      <p className="mt-5 px-1 text-label leading-relaxed text-text-muted">
        Net worth is assets minus liabilities, and equals the sum of the accounts above.
        The trajectory chart and period change arrive in Phase 3.
      </p>
    </>
  );
}
