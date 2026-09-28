import { BackLink } from '@/components/BackLink';
import { ListGroup, ListRow } from '@/components/ListRow';
import { NetWorthHero, listAccounts } from '@/components/NetWorthHero';
import { db } from '@/db';
import { accounts, institutions, plaidItems } from '@/db/schema';
import { asc, eq } from 'drizzle-orm';
import { buildHero, parseRange } from '@/lib/networth/hero';
import { getNetWorth } from '@/lib/networth/service';
import { roleOf } from '@/lib/networth/compute';
import { format, sum, zero, type Money } from '@/lib/money';
import { formatDay } from '@/lib/format';

export const dynamic = 'force-dynamic';

/**
 * Net Worth detail (spec §6).
 *
 * The headline, then every account that makes it up, grouped so the total can
 * be checked by eye: investments plus cash minus what is owed. That
 * reconciliation is the point of the screen.
 */
export default async function NetWorthPage({
  searchParams,
}: {
  searchParams: Promise<{ range?: string }>;
}) {
  const { range: rangeParam } = await searchParams;
  const [result, netWorth] = await Promise.all([
    buildHero(parseRange(rangeParam), '/net-worth', false),
    getNetWorth(),
  ]);

  if ('unavailable' in result || netWorth.status === 'unavailable') {
    const detail = 'unavailable' in result ? result.unavailable : { reason: '', accounts: [] };
    return (
      <>
        <BackLink href="/">Home</BackLink>
        <h1 className="text-metric font-semibold tracking-tight text-text">Net worth is unavailable</h1>
        <p className="mt-2 text-body leading-relaxed text-text-secondary">
          {detail.accounts.length === 0
            ? 'Connect an account to see it.'
            : `${detail.reason} ${detail.accounts.join(', ')}.`}
        </p>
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
    { key: 'liabilities', title: 'Owed', rows: [] },
  ];
  for (const row of rows) {
    const role = roleOf(row.account.type);
    const key = role === 'liability' ? 'liabilities' : row.account.type === 'depository' ? 'cash' : 'investments';
    groups.find((g) => g.key === key)?.rows.push(row);
  }

  const { hero } = result;
  const currency = netWorth.netWorth.currency;
  const whole = (m: Money) => format(m, { compactCents: true });

  return (
    <>
      <BackLink href="/">Home</BackLink>
      <NetWorthHero {...hero} />

      {groups
        .filter((group) => group.rows.length > 0)
        .map((group) => {
          const amounts: Money[] = group.rows
            .filter((r) => r.account.currentBalance !== null && r.account.currency)
            .map((r) => ({ minor: r.account.currentBalance as bigint, currency: r.account.currency as string }));
          const subtotal = amounts.length > 0 ? sum(amounts, currency) : zero(currency);
          const owed = group.key === 'liabilities';

          return (
            <div key={group.key} className="mt-8">
              <ListGroup
                title={group.title}
                action={
                  <span data-money className="text-[13px] font-medium text-text-secondary">
                    {owed ? '−' : ''}
                    {whole(subtotal)}
                  </span>
                }
              >
                {group.rows.map(({ account, institution }) => (
                  <ListRow
                    key={account.id}
                    href={account.type === 'investment' ? `/portfolio/${account.id}` : `/transactions?account=${account.id}`}
                    title={account.name}
                    detail={`${institution.name}${account.mask ? ` ·${account.mask}` : ''}`}
                    value={
                      account.currentBalance !== null && account.currency
                        ? whole({ minor: account.currentBalance, currency: account.currency })
                        : '—'
                    }
                  />
                ))}
              </ListGroup>
            </div>
          );
        })}

      {hero.trackingSince && (
        <p className="mt-6 px-1 text-[13px] leading-relaxed text-text-muted">
          History starts {formatDay(hero.trackingSince)}
          {hero.limitingAccounts.length > 0 || hero.coveredFrom === hero.trackingSince
            ? `, the first day every account had a known balance.`
            : '.'}{' '}
          Investment balances cannot be worked out for days before Slope first saw them, so the line
          does not reach further back than that.
          {!hero.coversRange && hero.limitingAccounts.length > 0 &&
            ` Limited by ${listAccounts(hero.limitingAccounts)}.`}
        </p>
      )}
    </>
  );
}
