import type { PortfolioView } from '@/lib/portfolio/service';
import { format, type Money } from '@/lib/money';
import { formatDay, formatPercent } from '@/lib/format';

/** Below a year, an annual rate extrapolates noise; see portfolio/service.ts. */
const ANNUALISE_FROM_DAYS = 365;

/**
 * Where it started, what was added, what the market did, where it is.
 *
 * The four lines sum exactly. That is the whole point: it is what keeps a
 * deposit from passing for a gain, and it is the same arithmetic the dashed
 * line under the chart draws.
 */
export function PortfolioLedger({ view, compact = false }: { view: PortfolioView; compact?: boolean }) {
  const { currency, today } = view;
  if (!view.opening || !view.closing || !view.gain) {
    return (
      <p className={`border-t border-hairline py-3 text-text-muted ${compact ? 'text-secondary' : 'text-body'}`}>
        {view.missingHoldings ? view.returnBlocked : 'The ledger appears once Slope has a value at both ends of the period.'}
      </p>
    );
  }

  const m = (value: Money | bigint) =>
    format(typeof value === 'bigint' ? { minor: value, currency } : value, { compactCents: true });
  const added: Money = { minor: view.contributions.minor + view.withdrawals.minor, currency };
  const size = compact ? 'text-compact py-[9px]' : 'text-body py-[11px]';

  return (
    <div className="[&>:last-child]:border-b [&>:last-child]:border-hairline">
      <Line className={size} label={formatDay(view.opening.date, today)} value={m(view.opening.value)} />
      <Line
        className={size}
        label={added.minor < 0n ? 'You took out' : 'You put in'}
        detail={
          view.withdrawals.minor !== 0n ? `${m(view.contributions)} in, ${m(-view.withdrawals.minor)} out` : undefined
        }
        value={format(added, { compactCents: true, signed: true })}
      />
      <Line
        className={size}
        label="Market"
        detail="incl. dividends"
        value={
          <span className={view.gain.minor >= 0n ? 'text-positive' : 'text-negative'}>
            {format(view.gain, { compactCents: true, signed: true })}
          </span>
        }
      />
      <Line className={`${size} font-medium`} label="Today" value={m(view.closing.value)} />
    </div>
  );
}

function Line({
  label,
  detail,
  value,
  className = '',
}: {
  label: React.ReactNode;
  detail?: React.ReactNode;
  value: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={`flex justify-between gap-4 border-t border-hairline ${className}`}>
      <span>
        {label}
        {detail && <span className="text-secondary font-normal text-text-muted"> {detail}</span>}
      </span>
      <span data-money>{value}</span>
    </div>
  );
}

/**
 * The portfolio against the index, as two bars on one scale.
 *
 * Deliberately not labelled "money-weighted". The figure compared here is
 * time-weighted — deposits and withdrawals removed — which is the measure
 * that answers "how did the investments do" rather than "how did my timing
 * do". The annual money-weighted rate appears separately, and only over a
 * window long enough for annualising not to be noise.
 */
export function ReturnBars({
  view,
  rate,
  compact = false,
  note = true,
}: {
  view: PortfolioView;
  rate: number;
  compact?: boolean;
  /** The sentence defining the measure. Off where the page says it already. */
  note?: boolean;
}) {
  const benchmarkRate = 'rate' in view.benchmark ? view.benchmark.rate : null;
  const peak = Math.max(Math.abs(rate), Math.abs(benchmarkRate ?? 0), 0.0001);
  const width = (value: number) => `${Math.max((Math.abs(value) / peak) * 100, 2)}%`;
  const labelWidth = compact ? 'w-16' : 'w-24';

  return (
    <>
      <div className="flex items-center gap-3">
        <span className={`${labelWidth} shrink-0 text-secondary`}>You</span>
        <span className="h-2 flex-1">
          <span
            className={`block h-full rounded-bar ${rate >= 0 ? 'bg-accent' : 'bg-negative'}`}
            style={{ width: width(rate) }}
          />
        </span>
        <span className={`w-14 shrink-0 text-right font-medium ${compact ? 'text-compact' : 'text-body'}`}>
          {formatPercent(rate, { signed: true })}
        </span>
      </div>
      <div className="mt-2.5 flex items-center gap-3">
        <span className={`${labelWidth} shrink-0 text-secondary text-text-secondary`}>S&amp;P 500</span>
        <span className="h-2 flex-1">
          {benchmarkRate !== null && (
            <span className="block h-full rounded-bar bg-text-disabled" style={{ width: width(benchmarkRate) }} />
          )}
        </span>
        <span className={`w-14 shrink-0 text-right text-text-secondary ${compact ? 'text-compact' : 'text-body'}`}>
          {benchmarkRate !== null ? formatPercent(benchmarkRate, { signed: true }) : '—'}
        </span>
      </div>

      {note && (
      <p className="mt-4 text-secondary leading-normal text-text-muted">
        {'unavailable' in view.benchmark
          ? view.benchmark.unavailable
          : 'Both measured over the same days, with deposits and withdrawals taken out, so this compares the investments rather than the timing.'}
        {view.windowDays >= ANNUALISE_FROM_DAYS && view.personal.status === 'ok' && (
          <> Your money-weighted annual return is {formatPercent(view.personal.rate, { signed: true })}.</>
        )}
      </p>
      )}
    </>
  );
}

/** Which line is which, for a chart carrying both value and contributions. */
export function ValueLegend({ wide = false }: { wide?: boolean }) {
  return (
    <span className={`shrink-0 text-text-muted ${wide ? 'text-small' : 'text-meta'}`}>
      <span
        aria-hidden
        className="mr-1.5 inline-block w-3 border-t-[1.5px] border-accent align-[3px]"
        style={{ width: wide ? 14 : 12 }}
      />
      Value
      <span
        aria-hidden
        className="ml-2.5 mr-1.5 inline-block border-t-[1.5px] border-dashed border-text-muted align-[3px]"
        style={{ width: wide ? 14 : 12 }}
      />
      {wide ? 'What you put in' : 'Put in'}
    </span>
  );
}
