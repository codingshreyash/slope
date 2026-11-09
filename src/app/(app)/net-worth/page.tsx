import Link from 'next/link';
import { asc, eq } from 'drizzle-orm';
import { BackLink } from '@/components/BackLink';
import { LineChart } from '@/components/LineChart';
import { RangeTabs } from '@/components/RangeTabs';
import { CompositionBar } from '@/components/CompositionBar';
import { SectionHeader } from '@/components/Row';
import { listAccounts } from '@/components/NetWorthHero';
import { db } from '@/db';
import { accounts, institutions, plaidItems } from '@/db/schema';
import { buildHero, parseRange } from '@/lib/networth/hero';
import { getNetWorth } from '@/lib/networth/service';
import { getCashFlow } from '@/lib/cashflow/service';
import { getSyncStatus } from '@/lib/insights';
import { roleOf } from '@/lib/networth/compute';
import { format, ratio, sum, zero, type Money } from '@/lib/money';
import { formatAgo, formatDay, formatPercent } from '@/lib/format';

export const dynamic = 'force-dynamic';

/**
 * Net worth: the headline, then every account that makes it up, grouped so the
 * total can be checked by eye — investments plus cash minus what is owed.
 * That reconciliation is the point of the screen.
 */
export default async function NetWorthPage({
  searchParams,
}: {
  searchParams: Promise<{ range?: string }>;
}) {
  const { range: rangeParam } = await searchParams;
  const [result, netWorth, sync, cashFlow] = await Promise.all([
    buildHero(parseRange(rangeParam), '/net-worth', false),
    getNetWorth(),
    getSyncStatus(),
    getCashFlow(),
  ]);

  if ('unavailable' in result || netWorth.status === 'unavailable') {
    const detail = 'unavailable' in result ? result.unavailable : { reason: '', accounts: [] };
    return (
      <>
        <BackLink href="/">Home</BackLink>
        <h1 className="mt-4 text-large font-semibold tracking-tight text-text">Net worth is unavailable</h1>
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

  const groups: { key: 'investments' | 'cash' | 'liabilities'; title: string; rows: typeof rows }[] = [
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

  /*
   * A liability's balance is stored as a positive magnitude — what is owed —
   * and negated only where net worth is computed. On a screen whose whole
   * point is that investments plus cash minus debt reconciles to the
   * headline, it has to carry its sign, or the column reads as an asset.
   */
  const subtotalOf = (group: (typeof groups)[number]): Money => {
    const amounts: Money[] = group.rows
      .filter((r) => r.account.currentBalance !== null && r.account.currency)
      .map((r) => ({
        minor: group.key === 'liabilities' ? -(r.account.currentBalance as bigint) : (r.account.currentBalance as bigint),
        currency: r.account.currency as string,
      }));
    return amounts.length > 0 ? sum(amounts, currency) : zero(currency);
  };

  const present = groups.filter((g) => g.rows.length > 0).map((g) => ({ ...g, subtotal: subtotalOf(g) }));
  const gross = present
    .filter((g) => g.key !== 'liabilities')
    .reduce((acc, g) => acc + g.subtotal.minor, 0n);
  const owedTotal = present.find((g) => g.key === 'liabilities')?.subtotal.minor ?? 0n;
  const abs = (v: bigint) => (v < 0n ? -v : v);
  const total = netWorth.status === 'ok' ? netWorth.netWorth : { minor: gross + owedTotal, currency };

  /*
   * A credit limit is not stored; it is what is owed plus what is left to
   * spend, which is exactly what the institution reports as the available
   * balance. Where it has not reported one, the line simply stops rather
   * than inventing a limit.
   */
  const creditLimit = present
    .find((g) => g.key === 'liabilities')
    ?.rows.reduce<bigint | null>((acc, r) => {
      if (acc === null || r.account.availableBalance === null || r.account.currentBalance === null) return null;
      return acc + r.account.availableBalance + r.account.currentBalance;
    }, 0n) ?? null;
  const available = present
    .find((g) => g.key === 'liabilities')
    ?.rows.reduce<bigint | null>((acc, r) => (acc === null || r.account.availableBalance === null ? null : acc + r.account.availableBalance), 0n) ?? null;

  const typicalSpend = cashFlow?.baseline.status === 'ok' ? cashFlow.baseline.typical.minor : null;

  /** The line under each column: a share of net worth, plus what it means. */
  const columnNote = (g: (typeof present)[number]): React.ReactNode => {
    const shareOfNetWorth =
      total.minor > 0n ? formatPercent(ratio({ minor: abs(g.subtotal.minor), currency }, total)) : null;

    if (g.key === 'liabilities') {
      if (creditLimit !== null && creditLimit > 0n && available !== null) {
        return `${formatPercent(ratio({ minor: abs(g.subtotal.minor), currency }, { minor: creditLimit, currency }))} of a ${whole({ minor: creditLimit, currency })} limit · ${whole({ minor: available, currency })} available`;
      }
      return shareOfNetWorth && `${shareOfNetWorth} of net worth`;
    }

    if (g.key === 'cash' && typicalSpend && typicalSpend > 0n) {
      const months = Number(g.subtotal.minor) / Number(typicalSpend);
      return `${shareOfNetWorth} of net worth · about ${Math.round(months)} months of typical spending`;
    }

    return shareOfNetWorth && `${shareOfNetWorth} of net worth`;
  };

  const COLOR = {
    investments: 'var(--color-accent)',
    cash: 'var(--color-accent-40)',
    liabilities: 'var(--color-negative)',
  } as const;

  const composition = (
    <CompositionBar
      segments={present.map((g) => ({
        key: g.key,
        label: g.title,
        // Owed is drawn against the gross, so the sliver is proportionate
        // rather than a fixed stub that overstates a small balance.
        weight: Number(g.subtotal.minor < 0n ? -g.subtotal.minor : g.subtotal.minor),
        color: COLOR[g.key],
      }))}
    />
  );

  const since = hero.coveredFrom ? formatDay(hero.coveredFrom, hero.today) : null;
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

  const accountRow = (
    { account, institution }: (typeof rows)[number],
    owed: boolean,
    compact = false,
  ) => (
    <Link
      key={account.id}
      href={account.type === 'investment' ? `/portfolio/${account.id}` : `/transactions?account=${account.id}`}
      className={`flex items-baseline justify-between gap-3 border-t border-hairline py-3 text-text ${
        compact ? 'text-compact' : ''
      }`}
    >
      <span className="flex min-w-0 flex-col gap-0.5">
        <span className={`truncate ${compact ? '' : 'text-body'}`}>{account.name}</span>
        <span className={`truncate text-text-muted ${compact ? 'text-small' : 'text-secondary'}`}>
          {institution.name}
          {account.mask && ` ···${account.mask}`}
        </span>
      </span>
      <span data-money className={`shrink-0 ${compact ? '' : 'text-body'} ${owed ? 'text-negative' : ''}`}>
        {account.currentBalance !== null && account.currency
          ? format(
              { minor: owed ? -account.currentBalance : account.currentBalance, currency: account.currency },
              { compactCents: true },
            )
          : '—'}
      </span>
    </Link>
  );

  const provenance = hero.trackingSince && (
    <>
      The line starts {formatDay(hero.trackingSince, hero.today)}, the first day every account had a
      known balance. Investment balances cannot be reconstructed for days before Slope first saw
      them.
      {!hero.coversRange && hero.limitingAccounts.length > 0 &&
        ` Limited by ${listAccounts(hero.limitingAccounts)}.`}
    </>
  );

  return (
    <>
      {/* ---------------------------------------------------------------- phone */}
      <div className="md:hidden">
        <header className="flex items-center justify-between pt-[calc(var(--safe-top)+7px)]">
          <BackLink href="/">Home</BackLink>
          <span className="text-secondary text-text-muted">
            {sync.lastSynced ? `Updated ${formatAgo(sync.lastSynced)}` : 'Not updated yet'}
          </span>
        </header>

        <section className="pt-[22px]">
          <span className="text-body text-text-secondary">Net worth</span>
          <h1 data-money className="mt-1 text-hero font-semibold tracking-[-0.03em]">
            {format({ minor: BigInt(hero.netWorthMinor), currency: hero.currency }, { compactCents: true })}
          </h1>
          <p className="mt-1.5 text-body text-text-secondary">{change}</p>
        </section>

        {hero.points.length >= 2 && (
          <div className="mt-[22px]">
            <LineChart
              points={hero.points}
              currency={hero.currency}
              today={hero.today}
              height={150}
              extremes
              label="Net worth"
            />
          </div>
        )}
        <RangeTabs
          ranges={hero.selectableRanges}
          current={hero.range}
          basePath="/net-worth"
          className="-mx-1.5 mt-2.5"
        />

        <section className="mt-7">
          {composition}
          <div className="mt-2 flex justify-between text-small text-text-secondary">
            {present.map((g) => (
              <span key={g.key}>
                <span
                  data-money
                  className={`font-medium ${g.key === 'liabilities' ? 'text-negative' : 'text-text'}`}
                >
                  {g.key === 'liabilities'
                    ? whole(g.subtotal)
                    : formatPercent(gross > 0n ? ratio(g.subtotal, { minor: gross, currency }) : 0)}
                </span>{' '}
                {g.key === 'liabilities' ? 'owed' : g.key === 'cash' ? 'cash' : 'invested'}
              </span>
            ))}
          </div>
        </section>

        {present.map((g) => (
          <section key={g.key} className="mt-6">
            <SectionHeader
              className="pb-2"
              aside={
                <span
                  data-money
                  className={`text-body font-medium ${g.key === 'liabilities' ? 'text-negative' : ''}`}
                >
                  {whole(g.subtotal)}
                </span>
              }
            >
              {g.title}
            </SectionHeader>
            <div className="[&>:last-child]:border-b [&>:last-child]:border-hairline">
              {g.rows.map((row) => accountRow(row, g.key === 'liabilities'))}
            </div>
          </section>
        ))}

        {provenance && (
          <details className="mt-5 text-secondary leading-normal text-text-muted">
            <summary className="cursor-pointer list-none text-text-secondary">
              Why the line starts {hero.trackingSince && formatDay(hero.trackingSince, hero.today)}
            </summary>
            <p className="mt-1.5">{provenance}</p>
          </details>
        )}
      </div>

      {/* --------------------------------------------------------------- laptop */}
      <div className="hidden md:block">
        <header className="flex flex-wrap items-end justify-between gap-6">
          <div>
            <span className="text-secondary text-text-muted">
              Net worth · {sync.lastSynced ? `updated ${formatAgo(sync.lastSynced)}` : 'not updated yet'}
            </span>
            <div className="mt-2 flex items-baseline gap-4">
              <span data-money className="text-hero-lg font-semibold leading-none tracking-[-0.03em]">
                {format({ minor: BigInt(hero.netWorthMinor), currency: hero.currency }, { compactCents: true })}
              </span>
              <span className="text-body text-text-secondary">{change}</span>
            </div>
          </div>
          <RangeTabs ranges={hero.selectableRanges} current={hero.range} basePath="/net-worth" />
        </header>

        {hero.points.length >= 2 && (
          <div className="mt-7">
            <LineChart
              points={hero.points}
              currency={hero.currency}
              today={hero.today}
              height={260}
              density="full"
              extremes
              midline
              label="Net worth"
            />
          </div>
        )}

        <section className="mt-9">{composition}</section>

        <div className="mt-5 grid grid-cols-3">
          {present.map((g, i) => (
            <section
              key={g.key}
              className={`min-w-0 ${i === 0 ? 'pr-8' : i === present.length - 1 ? 'border-l border-hairline pl-8' : 'border-l border-hairline px-8'}`}
            >
              <div className="flex items-baseline justify-between">
                <h2 className="inline-flex items-center gap-2 text-body font-semibold">
                  <span aria-hidden className="size-2 rounded-bar" style={{ background: COLOR[g.key] }} />
                  {g.title}
                </h2>
                <span data-money className={`text-body ${g.key === 'liabilities' ? 'text-negative' : ''}`}>
                  {whole(g.subtotal)}
                </span>
              </div>
              <div className="mt-2.5 [&>:last-child]:border-b [&>:last-child]:border-hairline">
                {g.rows.map((row) => accountRow(row, g.key === 'liabilities', true))}
              </div>
              <p className="mt-3 text-secondary text-text-muted">{columnNote(g)}</p>
              {i === present.length - 1 && provenance && (
                <p className="mt-6 text-small leading-normal text-text-disabled">{provenance}</p>
              )}
            </section>
          ))}
        </div>
      </div>
    </>
  );
}
