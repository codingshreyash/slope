import { ConnectButton } from '@/components/ConnectButton';
import { IncomeSpendingBars } from '@/components/IncomeSpendingBars';
import { HeroLabel } from '@/components/ScrubHero';
import { ListGroup, ListRow } from '@/components/ListRow';
import { getCashFlow } from '@/lib/cashflow/service';
import { cashFlowTrajectory } from '@/lib/notifications/evaluate';
import { format, type Money } from '@/lib/money';
import { formatDay, formatMonthName, formatPercent } from '@/lib/format';

export const dynamic = 'force-dynamic';

/**
 * Cash Flow (spec §8): where the money went this month, and where the month
 * is heading.
 *
 * Spending leads because it is the part of cash flow a person steers; income
 * is usually fixed. The projection is shown beside what a typical month costs,
 * so "on pace for $3,853" has something to be read against. Neither is
 * approximated from too little history — each is simply absent until earned.
 *
 * No budgets, no targets, no "$482 / $600" (spec §9). Categories describe.
 */
export default async function CashFlowPage() {
  const view = await getCashFlow();

  if (!view) {
    return (
      <div className="flex min-h-[70dvh] flex-col justify-center">
        <h1 className="text-metric font-semibold tracking-tight text-text">No transactions yet</h1>
        <p className="mt-2 max-w-sm text-body leading-relaxed text-text-secondary">
          Connect a checking account or card to see income and spending by month.
        </p>
        <div className="mt-6 max-w-sm">
          <ConnectButton label="Connect an account" />
        </div>
      </div>
    );
  }

  const whole = (m: Money) => format(m, { compactCents: true });
  const current = view.current;
  const spent = current?.spending ?? { minor: 0n, currency: view.currency };
  const projected = view.projection.status === 'ok' ? view.projection.projected : null;
  const typical = view.baseline.status === 'ok' ? view.baseline.typical : null;
  const running = cashFlowTrajectory({ month: view.currentMonth, projected, typical }).length > 0;
  const total = view.byCategory.reduce((acc, c) => acc + c.amount.minor, 0n);

  return (
    <>
      <section>
        <HeroLabel>{formatMonthName(view.currentMonth)} spending</HeroLabel>
        <p data-money className="mt-1 text-hero font-semibold tracking-tight text-text">
          {whole(spent)}
        </p>
        <p className="mt-1.5 text-[13px] text-text-muted">
          {projected ? (
            <>
              <span className={running ? 'text-warning' : 'text-text-secondary'}>
                On pace for {whole(projected)}
              </span>
              {typical && ` · typical month ${whole(typical)}`}
            </>
          ) : typical ? (
            `Typical month ${whole(typical)}`
          ) : (
            'A projection appears after a few months of history'
          )}
        </p>

        {current && (
          <dl className="mt-5 flex gap-8 text-body">
            <div>
              <dt className="text-[13px] text-text-muted">Income</dt>
              <dd data-money className="mt-0.5 text-text">{whole(current.income)}</dd>
            </div>
            <div>
              <dt className="text-[13px] text-text-muted">Net</dt>
              <dd data-money className={`mt-0.5 ${current.net.minor < 0n ? 'text-negative' : 'text-text'}`}>
                {format(current.net, { compactCents: true, signed: true })}
              </dd>
            </div>
          </dl>
        )}
      </section>

      <div className="mt-8">
        <IncomeSpendingBars
          currency={view.currency}
          months={[...view.history, ...(current ? [current] : [])]
            .filter((m, i, all) => all.findIndex((o) => o.month === m.month) === i)
            .sort((a, b) => a.month.localeCompare(b.month))
            .slice(-24)
            .map((m) => ({
              month: m.month,
              income: m.income.minor.toString(),
              spending: m.spending.minor.toString(),
              net: m.net.minor.toString(),
              complete: view.complete.includes(m.month),
            }))}
        />
      </div>

      {view.byCategory.length > 0 && (
        <div className="mt-8">
          <ListGroup title={`Where it went in ${formatMonthName(view.currentMonth)}`}>
            {view.byCategory.map((category) => {
              const share = total > 0n ? Number((category.amount.minor * 10_000n) / total) / 10_000 : 0;
              return (
                <ListRow
                  key={category.slug}
                  href={`/cash-flow/${category.slug}`}
                  title={category.name}
                  detail={
                    <span className="mt-1.5 block h-1 w-full overflow-hidden rounded-full bg-card-active" aria-hidden>
                      <span className="block h-full rounded-full bg-text-muted" style={{ width: `${Math.max(share * 100, 1)}%` }} />
                    </span>
                  }
                  value={whole(category.amount)}
                  valueDetail={formatPercent(share)}
                />
              );
            })}
          </ListGroup>
        </div>
      )}

      <p className="mt-6 px-1 text-[13px] leading-relaxed text-text-muted">
        Moving money between your own accounts is neither income nor spending.
        {view.earliestData && ` History starts ${formatDay(view.earliestData)}.`}
        {view.baseline.status === 'unavailable' &&
          ` A typical month needs ${view.baseline.monthsRequired} complete months; there are ${view.baseline.monthsAvailable} so far.`}
      </p>
    </>
  );
}
