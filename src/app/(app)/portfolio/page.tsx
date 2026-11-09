import Link from 'next/link';
import { ConnectButton } from '@/components/ConnectButton';
import { LineChart } from '@/components/LineChart';
import { RangeTabs } from '@/components/RangeTabs';
import { CompositionBar, Swatch } from '@/components/CompositionBar';
import { SectionHeader } from '@/components/Row';
import { PortfolioLedger, ReturnBars, ValueLegend } from '@/components/PortfolioParts';
import { getPortfolio } from '@/lib/portfolio/service';
import { getSyncStatus } from '@/lib/insights';
import { parseRange } from '@/lib/networth/hero';
import { format, type Money } from '@/lib/money';
import { formatAgo, formatDay, formatPercent } from '@/lib/format';

export const dynamic = 'force-dynamic';

/**
 * Portfolio.
 *
 * The question is "how are my investments doing", and the one number that
 * answers it honestly is what the market did — value change with every dollar
 * the owner put in or took out removed. It is the line under the headline, the
 * dashed line under the chart, and the ledger below, which sums exactly, so a
 * deposit visibly cannot pass for a gain.
 */
export default async function PortfolioPage({
  searchParams,
}: {
  searchParams: Promise<{ range?: string }>;
}) {
  const { range: rangeParam } = await searchParams;
  const [view, sync] = await Promise.all([getPortfolio(parseRange(rangeParam)), getSyncStatus()]);

  if (!view) {
    return (
      <div className="flex min-h-[70dvh] flex-col justify-center">
        <h1 className="text-large font-semibold tracking-tight text-text">No investments yet</h1>
        <p className="mt-2 max-w-sm text-body leading-relaxed text-text-secondary">
          Connect a brokerage or retirement account to see what it is worth and how it is doing.
        </p>
        <div className="mt-6 max-w-sm">
          <ConnectButton label="Connect an account" />
        </div>
      </div>
    );
  }

  /*
   * Per-account return runs the same scoped computation the account's own
   * screen does, rather than a second, simpler one here — two ways of working
   * out a return are two chances to disagree, and a portfolio page whose rows
   * do not match the screens they link to is worse than one without the
   * column. It is N extra passes for N investment accounts, which at personal
   * scale is two or three, on a screen nobody loads in a loop.
   */
  const scoped = new Map(
    (
      await Promise.all(
        view.accounts.map(async (a) => [a.id, await getPortfolio(view.range, { accountId: a.id })] as const),
      )
    ).filter((entry): entry is [string, NonNullable<Awaited<ReturnType<typeof getPortfolio>>>] => entry[1] !== null),
  );

  const { currency, today } = view;
  const m = (value: Money | bigint) =>
    format(typeof value === 'bigint' ? { minor: value, currency } : value, { compactCents: true });
  const since = view.opening ? formatDay(view.opening.date, today) : null;
  const twr = view.timeWeighted.status === 'ok' ? view.timeWeighted.rate : null;

  const change = view.gain ? (
    <>
      <span data-money className={`font-medium ${view.gain.minor >= 0n ? 'text-positive' : 'text-negative'}`}>
        {format(view.gain, { signed: true, compactCents: true })}
      </span>
      {twr !== null && ` · ${formatPercent(twr, { signed: true })}`} from the market
      {since && ` since ${since}`}
    </>
  ) : (
    'Return appears after a second day of values'
  );

  const chart = (phone: boolean) =>
    view.series.length >= 2 ? (
      <LineChart
        points={view.series}
        contributions={view.contributionSeries}
        currency={currency}
        today={today}
        height={phone ? 150 : 250}
        density={phone ? 'compact' : 'full'}
        extremes={!phone}
        label="Portfolio value"
      />
    ) : null;

  const allocation = (
    <>
      <CompositionBar
        segments={view.allocation.map((slice) => ({
          key: slice.bucket,
          label: slice.bucket,
          weight: slice.fraction,
        }))}
      />
      <div className="mt-2.5 grid grid-cols-2 gap-x-6 md:grid-cols-1">
        {view.allocation.map((slice, i) => (
          <div
            key={slice.bucket}
            className="grid grid-cols-[1fr_auto] items-baseline gap-2 border-t border-hairline py-2 text-compact md:grid-cols-[1fr_56px_80px] md:gap-0"
          >
            <span className="inline-flex min-w-0 items-center gap-2">
              <Swatch index={i} />
              <span className="truncate">{slice.bucket}</span>
            </span>
            <span className="text-right">{formatPercent(slice.fraction)}</span>
            {/* The cash figure only fits where the column is its own row. */}
            <span data-money className="hidden text-right text-text-muted md:block">
              {m(slice.value)}
            </span>
          </div>
        ))}
      </div>
    </>
  );

  const blocked = view.returnBlocked && (
    <p className="text-small leading-normal text-text-muted">
      A return needs a recorded value at both ends of the period. Slope records one every day, and
      cannot work out what the accounts were worth before it first saw them.{' '}
      <Link href="/net-worth" className="text-accent">
        About history
      </Link>
    </p>
  );

  return (
    <>
      {/* ---------------------------------------------------------------- phone */}
      <div className="md:hidden">
        <header className="flex items-center justify-between pt-[calc(var(--safe-top)+11px)]">
          <h1 className="text-title font-semibold tracking-[-0.01em]">Portfolio</h1>
          <span className="text-secondary text-text-muted">
            {sync.lastSynced ? `Prices ${formatAgo(sync.lastSynced)}` : 'No prices yet'}
          </span>
        </header>

        <section className="pt-[22px]">
          <h2 data-money className="text-hero font-semibold tracking-[-0.03em]">
            {m(view.totalValue)}
          </h2>
          <p className="mt-1.5 text-body text-text-secondary">{change}</p>
        </section>

        <div className="mt-[22px]">{chart(true)}</div>
        <div className="mt-2 flex items-center justify-between gap-3">
          <RangeTabs ranges={view.selectableRanges} current={view.range} basePath="/portfolio" className="-ml-1.5" />
          {view.contributionSeries.length > 0 && <ValueLegend />}
        </div>

        <section className="mt-7">
          <SectionHeader className="mb-2">How you got here</SectionHeader>
          <PortfolioLedger view={view} />
        </section>

        {twr !== null && (
          <section className="mt-7">
            <SectionHeader className="mb-3">Against the S&amp;P 500, same period</SectionHeader>
            <ReturnBars view={view} rate={twr} note={false} />
            <p className="mt-3 text-secondary leading-normal text-text-muted">
              Deposits and withdrawals taken out, so this compares the investments, not the timing.
            </p>
          </section>
        )}

        {view.allocation.length > 0 && (
          <section className="mt-7">
            <SectionHeader className="mb-2.5">Allocation</SectionHeader>
            {allocation}
          </section>
        )}

        {view.accounts.length > 0 && (
          <section className="mt-6">
            <SectionHeader className="mb-2">Accounts</SectionHeader>
            <div className="[&>:last-child]:border-b [&>:last-child]:border-hairline">
              {view.accounts.map((account) => (
                <Link
                  key={account.id}
                  href={`/portfolio/${account.id}`}
                  className="flex items-baseline justify-between gap-3 border-t border-hairline py-3 text-text"
                >
                  <span className="flex min-w-0 flex-col gap-0.5">
                    <span className="truncate text-body">{account.name}</span>
                    <span className="truncate text-secondary text-text-muted">
                      {account.institutionName}
                      {account.mask && ` ···${account.mask}`}
                      {(() => {
                        const tickers = view.holdings
                          .filter((h) => h.accountId === account.id && h.ticker)
                          .map((h) => h.ticker as string);
                        return tickers.length > 0 ? ` · ${tickers.slice(0, 3).join(', ')}` : '';
                      })()}
                    </span>
                  </span>
                  <span className="flex shrink-0 flex-col items-end gap-0.5">
                    <span data-money className="text-body">
                      {account.value ? m(account.value) : '—'}
                    </span>
                    {(() => {
                      const own = scoped.get(account.id);
                      const rate = own?.timeWeighted.status === 'ok' ? own.timeWeighted.rate : null;
                      return rate === null ? null : (
                        <span
                          data-money
                          className={`text-secondary ${rate >= 0 ? 'text-positive' : 'text-negative'}`}
                        >
                          {formatPercent(rate, { signed: true })}
                        </span>
                      );
                    })()}
                  </span>
                </Link>
              ))}
            </div>
          </section>
        )}

        {blocked && <div className="mt-5">{blocked}</div>}
      </div>

      {/* --------------------------------------------------------------- laptop */}
      <div className="hidden md:block">
        <header className="flex flex-wrap items-end justify-between gap-6">
          <div>
            <span className="text-secondary text-text-muted">
              Portfolio · {sync.lastSynced ? `prices ${formatAgo(sync.lastSynced)}` : 'no prices yet'}
            </span>
            <div className="mt-2 flex items-baseline gap-4">
              <span data-money className="text-hero-lg font-semibold leading-none tracking-[-0.03em]">
                {m(view.totalValue)}
              </span>
              <span className="text-body text-text-secondary">{change}</span>
            </div>
          </div>
          <div className="flex items-center gap-6">
            {view.contributionSeries.length > 0 && <ValueLegend wide />}
            <RangeTabs ranges={view.selectableRanges} current={view.range} basePath="/portfolio" />
          </div>
        </header>

        <div className="mt-7">{chart(false)}</div>

        <div className="mt-10 grid grid-cols-3 border-t border-hairline pt-6">
          <section className="min-w-0 pr-8">
            <h2 className="mb-2.5 text-body font-semibold">How you got here</h2>
            <PortfolioLedger view={view} compact />
          </section>
          <section className="min-w-0 border-l border-hairline px-8">
            <h2 className="text-body font-semibold">Against the S&amp;P 500</h2>
            {twr !== null ? (
              <div className="mt-4">
                <ReturnBars view={view} rate={twr} compact />
              </div>
            ) : (
              <p className="mt-4 text-secondary text-text-muted">
                A return needs a recorded value at both ends of the period.
              </p>
            )}
          </section>
          <section className="min-w-0 border-l border-hairline pl-8">
            <h2 className="mb-4 text-body font-semibold">Allocation</h2>
            {allocation}
          </section>
        </div>

        {view.accounts.length > 0 && (
          <section className="mt-10">
            <div className="flex items-baseline justify-between">
              <h2 className="text-body font-semibold">Accounts</h2>
              <Link href="/accounts" className="text-secondary font-medium text-accent">
                Manage connections
              </Link>
            </div>
            <div className="mt-2.5 grid grid-cols-[1.4fr_1fr_1fr_1fr_1fr] border-t border-hairline py-2 text-small text-text-muted">
              <span>Account</span>
              <span className="text-right">Value</span>
              <span className="text-right">Put in{since ? ` since ${since}` : ''}</span>
              <span className="text-right">Market</span>
              <span className="text-right">Return</span>
            </div>
            <div className="[&>:last-child]:border-b [&>:last-child]:border-hairline">
              {view.accounts.map((account) => {
                const added = account.contributions.minor + account.withdrawals.minor;
                const own = scoped.get(account.id);
                const gain = own?.gain ?? null;
                const rate = own?.timeWeighted.status === 'ok' ? own.timeWeighted.rate : null;
                return (
                  <Link
                    key={account.id}
                    href={`/portfolio/${account.id}`}
                    className="grid grid-cols-[1.4fr_1fr_1fr_1fr_1fr] border-t border-hairline py-3 text-compact text-text"
                  >
                    <span className="flex min-w-0 flex-col gap-0.5">
                      <span className="truncate">{account.name}</span>
                      <span className="truncate text-small text-text-muted">
                        {account.institutionName}
                        {account.mask && ` ···${account.mask}`}
                      </span>
                    </span>
                    <span data-money className="text-right">
                      {account.value ? m(account.value) : '—'}
                    </span>
                    <span data-money className="text-right text-text-secondary">
                      {format({ minor: added, currency }, { signed: true, compactCents: true })}
                    </span>
                    <span
                      data-money
                      className={`text-right ${gain ? (gain.minor >= 0n ? 'text-positive' : 'text-negative') : 'text-text-muted'}`}
                    >
                      {gain ? format(gain, { signed: true, compactCents: true }) : '—'}
                    </span>
                    <span className={`text-right ${rate === null ? 'text-text-muted' : ''}`}>
                      {rate === null ? '—' : formatPercent(rate, { signed: true })}
                    </span>
                  </Link>
                );
              })}
            </div>
          </section>
        )}

        {blocked && <div className="mt-6 max-w-[620px]">{blocked}</div>}
      </div>
    </>
  );
}
