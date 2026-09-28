import Link from 'next/link';
import { ConnectButton } from '@/components/ConnectButton';
import { Delta } from '@/components/Delta';
import { ListGroup, ListRow } from '@/components/ListRow';
import { RangeTabs, rangePhrase } from '@/components/RangeTabs';
import { HeroLabel, ScrubHero } from '@/components/ScrubHero';
import { getPortfolio } from '@/lib/portfolio/service';
import { parseRange } from '@/lib/networth/hero';
import { format, type Money } from '@/lib/money';
import { formatDay, formatPercent } from '@/lib/format';

export const dynamic = 'force-dynamic';

/** Below a year, an annual rate extrapolates noise; see portfolio/service.ts. */
const ANNUALISE_FROM_DAYS = 365;

/**
 * Portfolio (spec §7).
 *
 * The question is "how are my investments doing", and the one number that
 * answers it honestly is what the market did — value change with every dollar
 * the owner put in or took out removed. It is the line under the headline. The
 * ledger below shows the arithmetic, so a deposit visibly cannot pass for a
 * gain: where it started, what was added, what the market did, where it is.
 */
export default async function PortfolioPage({
  searchParams,
}: {
  searchParams: Promise<{ range?: string }>;
}) {
  const { range: rangeParam } = await searchParams;
  const view = await getPortfolio(parseRange(rangeParam));

  if (!view) {
    return (
      <div className="flex min-h-[70dvh] flex-col justify-center">
        <h1 className="text-metric font-semibold tracking-tight text-text">No investments yet</h1>
        <p className="mt-2 max-w-sm text-body leading-relaxed text-text-secondary">
          Connect a brokerage or retirement account to see what it is worth and how it is doing.
        </p>
        <div className="mt-6 max-w-sm">
          <ConnectButton label="Connect an account" />
        </div>
      </div>
    );
  }

  const { currency, today } = view;
  const since = view.opening ? formatDay(view.opening.date, today) : null;
  const period = view.windowDays < 35 ? `since ${since}` : rangePhrase(view.range, since);
  const twr = view.timeWeighted.status === 'ok' ? view.timeWeighted.rate : null;
  const added: Money = { minor: view.contributions.minor + view.withdrawals.minor, currency };
  const m = (value: Money | bigint) =>
    format(typeof value === 'bigint' ? { minor: value, currency } : value, { compactCents: true });

  return (
    <>
      <ScrubHero
        label={<HeroLabel>Portfolio</HeroLabel>}
        valueMinor={view.totalValue.minor.toString()}
        currency={currency}
        today={today}
        points={view.series}
        change={
          view.gain ? (
            <>
              <Delta minor={view.gain.minor} currency={currency} fraction={twr} />{' '}
              <span className="text-text-muted">from the market, {period}</span>
            </>
          ) : (
            <span className="text-text-muted">Return appears after a second day of values</span>
          )
        }
        empty="The line starts after a second day of values."
        footer={<RangeTabs ranges={view.selectableRanges} current={view.range} basePath="/portfolio" />}
      />

      {view.opening && view.closing && view.gain && (
        <div className="mt-8">
          <ListGroup title={`Since ${since}`}>
            <ListRow title="Started at" value={m(view.opening.value)} />
            <ListRow
              title={added.minor < 0n ? 'You took out' : 'You added'}
              detail={
                view.withdrawals.minor !== 0n
                  ? `${m(view.contributions)} in, ${m(-view.withdrawals.minor)} out`
                  : undefined
              }
              value={format(added, { compactCents: true, signed: true })}
            />
            <ListRow
              title="Market"
              detail="Gains, losses and dividends"
              value={<Delta minor={view.gain.minor} currency={currency} />}
            />
            <ListRow title={<span className="font-medium">Now</span>} value={<span className="font-medium">{m(view.closing.value)}</span>} />
          </ListGroup>
        </div>
      )}

      {twr !== null && (
        <div className="mt-8">
          <ListGroup
            title="Compared with the market"
          >
            <ListRow title="Your investments" value={formatPercent(twr, { signed: true })} />
            <ListRow
              title="S&P 500"
              detail={'unavailable' in view.benchmark ? view.benchmark.unavailable : undefined}
              value={'rate' in view.benchmark ? formatPercent(view.benchmark.rate, { signed: true }) : '—'}
            />
            {view.windowDays >= ANNUALISE_FROM_DAYS && view.personal.status === 'ok' && (
              <ListRow
                title="Your annual return"
                detail="Weighted by when you added money"
                value={formatPercent(view.personal.rate, { signed: true })}
              />
            )}
          </ListGroup>
          <p className="mt-2 px-1 text-[13px] leading-relaxed text-text-muted">
            Both measured {period}, with deposits and withdrawals taken out.
          </p>
        </div>
      )}

      <div className="mt-8">
        <ListGroup title="Allocation">
          <div className="px-4 pb-1 pt-4">
            <div className="flex h-2 overflow-hidden rounded-full bg-card-active" aria-hidden>
              {view.allocation.map((slice, i) => (
                <span
                  key={slice.bucket}
                  className="h-full bg-brand"
                  style={{ width: `${slice.fraction * 100}%`, opacity: 1 - i * 0.2, marginRight: 2 }}
                />
              ))}
            </div>
          </div>
          {view.allocation.map((slice, i) => (
            <ListRow
              key={slice.bucket}
              leading={<span aria-hidden className="size-2 shrink-0 rounded-full bg-brand" style={{ opacity: 1 - i * 0.2 }} />}
              title={slice.bucket}
              value={formatPercent(slice.fraction)}
              valueDetail={m(slice.value)}
            />
          ))}
        </ListGroup>
      </div>

      <div className="mt-8">
        <ListGroup title="Accounts">
          {view.accounts.map((account) => (
            <ListRow
              key={account.id}
              href={`/portfolio/${account.id}`}
              title={account.name}
              detail={account.institutionName}
              value={account.value ? m(account.value) : '—'}
            />
          ))}
        </ListGroup>
      </div>

      {view.returnBlocked && (
        <p className="mt-6 px-1 text-[13px] leading-relaxed text-text-muted">
          A return needs a recorded value at both ends of the period. Slope records one every day,
          and cannot work out what the accounts were worth before it first saw them.{' '}
          <Link href="/net-worth" className="text-text-secondary underline underline-offset-2">
            About history
          </Link>
        </p>
      )}
    </>
  );
}
