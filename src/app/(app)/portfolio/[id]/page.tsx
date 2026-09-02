import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Amount } from '@/components/Amount';
import { ScreenHeading } from '@/components/Placeholder';
import { getPortfolio, allocationBucket } from '@/lib/portfolio/service';
import { parseRange } from '@/lib/networth/hero';
import { format } from '@/lib/money';

export const dynamic = 'force-dynamic';

/**
 * Per-account investment detail (spec §7).
 *
 * Performance, allocation and holdings for one account. The performance block
 * shows contributions and withdrawals as the distinct facts they are, and
 * shows a return only where one can be computed.
 */
export default async function PortfolioAccountPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ range?: string }>;
}) {
  const [{ id }, { range: rangeParam }] = await Promise.all([params, searchParams]);
  const view = await getPortfolio(parseRange(rangeParam));
  if (!view) notFound();

  const account = view.accounts.find((a) => a.id === id);
  if (!account) notFound();

  const holdings = view.holdings.filter((h) => h.accountId === id);
  const total = account.value;

  const buckets = new Map<string, bigint>();
  for (const holding of holdings) {
    if (!holding.value) continue;
    buckets.set(
      allocationBucket(holding.type),
      (buckets.get(allocationBucket(holding.type)) ?? 0n) + holding.value.minor,
    );
  }

  return (
    <>
      <p className="mb-4">
        <Link href="/portfolio" className="text-label text-text-muted">
          ← Portfolio
        </Link>
      </p>
      <ScreenHeading>{account.name}</ScreenHeading>

      <section className="rounded-xl border border-border bg-card px-5 py-6">
        <h2 className="text-label uppercase tracking-wider text-text-muted">
          {account.institutionName}
        </h2>
        <p data-money className="mt-2 text-hero font-semibold tracking-tight text-text">
          {total ? format(total) : '—'}
        </p>

        <dl className="mt-5 space-y-3 border-t border-border pt-4 text-body">
          <div className="flex items-baseline justify-between gap-4">
            <dt className="text-text-muted">Contributed</dt>
            <dd className="text-text">
              <Amount minor={account.contributions.minor} currency={view.currency} />
            </dd>
          </div>
          <div className="flex items-baseline justify-between gap-4">
            <dt className="text-text-muted">Withdrawn</dt>
            <dd className="text-text">
              <Amount
                minor={account.withdrawals.minor === 0n ? 0n : -account.withdrawals.minor}
                currency={view.currency}
              />
            </dd>
          </div>
          <div className="flex items-baseline justify-between gap-4">
            <dt className="text-text-muted">Investment return</dt>
            <dd className="text-text-muted">—</dd>
          </div>
        </dl>

        <p className="mt-4 text-label leading-relaxed text-text-muted">
          {account.flowsSince
            ? `Contributions are those Slope can see, from ${account.flowsSince} onward. ` +
              `Anything the account held before that is not in this figure, which is why ` +
              `value minus contributions is not a return.`
            : 'No contribution history is available for this account.'}
        </p>
      </section>

      {buckets.size > 0 && (
        <section className="mt-4 overflow-hidden rounded-xl border border-border bg-card">
          <header className="border-b border-border px-5 py-4">
            <h2 className="text-body font-medium text-text">Allocation</h2>
          </header>
          <ul>
            {[...buckets.entries()]
              .sort((a, b) => (b[1] > a[1] ? 1 : -1))
              .map(([bucket, minor]) => (
                <li
                  key={bucket}
                  className="flex items-baseline justify-between gap-4 border-b border-border px-5 py-3 last:border-b-0"
                >
                  <span className="text-body text-text">{bucket}</span>
                  <span className="shrink-0 text-right">
                    <Amount
                      minor={minor}
                      currency={view.currency}
                      className="block text-body text-text"
                    />
                    <span data-money className="mt-0.5 block text-label text-text-muted">
                      {total && total.minor !== 0n
                        ? `${((Number(minor) / Number(total.minor)) * 100).toFixed(1)}%`
                        : ''}
                    </span>
                  </span>
                </li>
              ))}
          </ul>
        </section>
      )}

      <section className="mt-4 overflow-hidden rounded-xl border border-border bg-card">
        <header className="border-b border-border px-5 py-4">
          <h2 className="text-body font-medium text-text">
            {holdings.length} holding{holdings.length === 1 ? '' : 's'}
          </h2>
        </header>
        <ul>
          {holdings
            .slice()
            .sort((a, b) => Number((b.value?.minor ?? 0n) - (a.value?.minor ?? 0n)))
            .map((holding) => (
              <li
                key={holding.id}
                className="flex items-baseline justify-between gap-4 border-b border-border px-5 py-3 last:border-b-0"
              >
                <span className="min-w-0">
                  <span className="block truncate text-body text-text">
                    {holding.ticker ?? holding.name ?? 'Unknown security'}
                  </span>
                  <span className="mt-0.5 block truncate text-label text-text-muted">
                    <span data-money>{trimQuantity(holding.quantity)}</span>
                    {holding.type ? ` · ${holding.type}` : ''}
                  </span>
                </span>
                <span className="shrink-0 text-right">
                  <Amount
                    minor={holding.value?.minor ?? null}
                    currency={view.currency}
                    className="block text-body text-text"
                  />
                  {total && total.minor !== 0n && holding.value && (
                    <span data-money className="mt-0.5 block text-label text-text-muted">
                      {((Number(holding.value.minor) / Number(total.minor)) * 100).toFixed(1)}%
                    </span>
                  )}
                </span>
              </li>
            ))}
        </ul>
      </section>
    </>
  );
}

function trimQuantity(quantity: string): string {
  return quantity.includes('.') ? quantity.replace(/0+$/, '').replace(/\.$/, '') : quantity;
}
