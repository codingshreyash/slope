import { notFound } from 'next/navigation';
import { BackLink } from '@/components/BackLink';
import { LineChart } from '@/components/LineChart';
import { RangeTabs } from '@/components/RangeTabs';
import { SectionHeader } from '@/components/Row';
import { PortfolioLedger, ReturnBars, ValueLegend } from '@/components/PortfolioParts';
import { getPortfolio } from '@/lib/portfolio/service';
import { getSyncStatus } from '@/lib/insights';
import { parseRange } from '@/lib/networth/hero';
import { format } from '@/lib/money';
import { formatAgo, formatDay, formatPercent } from '@/lib/format';

export const dynamic = 'force-dynamic';

/**
 * One investment account: its value, what the market did to it, and what it
 * holds. The return is the portfolio's own calculation scoped to this account,
 * not a second implementation of it.
 */
export default async function PortfolioAccountPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ range?: string }>;
}) {
  const [{ id }, { range: rangeParam }] = await Promise.all([params, searchParams]);
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();

  const [view, sync] = await Promise.all([
    getPortfolio(parseRange(rangeParam), { accountId: id }),
    getSyncStatus(),
  ]);
  const account = view?.accounts[0];
  if (!view || !account) notFound();

  const { currency, today } = view;
  const total = view.totalValue?.minor ?? 0n;
  const holdings = [...view.holdings].sort((a, b) => Number((b.value?.minor ?? 0n) - (a.value?.minor ?? 0n)));
  const since = view.opening ? formatDay(view.opening.date, today) : null;
  const twr = view.timeWeighted.status === 'ok' ? view.timeWeighted.rate : null;

  return (
    <>
      <header className="flex items-center justify-between pt-[calc(var(--safe-top)+7px)]">
        <BackLink href="/portfolio">Portfolio</BackLink>
        <span className="text-secondary text-text-muted">
          {account.institutionName}
          {sync.lastSynced && ` · synced ${formatAgo(sync.lastSynced)}`}
        </span>
      </header>

      <section className="pt-[22px]">
        <span className="text-body text-text-secondary">
          {account.name}
          {account.mask && ` ···${account.mask}`}
        </span>
        <h1 data-money className="mt-1 text-hero font-semibold tracking-[-0.03em]">
          {view.totalValue ? format(view.totalValue, { compactCents: true }) : '—'}
        </h1>
        <p className="mt-1.5 text-body text-text-secondary">
          {view.gain ? (
            <>
              <span
                data-money
                className={`font-medium ${view.gain.minor >= 0n ? 'text-positive' : 'text-negative'}`}
              >
                {format(view.gain, { signed: true, compactCents: true })}
              </span>
              {twr !== null && ` · ${formatPercent(twr, { signed: true })}`} from the market
              {since && ` since ${since}`}
            </>
          ) : (
            view.balanceUnavailable ?? view.performanceUnavailable ?? 'Return appears after a second day of values'
          )}
        </p>
      </section>

      {view.series.length >= 2 && (
        <div className="mt-[22px]">
          <LineChart
            points={view.series}
            contributions={view.contributionSeries}
            currency={currency}
            today={today}
            height={150}
            label={`${account.name} value`}
          />
        </div>
      )}
      <div className="mt-2 flex items-center justify-between gap-3">
        <RangeTabs
          ranges={view.selectableRanges}
          current={view.range}
          basePath={`/portfolio/${id}`}
          className="-ml-1.5"
        />
        {view.contributionSeries.length > 0 && <ValueLegend />}
      </div>

      <section className="mt-7">
        <PortfolioLedger view={view} />
        {twr !== null && (
          <p className="mt-2.5 text-secondary leading-normal text-text-muted">
            {formatPercent(twr, { signed: true })} with deposits and withdrawals taken out
            {'rate' in view.benchmark && (
              <>, against the S&amp;P 500 at {formatPercent(view.benchmark.rate, { signed: true })} over the same days</>
            )}
            .
          </p>
        )}
      </section>

      {twr !== null && (
        <section className="mt-7 md:hidden">
          <SectionHeader className="mb-3">Against the S&amp;P 500, same period</SectionHeader>
          <ReturnBars view={view} rate={twr} />
        </section>
      )}

      <section className="mt-7">
        <SectionHeader
          className="mb-2"
          aside={
            <span className="text-small text-text-muted">
              {holdings.length} position{holdings.length === 1 ? '' : 's'}
            </span>
          }
        >
          Holdings
        </SectionHeader>
        {holdings.length === 0 && (
          <p className="text-secondary text-text-muted">No holdings available from this connection yet.</p>
        )}
        <div className="[&>:last-child]:border-b [&>:last-child]:border-hairline">
          {holdings.map((holding) => {
            const fraction =
              holding.value?.currency === currency && total !== 0n ? Number((holding.value.minor * 10_000n) / total) / 10_000 : null;
            return (
              <div key={holding.id} className="flex flex-col gap-1.5 border-t border-hairline py-3">
                <div className="flex items-baseline justify-between gap-3">
                  <span className="truncate text-body font-medium">
                    {holding.ticker ?? holding.name ?? 'Unknown security'}
                  </span>
                  <span data-money className="shrink-0 text-body">
                    {holding.value ? format(holding.value, { compactCents: true }) : '—'}
                  </span>
                </div>
                <div className="flex items-baseline justify-between gap-3 text-secondary text-text-muted">
                  <span className="truncate">
                    {holding.ticker && holding.name ? `${holding.name} · ` : ''}
                    <span data-money>{trimQuantity(holding.quantity)} sh</span>
                  </span>
                  <span data-money className="shrink-0">
                    {fraction !== null ? formatPercent(fraction) : '—'}
                  </span>
                </div>
                {/*
                  The share of the account, as a line rather than a figure
                  repeated: two holdings at 86% and 14% are a different shape
                  from ten at 10% each, and that shape is the point.
                */}
                {fraction !== null && <span aria-hidden className="mt-0.5 block h-[3px] rounded-bar bg-control">
                  <span
                    className="block h-full rounded-bar bg-accent"
                    style={{ width: `${Math.max(fraction * 100, 1)}%` }}
                  />
                </span>}
              </div>
            );
          })}
        </div>
      </section>
    </>
  );
}

function trimQuantity(quantity: string): string {
  return quantity.includes('.') ? quantity.replace(/0+$/, '').replace(/\.$/, '') : quantity;
}
