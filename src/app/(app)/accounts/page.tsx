import Link from 'next/link';
import { asc, eq } from 'drizzle-orm';
import { db } from '@/db';
import { accounts, institutions, investmentHoldings, plaidItems } from '@/db/schema';
import { BackLink } from '@/components/BackLink';
import { ConnectButton } from '@/components/ConnectButton';
import { SyncButton } from '@/components/SyncButton';
import { getNetWorth } from '@/lib/networth/service';
import { detectTransitGaps } from '@/lib/networth/transit';
import { isPlaidConfigured } from '@/lib/plaid/client';
import { roleOf } from '@/lib/networth/compute';
import { format } from '@/lib/money';
import { accountKind, formatAgo } from '@/lib/format';
import { fixTransitGap } from './actions';

export const dynamic = 'force-dynamic';

/**
 * Accounts: what is connected, whether it is healthy, and exact balances.
 *
 * This is the screen that answers "can I trust the numbers?", so every
 * connection says when it last updated and a broken one says so first, with
 * the one action that fixes it. Balances keep their cents here: this is where
 * a figure gets checked against a bank statement.
 */
export default async function AccountsPage() {
  const [items, allAccounts, holdingCounts, netWorth, transitGaps] = await Promise.all([
    db
      .select({ item: plaidItems, institution: institutions })
      .from(plaidItems)
      .innerJoin(institutions, eq(institutions.id, plaidItems.institutionId))
      .orderBy(asc(institutions.name)),
    db.select().from(accounts).orderBy(asc(accounts.name)),
    db.select({ accountId: investmentHoldings.accountId }).from(investmentHoldings),
    getNetWorth(),
    detectTransitGaps(),
  ]);

  const byItem = new Map<string, typeof allAccounts>();
  for (const account of allAccounts) {
    const bucket = byItem.get(account.plaidItemId);
    if (bucket) bucket.push(account);
    else byItem.set(account.plaidItemId, [account]);
  }
  /*
   * What you have, then what you owe, each largest first. Alphabetical put a
   * credit card above a current account, which reads as a list of assets with
   * a mistake in it rather than as a balance sheet.
   */
  for (const bucket of byItem.values()) {
    bucket.sort((a, b) => {
      const role = Number(roleOf(a.type) === 'liability') - Number(roleOf(b.type) === 'liability');
      if (role !== 0) return role;
      return Number((b.currentBalance ?? 0n) - (a.currentBalance ?? 0n));
    });
  }

  const holdingsPerAccount = new Map<string, number>();
  for (const h of holdingCounts) {
    holdingsPerAccount.set(h.accountId, (holdingsPerAccount.get(h.accountId) ?? 0) + 1);
  }

  // Broken connections first: they are the reason to be on this screen.
  const ordered = [...items].sort(
    (a, b) => Number(a.item.status === 'active') - Number(b.item.status === 'active'),
  );
  const configured = isPlaidConfigured();

  const healthyItems = items.filter((i) => i.item.status === 'active');
  const oldestSync = healthyItems
    .map((i) => i.item.lastSuccessfulSync)
    .filter((d): d is Date => d !== null)
    .sort((a, b) => a.getTime() - b.getTime())[0];
  const unhealthy = items.length - healthyItems.length;

  const summary =
    items.length === 0
      ? 'Nothing connected yet'
      : unhealthy > 0
        ? `${unhealthy} connection${unhealthy === 1 ? '' : 's'} need${unhealthy === 1 ? 's' : ''} attention`
        : oldestSync
          ? `All ${allAccounts.length} synced ${formatAgo(oldestSync)}`
          : `${allAccounts.length} account${allAccounts.length === 1 ? '' : 's'}, not synced yet`;

  const money = (minor: bigint | null, currency: string | null, owed = false) =>
    minor !== null && currency ? format({ minor: owed ? -minor : minor, currency }) : '—';

  /** A credit limit is what is owed plus what is left to spend. */
  const utilisation = (account: (typeof allAccounts)[number]) => {
    if (account.currentBalance === null || account.availableBalance === null || !account.currency) return null;
    const limit = account.currentBalance + account.availableBalance;
    if (limit <= 0n) return null;
    return {
      fraction: Number(account.currentBalance) / Number(limit),
      limit: format({ minor: limit, currency: account.currency }, { compactCents: true }),
      available: format({ minor: account.availableBalance, currency: account.currency }),
    };
  };

  /** The "Note" column on the laptop table: only what Slope actually knows. */
  const note = (account: (typeof allAccounts)[number]) => {
    if (roleOf(account.type) === 'liability') {
      const u = utilisation(account);
      return u ? `${Math.round(u.fraction * 100)}% of ${u.limit}` : null;
    }
    const held = holdingsPerAccount.get(account.id) ?? 0;
    return held > 0 ? `${held} holding${held === 1 ? '' : 's'}` : null;
  };

  const hrefFor = (account: (typeof allAccounts)[number]) =>
    account.type === 'investment' ? `/portfolio/${account.id}` : `/transactions?account=${account.id}`;

  const unconfigured = !configured && (
    <p className="mt-4 text-secondary leading-normal text-text-muted">
      Connecting and updating need Plaid keys: set PLAID_CLIENT_ID and PLAID_SECRET in .env.local.
    </p>
  );

  if (items.length === 0) {
    return (
      <>
        <header className="pt-[calc(var(--safe-top)+7px)]">
          <BackLink href="/more">More</BackLink>
        </header>
        <h1 className="mt-2 text-large font-semibold tracking-[-0.02em]">Accounts</h1>
        <div className="mt-16 text-center">
          <p className="text-body text-text">No accounts connected</p>
          <p className="mx-auto mt-1 max-w-xs text-secondary leading-normal text-text-muted">
            Slope reads balances and transactions. It cannot move money.
          </p>
          {configured && (
            <div className="mx-auto mt-6 max-w-xs">
              <ConnectButton label="Connect an account" />
            </div>
          )}
        </div>
        {unconfigured}
      </>
    );
  }

  const brokenNotice = (item: (typeof ordered)[number]) =>
    item.item.status !== 'active' && (
      <div className="border-t border-hairline py-3">
        <p className="text-secondary leading-normal text-text-secondary">
          {item.institution.name} needs you to sign in again before Slope can update it.
          {item.item.lastSuccessfulSync && ` Last updated ${formatAgo(item.item.lastSuccessfulSync)}.`}
        </p>
        <div className="mt-2">
          <ConnectButton plaidItemId={item.item.id} variant="link" label={`Reconnect ${item.institution.name}`} />
        </div>
      </div>
    );

  const transitCard = transitGaps.length > 0 && (
    <section className="mt-6 rounded-control border border-warning-border bg-warning-surface p-4">
      <h2 className="text-body font-semibold text-warning">In-transit transfer detected</h2>
      <p className="mt-1 text-secondary leading-normal text-text-secondary">
        A transfer left a checking account before it landed in an investment account, creating a
        1-day dip in net worth.
      </p>
      <div className="mt-3 space-y-2.5">
        {transitGaps.map((gap) => (
          <div
            key={`${gap.laggingAccountId}:${gap.date}`}
            className="flex flex-wrap items-center justify-between gap-3 border-t border-hairline-soft pt-2.5"
          >
            <div className="min-w-0 text-secondary">
              <p className="text-text">
                {gap.outflowAccountName} → {gap.laggingAccountName}
              </p>
              <p className="text-text-muted">
                <span data-money>{format({ minor: -gap.outflowAmount, currency: gap.currency })}</span> on{' '}
                {gap.date}
              </p>
            </div>
            <form action={fixTransitGap}>
              <input type="hidden" name="accountId" value={gap.laggingAccountId} />
              <input type="hidden" name="date" value={gap.date} />
              <input type="hidden" name="balance" value={gap.suggestedBalance.toString()} />
              <button
                type="submit"
                className="min-h-[36px] rounded-control bg-control px-3 text-secondary font-medium text-text transition-colors hover:bg-inactive"
              >
                Fix snapshot
              </button>
            </form>
          </div>
        ))}
      </div>
    </section>
  );

  return (
    <>
      {/* ---------------------------------------------------------------- phone */}
      <div className="md:hidden">
        <header className="flex items-center justify-between pt-[calc(var(--safe-top)+7px)]">
          <BackLink href="/more">More</BackLink>
          {configured && <SyncButton />}
        </header>
        <div className="mt-2 flex items-baseline justify-between gap-3">
          <h1 className="text-large font-semibold tracking-[-0.02em]">Accounts</h1>
          <span className={`text-secondary ${unhealthy > 0 ? 'text-warning' : 'text-text-muted'}`}>{summary}</span>
        </div>

        {transitCard}

        {ordered.map(({ item, institution }) => {
          const rows = byItem.get(item.id) ?? [];
          return (
            <section key={item.id} className="mt-7">
              <div className="flex items-baseline justify-between pb-2">
                <h2 className="text-body font-semibold">{institution.name}</h2>
                <span className={`text-secondary ${item.status === 'active' ? 'text-text-muted' : 'text-warning'}`}>
                  {item.status === 'active'
                    ? `${rows.length} account${rows.length === 1 ? '' : 's'}`
                    : item.status === 'revoked'
                      ? 'Disconnected'
                      : 'Needs reconnecting'}
                </span>
              </div>
              <div className="[&>:last-child]:border-b [&>:last-child]:border-hairline">
                {brokenNotice({ item, institution })}
                {rows.map((account) => {
                  const owed = roleOf(account.type) === 'liability';
                  const u = owed ? utilisation(account) : null;
                  return (
                    <Link
                      key={account.id}
                      href={hrefFor(account)}
                      className="flex flex-col gap-2.5 border-t border-hairline py-3 text-text"
                    >
                      <span className="flex items-baseline justify-between gap-3">
                        <span className="flex min-w-0 flex-col gap-0.5">
                          <span className="truncate text-body">{account.name}</span>
                          <span className="truncate text-secondary text-text-muted">
                            {accountKind(account.type, account.subtype) === account.name
                              ? ''
                              : accountKind(account.type, account.subtype)}
                            {account.mask &&
                              `${accountKind(account.type, account.subtype) === account.name ? '' : ' '}···${account.mask}`}
                          </span>
                        </span>
                        <span data-money className={`shrink-0 text-body ${owed ? 'text-negative' : ''}`}>
                          {money(account.currentBalance, account.currency, owed)}
                        </span>
                      </span>
                      {u && (
                        <span className="flex items-center gap-2.5">
                          <span
                            role="img"
                            aria-label={`${Math.round(u.fraction * 100)} percent of a ${u.limit} limit used`}
                            className="block h-[3px] flex-1 rounded-bar bg-control"
                          >
                            <span
                              className="block h-full rounded-bar bg-negative"
                              style={{ width: `${Math.min(Math.max(u.fraction * 100, 1), 100)}%` }}
                            />
                          </span>
                          <span className="shrink-0 text-small text-text-muted">
                            {Math.round(u.fraction * 100)}% of {u.limit} · {u.available} available
                          </span>
                        </span>
                      )}
                    </Link>
                  );
                })}
              </div>
              {item.status === 'active' && configured && (
                <div className="mt-2.5">
                  <ConnectButton
                    plaidItemId={item.id}
                    accountSelection
                    variant="link"
                    label={`Add another ${institution.name} account`}
                  />
                </div>
              )}
            </section>
          );
        })}

        {configured && (
          <div className="mt-8">
            <ConnectButton variant="outline" label="Connect another institution" />
          </div>
        )}
        {unconfigured}
      </div>

      {/* --------------------------------------------------------------- laptop */}
      <div className="hidden md:block">
        <header className="flex flex-wrap items-center justify-between gap-6">
          <div className="flex items-baseline gap-3">
            <h1 className="text-title font-semibold tracking-[-0.01em]">Accounts</h1>
            <span className={`text-secondary ${unhealthy > 0 ? 'text-warning' : 'text-text-muted'}`}>
              {allAccounts.length} account{allAccounts.length === 1 ? '' : 's'} · {items.length} institution
              {items.length === 1 ? '' : 's'} · {summary.toLowerCase()}
            </span>
          </div>
          {configured && (
            <div className="flex items-center gap-2.5">
              <SyncButton variant="outline" />
              <ConnectButton variant="accent" label="Connect an institution" />
            </div>
          )}
        </header>

        {transitCard}

        <div className="mt-7 grid grid-cols-[1.6fr_1fr_1fr_1fr_130px] gap-4 border-b border-hairline py-2 text-small text-text-muted">
          <span>Account</span>
          <span>Type</span>
          <span>Last sync</span>
          <span>Note</span>
          <span className="text-right">Balance</span>
        </div>

        {ordered.map(({ item, institution }) => {
          const rows = byItem.get(item.id) ?? [];
          return (
            <section key={item.id}>
              <div className="flex items-baseline justify-between pb-1.5 pt-6">
                <h2 className="text-body font-semibold">{institution.name}</h2>
                {item.status === 'active' && configured && (
                  <ConnectButton
                    plaidItemId={item.id}
                    accountSelection
                    variant="link"
                    label={`Add another ${institution.name} account`}
                  />
                )}
              </div>
              <div className="[&>:last-child]:border-b [&>:last-child]:border-hairline">
                {brokenNotice({ item, institution })}
                {rows.map((account) => {
                  const owed = roleOf(account.type) === 'liability';
                  const u = owed ? utilisation(account) : null;
                  return (
                    <Link
                      key={account.id}
                      href={hrefFor(account)}
                      className="grid grid-cols-[1.6fr_1fr_1fr_1fr_130px] gap-4 border-t border-hairline py-3 text-compact text-text"
                    >
                      <span className="flex min-w-0 flex-col gap-0.5">
                        <span className="truncate">{account.name}</span>
                        <span className="truncate text-small text-text-muted">
                          {account.mask ? `···${account.mask}` : ''}
                        </span>
                      </span>
                      <span className="truncate text-text-secondary">
                        {accountKind(account.type, account.subtype)}
                      </span>
                      <span className={item.status === 'active' ? 'text-text-secondary' : 'text-warning'}>
                        {item.lastSuccessfulSync ? formatAgo(item.lastSuccessfulSync) : 'never'}
                      </span>
                      <span className="flex min-w-0 flex-col gap-1.5 text-small text-text-muted">
                        {note(account)}
                        {u && (
                          <span aria-hidden className="block h-[3px] w-[120px] rounded-bar bg-control">
                            <span
                              className="block h-full rounded-bar bg-negative"
                              style={{ width: `${Math.min(Math.max(u.fraction * 100, 1), 100)}%` }}
                            />
                          </span>
                        )}
                      </span>
                      <span data-money className={`text-right ${owed ? 'text-negative' : ''}`}>
                        {money(account.currentBalance, account.currency, owed)}
                      </span>
                    </Link>
                  );
                })}
              </div>
            </section>
          );
        })}

        {netWorth.status === 'ok' && (
          <div className="grid grid-cols-[1.6fr_1fr_1fr_1fr_130px] gap-4 pt-6 text-compact">
            <span className="text-text-secondary">Net worth</span>
            <span />
            <span />
            <span />
            <span data-money className="text-right font-medium">
              {format(netWorth.netWorth)}
            </span>
          </div>
        )}

        {unconfigured}
      </div>
    </>
  );
}
