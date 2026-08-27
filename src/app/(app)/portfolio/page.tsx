import { asc, desc, eq } from 'drizzle-orm';
import { db } from '@/db';
import { accounts, investmentHoldings, securities } from '@/db/schema';
import { Amount } from '@/components/Amount';
import { ScreenHeading } from '@/components/Placeholder';
import { sum, type Money } from '@/lib/money';

export const dynamic = 'force-dynamic';

/**
 * Phase 1 holdings view. Deliberately plain: the question it answers is
 * "does Slope know what I own and what it is currently worth?", nothing more.
 *
 * No returns, no allocation, no benchmark. Those need contribution history and
 * belong to Phase 5 — computing them from balances alone would report deposits
 * as gains, which is the one thing spec §7 forbids.
 */
export default async function PortfolioPage() {
  const rows = await db
    .select({ holding: investmentHoldings, security: securities, account: accounts })
    .from(investmentHoldings)
    .innerJoin(securities, eq(securities.id, investmentHoldings.securityId))
    .innerJoin(accounts, eq(accounts.id, investmentHoldings.accountId))
    .orderBy(asc(accounts.name), desc(investmentHoldings.institutionValue));

  const byAccount = new Map<string, typeof rows>();
  for (const row of rows) {
    byAccount.set(row.account.id, [...(byAccount.get(row.account.id) ?? []), row]);
  }

  return (
    <>
      <ScreenHeading>Portfolio</ScreenHeading>

      {rows.length === 0 ? (
        <div className="rounded-xl border border-border bg-card px-5 py-8">
          <h2 className="text-body font-medium">No holdings</h2>
          <p className="mt-2 text-body leading-relaxed text-text-secondary">
            Connect a brokerage or retirement account, then sync. Investment performance
            arrives in Phase 5 — it needs contribution history to be honest about returns.
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          {[...byAccount.values()].map((holdings) => {
            const account = holdings[0].account;
            const valued = holdings
              .map((h) =>
                h.holding.institutionValue !== null && h.holding.currency
                  ? ({ minor: h.holding.institutionValue, currency: h.holding.currency } as Money)
                  : null,
              )
              .filter((m): m is Money => m !== null);

            // Only total when every holding shares one currency. Adding across
            // currencies without a conversion model is exactly what spec §25
            // forbids, so a mixed account shows its positions and no total.
            const currencies = new Set(valued.map((m) => m.currency));
            const total =
              currencies.size === 1 ? sum(valued, [...currencies][0]) : null;
            const partial = valued.length !== holdings.length;

            return (
              <section
                key={account.id}
                className="overflow-hidden rounded-xl border border-border bg-card"
              >
                <header className="flex items-baseline justify-between gap-4 border-b border-border px-5 py-4">
                  <div className="min-w-0">
                    <h2 className="truncate text-body font-medium text-text">{account.name}</h2>
                    <p className="mt-0.5 text-label text-text-muted">
                      {holdings.length} position{holdings.length === 1 ? '' : 's'}
                      {partial ? ' · some unpriced' : ''}
                    </p>
                  </div>
                  <Amount
                    minor={total ? total.minor : null}
                    currency={total ? total.currency : null}
                    className="shrink-0 text-metric font-semibold text-text"
                  />
                </header>

                <ul>
                  {holdings.map(({ holding, security }) => (
                    <li
                      key={holding.id}
                      className="flex items-baseline justify-between gap-4 border-b border-border px-5 py-3 last:border-b-0"
                    >
                      <span className="min-w-0">
                        <span className="block truncate text-body text-text">
                          {security.ticker ?? security.name ?? 'Unknown security'}
                        </span>
                        <span className="mt-0.5 block truncate text-label text-text-muted">
                          <span data-money>{trimQuantity(holding.quantity)}</span> ×{' '}
                          <Amount minor={holding.institutionPrice} currency={holding.currency} />
                          {security.type ? ` · ${security.type}` : ''}
                        </span>
                      </span>
                      <Amount
                        minor={holding.institutionValue}
                        currency={holding.currency}
                        className="shrink-0 text-body text-text"
                      />
                    </li>
                  ))}
                </ul>
              </section>
            );
          })}

          <p className="px-1 text-label leading-relaxed text-text-muted">
            Totals are the sum of the positions above, so what is listed always adds up to
            what is shown. That can differ in either direction from the account balance on
            Accounts: the institution reports the two separately, and cash, settlement
            timing and sub-cent marks all move them apart. Values are the
            institution&apos;s own marks, as of the last sync. Returns, allocation and
            benchmarks arrive in Phase 5.
          </p>
        </div>
      )}
    </>
  );
}

/** Share counts are exact decimal strings; trailing zeros just add noise. */
function trimQuantity(quantity: string): string {
  return quantity.includes('.') ? quantity.replace(/0+$/, '').replace(/\.$/, '') : quantity;
}
