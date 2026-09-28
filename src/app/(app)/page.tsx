import Link from 'next/link';
import { NetWorthHero } from '@/components/NetWorthHero';
import { ConnectButton } from '@/components/ConnectButton';
import { Delta } from '@/components/Delta';
import { ListGroup, ListRow } from '@/components/ListRow';
import { buildHero, parseRange } from '@/lib/networth/hero';
import { getCashFlow } from '@/lib/cashflow/service';
import { getPortfolio } from '@/lib/portfolio/service';
import { listSubscriptions } from '@/lib/subscriptions/service';
import { getInsights, getSyncStatus, type Insight } from '@/lib/insights';
import { format } from '@/lib/money';
import { formatAgo, formatDay, formatMonthName } from '@/lib/format';

export const dynamic = 'force-dynamic';

/**
 * Home (spec §5): where am I, what changed, where am I heading, and is there
 * anything worth my attention.
 *
 * Net worth is the subject, so it is not boxed in with everything else. Below
 * it, only what needs attention — usually nothing — and then one line each for
 * the portfolio, this month, and subscriptions, each a door to its own screen.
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
        <h1 className="text-metric font-semibold tracking-tight text-text">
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
            <Link href="/accounts" className="text-body font-medium text-brand">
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

  const active = subscriptions.filter((s) => s.status === 'active');
  const monthlySubs = active.reduce((acc, s) => acc + s.monthly, 0n);
  const nextSub = active
    .filter((s) => s.nextExpectedDate)
    .sort((a, b) => (a.nextExpectedDate as string).localeCompare(b.nextExpectedDate as string))[0];

  return (
    <>
      {/*
        "Updated just now" would be true of one connection and false of the
        page when another has stopped updating, so a broken one is named here.
      */}
      <p className="mb-4 text-[13px] text-text-muted">
        {sync.lastSynced ? `Updated ${formatAgo(sync.lastSynced)}` : 'Not updated yet'}
        {sync.unhealthy > 0 && (
          <span className="text-warning">
            {' '}
            · {sync.unhealthy} {sync.unhealthy === 1 ? 'account is' : 'accounts are'} out of date
          </span>
        )}
      </p>

      <NetWorthHero {...hero} />

      {insights.length > 0 && (
        <div className="mt-8">
          <ListGroup>
            {insights.map((insight) => (
              <InsightRow key={insight.key} insight={insight} />
            ))}
          </ListGroup>
        </div>
      )}

      <div className="mt-8">
        <ListGroup>
          {portfolio && (
            <ListRow
              href="/portfolio"
              title="Portfolio"
              detail={
                portfolio.gain ? (
                  // Same window as the hero above, so the period is not repeated.
                  <>
                    <Delta minor={portfolio.gain.minor} currency={portfolio.currency} /> from the market
                  </>
                ) : (
                  `${portfolio.accounts.length} account${portfolio.accounts.length === 1 ? '' : 's'}`
                )
              }
              value={format(portfolio.totalValue, { compactCents: true, compact: true })}
            />
          )}

          {cashFlow?.current && (
            <ListRow
              href="/cash-flow"
              title={`${formatMonthName(cashFlow.currentMonth)} so far`}
              detail={`${format(cashFlow.current.income, { compactCents: true })} in · ${format(cashFlow.current.spending, { compactCents: true })} spent`}
              value={format(cashFlow.current.net, { compactCents: true, signed: true })}
              valueDetail="net"
            />
          )}

          {active.length > 0 && (
            <ListRow
              href="/subscriptions"
              title="Subscriptions"
              detail={
                nextSub?.nextExpectedDate
                  ? `${nextSub.merchant} next, ${formatDay(nextSub.nextExpectedDate, hero.today)}`
                  : `${active.length} active`
              }
              value={`${format({ minor: monthlySubs, currency: active[0].currency }, { compactCents: true })}/mo`}
              valueDetail={`${active.length} active`}
            />
          )}
        </ListGroup>
      </div>
    </>
  );
}

function InsightRow({ insight }: { insight: Insight }) {
  return (
    <ListRow
      href={insight.href}
      leading={
        <span
          aria-hidden
          className={`size-2 shrink-0 rounded-full ${insight.tone === 'attention' ? 'bg-warning' : 'bg-text-muted'}`}
        />
      }
      title={insight.title}
      detail={insight.detail}
      wrap
    />
  );
}
