import { Delta } from '@/components/Delta';
import { ListGroup, ListRow } from '@/components/ListRow';
import { RangeTabs, rangePhrase } from '@/components/RangeTabs';
import { HeroLabel, ScrubHero } from '@/components/ScrubHero';
import type { PortfolioView } from '@/lib/portfolio/service';
import { format, type Money } from '@/lib/money';
import { formatDay, formatPercent } from '@/lib/format';

/** Below a year, an annual rate extrapolates noise; see portfolio/service.ts. */
const ANNUALISE_FROM_DAYS = 365;

/**
 * Value, what the market did, and the arithmetic that connects them.
 *
 * Shared by the portfolio and each account in it, so the two can never
 * present a return differently. The ledger (started at, you added, market,
 * now) sums exactly, which is what keeps a deposit from passing for a gain.
 */
export function PortfolioSummary({
  view,
  label,
  basePath,
}: {
  view: PortfolioView;
  label: React.ReactNode;
  basePath: string;
}) {
  const { currency, today } = view;
  const since = view.opening ? formatDay(view.opening.date, today) : null;
  const period = view.windowDays < 35 ? `since ${since}` : rangePhrase(view.range, since);
  const twr = view.timeWeighted.status === 'ok' ? view.timeWeighted.rate : null;
  const added: Money = { minor: view.contributions.minor + view.withdrawals.minor, currency };
  const m = (value: Money | bigint) =>
    format(typeof value === 'bigint' ? { minor: value, currency } : value, { compactCents: true });

  return (
    <>
      {view.totalValue ? <ScrubHero
        label={<HeroLabel>{label}</HeroLabel>}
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
            <span className="text-text-muted">{view.performanceUnavailable ?? 'Return appears after a second day of values'}</span>
          )
        }
        empty="The line starts after a second day of values."
        footer={<RangeTabs ranges={view.selectableRanges} current={view.range} basePath={basePath} />}
      /> : <p className="text-body text-text-secondary">{view.balanceUnavailable}</p>}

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

    </>
  );
}
