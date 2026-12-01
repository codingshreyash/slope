import Link from 'next/link';
import { ConnectButton } from '@/components/ConnectButton';
import { LineChart } from '@/components/LineChart';
import { PasskeyPrompt } from '@/components/PasskeyPrompt';
import { RangeTabs } from '@/components/RangeTabs';
import { Row, RowGroup } from '@/components/Row';
import { InOutBars } from '@/components/InOutBars';
import { CompositionBar } from '@/components/CompositionBar';
import { buildHero, parseRange } from '@/lib/networth/hero';
import { getCashFlow } from '@/lib/cashflow/service';
import { getPortfolio } from '@/lib/portfolio/service';
import { listSubscriptions } from '@/lib/subscriptions/service';
import { getInsights, getSyncStatus, reviewCount, type Insight } from '@/lib/insights';
import { format, subtract } from '@/lib/money';
import {
  formatAgo,
  formatDay,
  formatMonthName,
  formatPercent,
  formatWeekdayDay,
  formatWeekdayDayLong,
} from '@/lib/format';

export const dynamic = 'force-dynamic';

/**
 * Home: where am I, what changed, where am I heading, and is anything waiting
 * on me.
 *
 * Net worth is the subject, so it is not boxed in with everything else. Below
 * it sits the one raised surface on the screen — the queue of things that need
 * a decision, usually empty — and then one hairline row each for the month,
 * the portfolio and subscriptions, each a door to its own screen.
 *
 * The laptop layout is a different composition, not this one stretched: the
 * chart takes the full width and the three answers sit side by side in
 * hairline-divided columns.
 */
export default async function HomePage({
  searchParams,
}: {
  searchParams: Promise<{ range?: string }>;
}) {
  const { range: rangeParam } = await searchParams;
  const result = await buildHero(parseRange(rangeParam), '/', true);

  if ('unavailable' in result) {
    const none = result.unavailable.accounts.length === 0;
    return (
      <div className="flex min-h-[70dvh] flex-col justify-center">
        <h1 className="text-large font-semibold tracking-tight text-text">
          {none ? 'Connect your first account' : 'Net worth is unavailable'}
        </h1>
        <p className="mt-2 max-w-sm text-body leading-relaxed text-text-secondary">
          {none
            ? 'Slope reads balances and transactions from your bank and brokerage. It cannot move money.'
            : `${result.unavailable.reason} ${result.unavailable.accounts.join(', ')}.`}
        </p>
        <div className="mt-6 max-w-sm">
          {none ? (
            <ConnectButton label="Connect an account" />
          ) : (
            <Link href="/accounts" className="text-body font-medium text-accent">
              Go to accounts
            </Link>
          )}
        </div>
      </div>
    );
  }

  const { hero } = result;
  const [cashFlow, portfolio, subscriptions, sync] = await Promise.all([
    getCashFlow(),
    // The same window as the hero, so both lines describe one period.
    getPortfolio(hero.range),
    listSubscriptions(),
    getSyncStatus(),
  ]);
  const insights = await getInsights({ today: hero.today, cashFlow, subscriptions });
  const review = reviewCount(insights);

  const active = subscriptions.filter((s) => s.status === 'active');
  const monthlySubs = active.reduce((acc, s) => acc + s.monthly, 0n);
  const nextSub = active
    .filter((s) => s.nextExpectedDate)
    .sort((a, b) => (a.nextExpectedDate as string).localeCompare(b.nextExpectedDate as string))[0];

  const repriced = active
    .filter((s) => s.previousAmount !== null && s.priceChangedAt)
    .sort((a, b) => (b.priceChangedAt as string).localeCompare(a.priceChangedAt as string))
    .map((s) => ({ merchant: s.merchant, rose: s.expectedAmount > (s.previousAmount as bigint) }))[0];

  const since = hero.coveredFrom ? formatDay(hero.coveredFrom, hero.today) : null;
  const updated = sync.lastSynced ? `updated ${formatAgo(sync.lastSynced)}` : 'not updated yet';
  const projection = cashFlow?.projection.status === 'ok' ? cashFlow.projection : null;
  const remainder =
    projection && cashFlow?.current
      ? subtract(projection.projected, cashFlow.current.spending)
      : null;

  /** "+$48,566 · +26.2% since Apr 25" — the line under any hero figure. */
  const change =
    hero.changeAbsolute !== null ? (
      <>
        <span
          data-money
          className={`font-medium ${BigInt(hero.changeAbsolute) >= 0n ? 'text-positive' : 'text-negative'}`}
        >
          {format({ minor: BigInt(hero.changeAbsolute), currency: hero.currency }, { signed: true, compactCents: true })}
        </span>
        {hero.changeFraction !== null && ` · ${formatPercent(hero.changeFraction, { signed: true })}`}
        {since && ` since ${since}`}
      </>
    ) : (
      'No change to show yet'
    );

  const chart = (phone: boolean) =>
    hero.points.length >= 2 ? (
      <LineChart
        points={hero.points}
        currency={hero.currency}
        today={hero.today}
        height={phone ? 150 : 260}
        density={phone ? 'compact' : 'full'}
        extremes={!phone}
        midline={!phone}
        label="Net worth"
      />
    ) : null;

  return (
    <>
      {/* ---------------------------------------------------------------- phone */}
      <div className="md:hidden">
        <header className="flex items-center justify-between pt-[calc(var(--safe-top)+11px)]">
          <span className="text-secondary text-text-muted">
            {formatWeekdayDay(hero.today, hero.today)} · {updated}
          </span>
          <Link
            href="/notifications"
            aria-label="Notifications"
            className="-mr-2.5 grid size-11 place-items-center text-text-secondary"
          >
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
              <path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" />
              <path d="M10.3 21a1.9 1.9 0 0 0 3.4 0" />
            </svg>
          </Link>
        </header>

        <section className="pt-[26px]">
          <Link href="/net-worth" className="inline-flex min-h-[44px] items-center gap-[3px] text-body text-text-secondary">
            Net worth
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
              <path d="M9 6l6 6-6 6" />
            </svg>
          </Link>
          <h1 data-money className="mt-1 text-hero font-semibold tracking-[-0.03em]">
            {format({ minor: BigInt(hero.netWorthMinor), currency: hero.currency }, { compactCents: true })}
          </h1>
          <p className="mt-1.5 text-body text-text-secondary">{change}</p>
        </section>

        <div className="mt-[22px]">{chart(true)}</div>
        <RangeTabs
          ranges={hero.selectableRanges}
          current={hero.range}
          basePath="/"
          className="mt-3"
        />

        <PasskeyPrompt className="mt-5" />

        {insights.length > 0 && (
          <section aria-label="Needs you" className="mt-7 overflow-hidden rounded-surface border border-hairline-soft bg-surface">
            <div className="flex items-center justify-between px-4 pb-2.5 pt-3.5">
              <h2 className="text-body font-semibold">Needs you</h2>
              {review > 0 && (
                <Link href="/transactions" className="inline-flex min-h-[44px] items-center text-secondary font-medium text-accent">
                  Review {review}
                </Link>
              )}
            </div>
            {insights
              .filter((i) => !i.wideOnly)
              .map((insight) => (
                <NeedsYouRow key={insight.key} insight={insight} raised />
              ))}
          </section>
        )}

        <section className="mt-[30px]">
          <RowGroup>
            {cashFlow?.current && (
              <Row
                href="/cash-flow"
                pad="lg"
                align="start"
                title={`${formatMonthName(cashFlow.currentMonth)} so far`}
                detail={
                  <>
                    {format(cashFlow.current.income, { compactCents: true })} in ·{' '}
                    {format(cashFlow.current.spending, { compactCents: true })} out
                    {projection && ` · on pace for ${format(projection.projected, { compactCents: true })}`}
                  </>
                }
                value={format(cashFlow.current.net, { compactCents: true, signed: true })}
                valueClassName={`text-row font-medium ${
                  cashFlow.current.net.minor >= 0n ? 'text-positive' : 'text-negative'
                }`}
              />
            )}
            {portfolio && (
              <Row
                href="/portfolio"
                pad="lg"
                align="start"
                title="Portfolio"
                detail={
                  portfolio.gain ? (
                    <>
                      {format(portfolio.gain, { signed: true, compactCents: true })} from the market{since ? ` since ${since}` : ''}
                    </>
                  ) : (
                    `${portfolio.accounts.length} account${portfolio.accounts.length === 1 ? '' : 's'}`
                  )
                }
                value={portfolio.totalValue ? format(portfolio.totalValue, { compactCents: true }) : '—'}
                valueClassName="text-row font-medium"
              />
            )}
            {active.length > 0 && (
              <Row
                href="/subscriptions"
                pad="lg"
                align="start"
                title="Subscriptions"
                detail={
                  nextSub?.nextExpectedDate
                    ? `${active.length} active · ${nextSub.merchant} renews ${formatDay(nextSub.nextExpectedDate, hero.today)}`
                    : `${active.length} active`
                }
                value={
                  <>
                    {format({ minor: monthlySubs, currency: active[0].currency }, { compactCents: true })}
                    <span className="text-secondary font-normal text-text-secondary">/mo</span>
                  </>
                }
                valueClassName="text-row font-medium"
              />
            )}
          </RowGroup>
          <Link href="/accounts" className="mt-2 inline-flex min-h-[44px] items-center text-secondary font-medium text-accent">
            {sync.accounts} account{sync.accounts === 1 ? '' : 's'}
            {sync.unhealthy > 0
              ? `, ${sync.unhealthy} out of date`
              : sync.lastSynced
                ? ', all synced'
                : ''}
          </Link>
        </section>
      </div>

      {/* --------------------------------------------------------------- laptop */}
      <div className="hidden md:block">
        <header className="flex flex-wrap items-end justify-between gap-6">
          <div>
            <span className="text-secondary text-text-muted">
              {formatWeekdayDayLong(hero.today)} · {updated}
            </span>
            <div className="mt-2 flex items-baseline gap-4">
              <Link
                href="/net-worth"
                data-money
                className="text-hero-lg font-semibold leading-none tracking-[-0.03em] text-text"
              >
                {format({ minor: BigInt(hero.netWorthMinor), currency: hero.currency }, { compactCents: true })}
              </Link>
              <span className="text-body text-text-secondary">{change}</span>
            </div>
          </div>
          <div className="flex items-center gap-6">
            <form action="/transactions" role="search" className="flex h-[34px] w-[260px] items-center gap-2 rounded-button bg-surface px-2.5 text-text-muted">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                <circle cx="11" cy="11" r="7" />
                <path d="M20 20l-3.5-3.5" />
              </svg>
              <input
                type="search"
                name="q"
                placeholder="Search"
                aria-label="Search transactions"
                className="min-w-0 flex-1 bg-transparent text-compact text-text outline-none"
              />
            </form>
            <RangeTabs ranges={hero.selectableRanges} current={hero.range} basePath="/" />
          </div>
        </header>

        <PasskeyPrompt className="mt-6" />

        <div className="mt-7">{chart(false)}</div>

        <div className="mt-10 grid grid-cols-[1.1fr_1fr_1fr] border-t border-hairline pt-6">
          <section aria-label="Needs you" className="min-w-0 pr-8">
            <div className="flex items-baseline justify-between">
              <h2 className="text-body font-semibold">Needs you</h2>
              {review > 0 && (
                <Link href="/transactions" className="inline-flex min-h-[44px] items-center text-secondary font-medium text-accent">
                  Review {review}
                </Link>
              )}
            </div>
            {insights.length === 0 ? (
              <p className="mt-2.5 border-t border-hairline pt-3.5 text-compact text-text-muted">
                Nothing is waiting on you.
              </p>
            ) : (
              <div className="mt-2.5">
                {insights.map((insight) => (
                  <NeedsYouRow key={insight.key} insight={insight} />
                ))}
              </div>
            )}
          </section>

          {cashFlow?.current && (
            <section aria-label="This month" className="min-w-0 border-l border-hairline px-8">
              <div className="flex items-baseline justify-between">
                <h2 className="text-body font-semibold">{formatMonthName(cashFlow.currentMonth)}</h2>
                <Link href="/cash-flow" className="text-secondary font-medium text-accent">
                  Cash Flow
                </Link>
              </div>
              <p
                data-money
                className={`mt-2.5 text-large font-semibold tracking-[-0.02em] ${
                  cashFlow.current.net.minor >= 0n ? 'text-positive' : 'text-negative'
                }`}
              >
                {format(cashFlow.current.net, { compactCents: true, signed: true })}{' '}
                <span className="text-secondary font-normal tracking-normal text-text-secondary">net so far</span>
              </p>
              <InOutBars
                size="sm"
                className="mt-4"
                income={cashFlow.current.income}
                spending={cashFlow.current.spending}
                projectedRemainder={remainder}
              />
              <p className="mt-3 text-secondary leading-normal text-text-muted">
                {projection ? (
                  <>
                    On pace for {format(projection.projected, { compactCents: true })}
                    {cashFlow.baseline.status === 'ok' && (
                      <> against a typical {format(cashFlow.baseline.typical, { compactCents: true })}</>
                    )}
                    . By day {projection.dayOfMonth}, {formatPercent(projection.shareByNow)} of a month&rsquo;s
                    spending has usually landed.
                  </>
                ) : (
                  cashFlow.projection.status === 'unavailable' && cashFlow.projection.reason
                )}
              </p>
            </section>
          )}

          <section aria-label="Portfolio and subscriptions" className="min-w-0 border-l border-hairline pl-8">
            {portfolio && (
              <>
                <div className="flex items-baseline justify-between">
                  <h2 className="text-body font-semibold">Portfolio</h2>
                  <Link href="/portfolio" className="text-secondary font-medium text-accent">
                    Details
                  </Link>
                </div>
                <p data-money className="mt-2.5 text-large font-semibold tracking-[-0.02em]">
                  {portfolio.totalValue ? format(portfolio.totalValue, { compactCents: true }) : '—'}
                </p>
                {portfolio.gain && (
                  <p className="mt-1 text-secondary text-text-secondary">
                    <span data-money className="text-positive">
                      {format(portfolio.gain, { signed: true, compactCents: true })}
                    </span>{' '}
                    from the market
                    {' · '}
                    <span data-money>
                      {format(
                        { minor: portfolio.contributions.minor + portfolio.withdrawals.minor, currency: portfolio.currency },
                        { signed: true, compactCents: true },
                      )}
                    </span>{' '}
                    put in
                  </p>
                )}
                {portfolio.allocation.length > 0 && (
                  <CompositionBar
                    className="mt-3.5"
                    height={4}
                    segments={portfolio.allocation.map((a) => ({ key: a.bucket, label: a.bucket, weight: a.fraction }))}
                  />
                )}
              </>
            )}
            {active.length > 0 && (
              <Row
                href="/subscriptions"
                className="mt-5 border-t"
                pad="lg"
                title="Subscriptions"
                detail={
                  [
                    nextSub?.nextExpectedDate
                      ? `${nextSub.merchant} renews ${formatDay(nextSub.nextExpectedDate, hero.today)}`
                      : `${active.length} active`,
                    repriced && `${repriced.merchant} went ${repriced.rose ? 'up' : 'down'}`,
                  ]
                    .filter(Boolean)
                    .join(' · ')
                }
                value={
                  <>
                    {format({ minor: monthlySubs, currency: active[0].currency })}
                    <span className="text-small text-text-secondary">/mo</span>
                  </>
                }
              />
            )}
          </section>
        </div>
      </div>
    </>
  );
}

/**
 * One thing waiting on a decision. The count on the right is how many things
 * the row stands for; a row that is a state rather than a queue carries a
 * one-line action instead.
 */
function NeedsYouRow({ insight, raised = false }: { insight: Insight; raised?: boolean }) {
  const href =
    insight.key === 'uncategorized'
      ? '/transactions?filter=uncategorized&triage=1'
      : insight.href;

  const right = insight.count ? (
    <span className={`text-secondary ${insight.tone === 'attention' ? 'text-warning' : 'text-text-secondary'}`}>
      {insight.count}
    </span>
  ) : insight.action ? (
    <Link href={insight.action.href} className="inline-flex min-h-[44px] shrink-0 items-center whitespace-nowrap text-secondary font-medium text-accent">
      {insight.action.label}
    </Link>
  ) : null;

  /*
   * A row carrying an action is a state, not a queue, and states get one
   * line: the sentence explaining this one already appears on More and in
   * Settings, and a third copy here is nagging rather than informing.
   */
  const body = insight.action ? (
    <>
      <span className="min-w-0 text-body text-text-secondary">{insight.title}</span>
      {right}
    </>
  ) : (
    <>
      <span className="flex min-w-0 flex-col gap-0.5">
        <span className="text-body text-text">{insight.title}</span>
        <span className="text-secondary text-text-secondary">{insight.detail}</span>
      </span>
      {right}
    </>
  );

  if (raised) {
    return (
      <Link
        href={href}
        className="flex min-h-[44px] items-baseline justify-between gap-3 border-t border-hairline-soft px-4 py-2.5 last:pb-3.5"
      >
        {body}
      </Link>
    );
  }

  // The action is its own link, so the row cannot also be one.
  return insight.action ? (
    <div className="flex min-h-[44px] items-center justify-between gap-3 border-t border-hairline py-2">{body}</div>
  ) : (
    <Link href={href} className="flex min-h-[44px] items-baseline justify-between gap-3 border-t border-hairline py-3.5">
      {body}
    </Link>
  );
}

