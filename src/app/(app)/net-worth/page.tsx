import Link from 'next/link';
import { asc, eq } from 'drizzle-orm';
import { db } from '@/db';
import { accounts, institutions, plaidItems } from '@/db/schema';
import { Amount } from '@/components/Amount';
import { NetWorthHero } from '@/components/NetWorthHero';
import { Placeholder, ScreenHeading } from '@/components/Placeholder';
import { GroupTrajectory } from '@/components/GroupTrajectory';
import { buildHero, parseRange } from '@/lib/networth/hero';
import { getNetWorth, getNetWorthSeries } from '@/lib/networth/service';
import { roleOf } from '@/lib/networth/compute';
import { format, sum, zero, type Money } from '@/lib/money';

export const dynamic = 'force-dynamic';

/**
 * Net Worth detail (spec §6).
 *
 * Grouped into Investments, Cash and Liabilities, then by institution and
 * account — so the headline number can be checked by eye against the rows that
 * produced it. That reconciliation is the point of the screen.
 */
export default async function NetWorthPage({
  searchParams,
}: {
  searchParams: Promise<{ range?: string }>;
}) {
  const { range: rangeParam } = await searchParams;
  const range = parseRange(rangeParam);

  const [result, netWorth] = await Promise.all([
    buildHero(range, '/net-worth', false),
    getNetWorth(),
  ]);

  if ('unavailable' in result || netWorth.status === 'unavailable') {
    const detail = 'unavailable' in result ? result.unavailable : { reason: '', accounts: [] };
    return (
      <>
        <ScreenHeading>Net worth</ScreenHeading>
        <Placeholder
          title="Net worth unavailable"
          body={
            detail.accounts.length === 0
              ? 'Connect an institution to see net worth.'
              : `${detail.reason} Affected: ${detail.accounts.join(', ')}.`
          }
        />
      </>
    );
  }

  const rows = await db
    .select({ account: accounts, institution: institutions })
    .from(accounts)
    .innerJoin(plaidItems, eq(plaidItems.id, accounts.plaidItemId))
    .innerJoin(institutions, eq(institutions.id, plaidItems.institutionId))
    .orderBy(asc(institutions.name), asc(accounts.name));

  const groups: { key: string; title: string; rows: typeof rows }[] = [
    { key: 'investments', title: 'Investments', rows: [] },
    { key: 'cash', title: 'Cash', rows: [] },
    { key: 'liabilities', title: 'Liabilities', rows: [] },
  ];

  for (const row of rows) {
    const role = roleOf(row.account.type);
    const key =
      role === 'liability'
        ? 'liabilities'
        : row.account.type === 'depository'
          ? 'cash'
          : 'investments';
    groups.find((g) => g.key === key)?.rows.push(row);
  }

  const currency = netWorth.netWorth.currency;

  /*
   * Each section gets its own trajectory where its own accounts allow one.
   * Cash derives from transactions and has months; investments have only what
   * has been observed. Net worth above waits for all of them — that is the
   * rule — but there is no reason to withhold a section that is fully known.
   */
  const groupFilters: Record<string, (a: { type: string }) => boolean> = {
    investments: (a) => roleOf(a.type) === 'asset' && a.type !== 'depository',
    cash: (a) => a.type === 'depository',
    liabilities: (a) => roleOf(a.type) === 'liability',
  };

  const groupSeries = Object.fromEntries(
    await Promise.all(
      Object.entries(groupFilters).map(async ([key, filter]) => [
        key,
        await getNetWorthSeries(range, filter),
      ]),
    ),
  ) as Record<string, Awaited<ReturnType<typeof getNetWorthSeries>>>;

  return (
    <>
      <p className="mb-4">
        <Link href="/" className="text-label text-text-muted">
          ← Home
        </Link>
      </p>
      <ScreenHeading>Net worth</ScreenHeading>

      <NetWorthHero {...result.hero} />

      <div className="mt-4 space-y-4">
        {groups
          .filter((group) => group.rows.length > 0)
          .map((group) => {
            const amounts: Money[] = group.rows
              .filter((r) => r.account.currentBalance !== null && r.account.currency)
              .map((r) => ({
                minor: r.account.currentBalance as bigint,
                currency: r.account.currency as string,
              }));
            const subtotal = amounts.length > 0 ? sum(amounts, currency) : zero(currency);

            return (
              <section
                key={group.key}
                className="overflow-hidden rounded-xl border border-border bg-card"
              >
                <header className="flex items-baseline justify-between gap-4 border-b border-border px-5 py-4">
                  <h2 className="text-body font-medium text-text">{group.title}</h2>
                  <span data-money className="text-metric font-semibold tracking-tight text-text">
                    {group.key === 'liabilities' ? '−' : ''}
                    {format(subtotal)}
                  </span>
                </header>

                <GroupTrajectory
                  label={group.title}
                  currency={currency}
                  points={(groupSeries[group.key]?.points ?? []).map((p) => ({
                    date: p.date,
                    value: p.value.toString(),
                  }))}
                />

                <ul>
                  {group.rows.map(({ account, institution }) => (
                    <li
                      key={account.id}
                      className="flex items-baseline justify-between gap-4 border-b border-border px-5 py-3 last:border-b-0"
                    >
                      <span className="min-w-0">
                        <span className="block truncate text-body text-text">{account.name}</span>
                        <span className="mt-0.5 block truncate text-label text-text-muted">
                          {institution.name}
                          {account.mask ? ` ····${account.mask}` : ''}
                        </span>
                      </span>
                      <Amount
                        minor={account.currentBalance}
                        currency={account.currency}
                        className="shrink-0 text-body text-text"
                      />
                    </li>
                  ))}
                </ul>
              </section>
            );
          })}
      </div>

      <div className="mt-5 space-y-3 px-1 text-label leading-relaxed text-text-muted">
        <p>
          Liabilities are shown as the institution reports them — an amount owed — and
          subtracted once, here. Slope does not support manually entered assets.
        </p>
        {!result.hero.coversRange && result.hero.limitingAccounts.length > 0 && (
          <p>
            The net-worth line waits for every account, so it can only start where the
            shortest-tracked accounts do — currently{' '}
            <span className="text-text-secondary">
              {result.hero.limitingAccounts.join(', ')}
            </span>
            . An investment balance cannot be reconstructed from transactions, because a market
            move is not a deposit and there is no record of what these were worth before Slope
            first saw them. Importing statements adds transactions, not balances, so it
            lengthens Cash without moving this line. A section above may still show its own
            trajectory where all of its accounts are known.
          </p>
        )}
      </div>
    </>
  );
}
