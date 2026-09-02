import Link from 'next/link';
import { Amount } from '@/components/Amount';
import { Placeholder, ScreenHeading } from '@/components/Placeholder';
import { getPortfolio } from '@/lib/portfolio/service';
import { parseRange } from '@/lib/networth/hero';
import { RANGE_KEYS } from '@/lib/networth/series';
import { format } from '@/lib/money';

export const dynamic = 'force-dynamic';

/**
 * Portfolio (spec §7).
 *
 * Simple at the top, detail below. The headline is what the accounts are
 * worth; a return appears only when both ends of the period have a recorded
 * value, because the alternative — comparing today's balance against total
 * contributions — reports deposits as performance, which spec §7 forbids
 * explicitly.
 */
export default async function PortfolioPage({
  searchParams,
}: {
  searchParams: Promise<{ range?: string }>;
}) {
  const { range: rangeParam } = await searchParams;
  const range = parseRange(rangeParam);
  const view = await getPortfolio(range);

  if (!view) {
    return (
      <>
        <ScreenHeading>Portfolio</ScreenHeading>
        <Placeholder
          title="No holdings"
          body="Connect a brokerage or retirement account, then sync. Returns need contribution history to be honest about performance."
        />
      </>
    );
  }

  const net = view.contributions.minor + view.withdrawals.minor;

  return (
    <>
      <ScreenHeading>Portfolio</ScreenHeading>

      <section className="rounded-xl border border-border bg-card px-5 py-6">
        <h2 className="text-label uppercase tracking-wider text-text-muted">Value</h2>
        <p data-money className="mt-2 text-hero font-semibold tracking-tight text-text">
          {format(view.totalValue)}
        </p>

        {view.personal.status === 'ok' ? (
          <p className="mt-2 text-label">
            <span className={view.personal.rate >= 0 ? 'text-positive' : 'text-negative'}>
              {(view.personal.rate * 100).toFixed(2)}% your return
            </span>
            <span className="text-text-muted"> · money-weighted</span>
          </p>
        ) : (
          <p className="mt-2 text-label text-text-muted">Return not available for this period</p>
        )}

        <dl className="mt-5 space-y-3 border-t border-border pt-4 text-body">
          <div className="flex items-baseline justify-between gap-4">
            <dt className="text-text-muted">You</dt>
            <dd className="text-text">
              {view.timeWeighted.status === 'ok'
                ? `${(view.timeWeighted.rate * 100).toFixed(2)}%`
                : '—'}
            </dd>
          </div>
          <div className="flex items-baseline justify-between gap-4">
            <dt className="text-text-muted">{view.benchmark.label}</dt>
            <dd className="text-text">
              {'rate' in view.benchmark ? `${(view.benchmark.rate * 100).toFixed(2)}%` : '—'}
            </dd>
          </div>
        </dl>

        <nav className="mt-4 flex gap-1" aria-label="Time range">
          {RANGE_KEYS.filter((k) => k !== '6M').map((key) => (
            <Link
              key={key}
              href={`/portfolio?range=${key}`}
              aria-current={key === view.range ? 'page' : undefined}
              className={`flex-1 rounded-md px-2 py-1.5 text-center text-label font-medium transition-colors ${
                key === view.range
                  ? 'bg-card-active text-text'
                  : 'text-text-muted active:text-text-secondary'
              }`}
            >
              {key}
            </Link>
          ))}
        </nav>
      </section>

      {view.returnBlocked && (
        <section className="mt-4 rounded-xl border border-border bg-card px-5 py-4">
          <h2 className="text-body font-medium text-text">Why there is no return figure</h2>
          <p className="mt-2 text-body leading-relaxed text-text-secondary">
            {view.returnBlocked}
          </p>
          <p className="mt-2 text-body leading-relaxed text-text-secondary">
            Slope will not divide today’s value by what you put in and call the difference
            performance — that counts an account you already held, and every deposit, as gains.
          </p>
        </section>
      )}

      <section className="mt-4 rounded-xl border border-border bg-card px-5 py-5">
        <h2 className="text-body font-medium text-text">Contributions and withdrawals</h2>
        <dl className="mt-3 space-y-3 text-body">
          <div className="flex items-baseline justify-between gap-4">
            <dt className="text-text-muted">Contributed</dt>
            <dd className="text-text">
              <Amount minor={view.contributions.minor} currency={view.currency} />
            </dd>
          </div>
          <div className="flex items-baseline justify-between gap-4">
            <dt className="text-text-muted">Withdrawn</dt>
            <dd className="text-text">
              <Amount
                minor={view.withdrawals.minor === 0n ? 0n : -view.withdrawals.minor}
                currency={view.currency}
              />
            </dd>
          </div>
          <div className="flex items-baseline justify-between gap-4 border-t border-border pt-3">
            <dt className="text-text-muted">Net added</dt>
            <dd className="text-text">
              <Amount minor={net} currency={view.currency} />
            </dd>
          </div>
        </dl>
        <p className="mt-3 text-label leading-relaxed text-text-muted">
          Money you moved in and out — never performance. Buys, sells, dividends and fees are
          the account doing its job and are excluded.
        </p>
      </section>

      <section className="mt-4 overflow-hidden rounded-xl border border-border bg-card">
        <header className="border-b border-border px-5 py-4">
          <h2 className="text-body font-medium text-text">Allocation</h2>
        </header>
        <ul>
          {view.allocation.map((slice) => (
            <li
              key={slice.bucket}
              className="flex items-baseline justify-between gap-4 border-b border-border px-5 py-3 last:border-b-0"
            >
              <span className="text-body text-text">{slice.bucket}</span>
              <span className="shrink-0 text-right">
                <Amount
                  minor={slice.value.minor}
                  currency={slice.value.currency}
                  className="block text-body text-text"
                />
                <span data-money className="mt-0.5 block text-label text-text-muted">
                  {(slice.fraction * 100).toFixed(1)}%
                </span>
              </span>
            </li>
          ))}
        </ul>
        <p className="border-t border-border px-5 py-3 text-label leading-relaxed text-text-muted">
          Grouped by security type. Your institutions do not report whether an equity is
          domestic or international, so Slope does not split them that way.
        </p>
      </section>

      <section className="mt-4 overflow-hidden rounded-xl border border-border bg-card">
        <header className="border-b border-border px-5 py-4">
          <h2 className="text-body font-medium text-text">Accounts</h2>
        </header>
        <ul>
          {view.accounts.map((account) => (
            <li key={account.id}>
              <Link
                href={`/portfolio/${account.id}`}
                className="flex items-baseline justify-between gap-4 border-b border-border px-5 py-3 transition-colors last:border-b-0 active:bg-card-active"
              >
                <span className="min-w-0">
                  <span className="block truncate text-body text-text">{account.name}</span>
                  <span className="mt-0.5 block truncate text-label text-text-muted">
                    {account.institutionName}
                  </span>
                </span>
                <Amount
                  minor={account.value?.minor ?? null}
                  currency={view.currency}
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
