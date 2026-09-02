import Link from 'next/link';
import { eq, sql } from 'drizzle-orm';
import { db } from '@/db';
import { accounts, categories, investmentHoldings, transactions } from '@/db/schema';
import { Amount } from '@/components/Amount';
import { NetWorthHero } from '@/components/NetWorthHero';
import { Placeholder, ScreenHeading } from '@/components/Placeholder';
import { buildHero, parseRange } from '@/lib/networth/hero';
import { getCashFlow } from '@/lib/cashflow/service';

export const dynamic = 'force-dynamic';

/**
 * Home (spec §5).
 *
 * The net-worth hero, then cards for the questions Slope answers next. Each
 * card shows only what Slope can currently stand behind: the portfolio total
 * is real, its return is not computed yet and is not implied.
 */
export default async function HomePage({
  searchParams,
}: {
  searchParams: Promise<{ range?: string }>;
}) {
  const { range: rangeParam } = await searchParams;
  const range = parseRange(rangeParam);

  const result = await buildHero(range, '/', true);

  if ('unavailable' in result) {
    return (
      <>
        <ScreenHeading>Home</ScreenHeading>
        <Placeholder
          title={result.unavailable.accounts.length === 0 ? 'No accounts connected' : 'Net worth unavailable'}
          body={
            result.unavailable.accounts.length === 0
              ? 'Net worth appears once an institution is linked. Slope will not show a number it cannot derive from real account data.'
              : `${result.unavailable.reason} Affected: ${result.unavailable.accounts.join(', ')}.`
          }
        />
      </>
    );
  }

  const [portfolio] = await db
    .select({
      total: sql<string | null>`sum(${investmentHoldings.institutionValue})`,
      currency: sql<string | null>`min(${investmentHoldings.currency})`,
      positions: sql<number>`count(*)::int`,
    })
    .from(investmentHoldings);

  const [needsReview] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(transactions)
    .innerJoin(categories, eq(categories.id, transactions.categoryId))
    .where(eq(categories.kind, 'uncategorized'));

  const [accountCount] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(accounts);

  const cashFlow = await getCashFlow();

  return (
    <>
      <ScreenHeading>Home</ScreenHeading>

      <NetWorthHero {...result.hero} />

      <div className="mt-4 space-y-4">
        {portfolio?.positions > 0 && portfolio.total && portfolio.currency && (
          <Link
            href="/portfolio"
            className="block rounded-xl border border-border bg-card px-5 py-4 transition-colors active:bg-card-active"
          >
            <h2 className="text-label uppercase tracking-wider text-text-muted">Portfolio</h2>
            <p className="mt-1.5">
              <Amount
                minor={BigInt(portfolio.total)}
                currency={portfolio.currency}
                className="text-metric font-semibold tracking-tight text-text"
              />
            </p>
            <p className="mt-1 text-label text-text-muted">
              {portfolio.positions} position{portfolio.positions === 1 ? '' : 's'} · return and
              benchmark arrive in Phase 5
            </p>
          </Link>
        )}

        {cashFlow?.current && (
          <Link
            href="/cash-flow"
            className="block rounded-xl border border-border bg-card px-5 py-4 transition-colors active:bg-card-active"
          >
            <h2 className="text-label uppercase tracking-wider text-text-muted">
              {new Date(`${cashFlow.currentMonth}-01T00:00:00Z`).toLocaleDateString('en-US', {
                month: 'long',
                timeZone: 'UTC',
              })}{' '}
              cash flow
            </h2>
            <p className="mt-1.5">
              <Amount
                minor={cashFlow.current.net.minor}
                currency={cashFlow.currency}
                signed
                className="text-metric font-semibold tracking-tight text-text"
              />
            </p>
            <p className="mt-1 text-label text-text-muted">
              <Amount minor={cashFlow.current.income.minor} currency={cashFlow.currency} /> in ·{' '}
              <Amount minor={cashFlow.current.spending.minor} currency={cashFlow.currency} /> out
            </p>
          </Link>
        )}

        {needsReview.n > 0 && (
          <section className="rounded-xl border border-border bg-card px-5 py-4">
            <h2 className="text-body font-medium text-text">
              {needsReview.n} transaction{needsReview.n === 1 ? '' : 's'} need a category
            </h2>
            <p className="mt-1.5 text-body leading-relaxed text-text-secondary">
              Your bank did not say what these were, so Slope counts them as neither income nor
              spending. Guessing would move a cash-flow total on the strength of nothing.
            </p>
            <p className="mt-3 text-body">
              <Link
                href="/transactions?filter=uncategorized"
                className="text-brand underline underline-offset-4"
              >
                Review them
              </Link>
            </p>
          </section>
        )}
      </div>

      <p className="mt-5 px-1 text-label leading-relaxed text-text-muted">
        {accountCount.n} account{accountCount.n === 1 ? '' : 's'} connected. Net worth is assets
        minus liabilities and reconciles exactly with the breakdown.
      </p>
    </>
  );
}
