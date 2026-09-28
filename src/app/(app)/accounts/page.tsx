import { asc, eq } from 'drizzle-orm';
import { db } from '@/db';
import { accounts, institutions, plaidItems } from '@/db/schema';
import { BackLink } from '@/components/BackLink';
import { ConnectButton } from '@/components/ConnectButton';
import { ListGroup, ListRow } from '@/components/ListRow';
import { SyncButton } from '@/components/SyncButton';
import { isPlaidConfigured } from '@/lib/plaid/client';
import { roleOf } from '@/lib/networth/compute';
import { format } from '@/lib/money';
import { accountKind, formatAgo } from '@/lib/format';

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
  const items = await db
    .select({ item: plaidItems, institution: institutions })
    .from(plaidItems)
    .innerJoin(institutions, eq(institutions.id, plaidItems.institutionId))
    .orderBy(asc(institutions.name));

  const allAccounts = await db.select().from(accounts).orderBy(asc(accounts.name));
  const byItem = new Map<string, typeof allAccounts>();
  for (const account of allAccounts) {
    const bucket = byItem.get(account.plaidItemId);
    if (bucket) bucket.push(account);
    else byItem.set(account.plaidItemId, [account]);
  }

  // Broken connections first: they are the reason to be on this screen.
  const ordered = [...items].sort((a, b) => Number(a.item.status === 'active') - Number(b.item.status === 'active'));
  const configured = isPlaidConfigured();

  return (
    <>
      <BackLink href="/more">More</BackLink>
      <div className="flex items-center justify-between gap-4">
        <h1 className="text-metric font-semibold tracking-tight text-text">Accounts</h1>
        {items.length > 0 && configured && <SyncButton />}
      </div>

      {!configured && (
        <p className="mt-4 text-[13px] leading-relaxed text-text-muted">
          Connecting and updating need Plaid keys: set PLAID_CLIENT_ID and PLAID_SECRET in
          .env.local.
        </p>
      )}

      {items.length === 0 ? (
        <div className="mt-16 text-center">
          <p className="text-body text-text">No accounts connected</p>
          <p className="mx-auto mt-1 max-w-xs text-[13px] leading-relaxed text-text-muted">
            Slope reads balances and transactions. It cannot move money.
          </p>
          <div className="mx-auto mt-6 max-w-xs">
            <ConnectButton label="Connect an account" />
          </div>
        </div>
      ) : (
        <div className="mt-6 space-y-8">
          {ordered.map(({ item, institution }) => {
            const rows = byItem.get(item.id) ?? [];
            const healthy = item.status === 'active';
            const updated = item.lastSuccessfulSync ? `Updated ${formatAgo(item.lastSuccessfulSync)}` : 'Not updated yet';

            return (
              <ListGroup
                key={item.id}
                title={institution.name}
                action={
                  <span className={`text-[13px] ${healthy ? 'text-text-muted' : 'text-warning'}`}>
                    {healthy ? updated : item.status === 'revoked' ? 'Disconnected' : 'Needs reconnecting'}
                  </span>
                }
              >
                {!healthy && (
                  <div className="px-4 py-3">
                    <p className="text-[13px] leading-relaxed text-text-secondary">
                      {institution.name} needs you to sign in again before Slope can update it.
                      {item.lastSuccessfulSync && ` Last updated ${formatAgo(item.lastSuccessfulSync)}.`}
                    </p>
                    <div className="mt-3">
                      <ConnectButton plaidItemId={item.id} label={`Reconnect ${institution.name}`} />
                    </div>
                  </div>
                )}

                {rows.map((account) => {
                  const owed = roleOf(account.type) === 'liability';
                  const money = (minor: bigint | null) =>
                    minor !== null && account.currency ? format({ minor, currency: account.currency }) : '—';
                  return (
                    <ListRow
                      key={account.id}
                      href={account.type === 'investment' ? `/portfolio/${account.id}` : `/transactions?account=${account.id}`}
                      title={
                        <>
                          {account.name}
                          {account.mask && <span className="text-text-muted"> ·{account.mask}</span>}
                        </>
                      }
                      // The name often is the kind ("401(k)", "Savings"); say it once.
                      detail={accountKind(account.type, account.subtype) === account.name ? undefined : accountKind(account.type, account.subtype)}
                      value={money(account.currentBalance)}
                      valueDetail={
                        owed
                          ? account.availableBalance !== null
                            ? `owed · ${money(account.availableBalance)} left`
                            : 'owed'
                          : account.availableBalance !== null && account.availableBalance !== account.currentBalance
                            ? `${money(account.availableBalance)} available`
                            : undefined
                      }
                    />
                  );
                })}

                {healthy && configured && (
                  <div className="flex items-center justify-between gap-3 px-4 py-2">
                    <ConnectButton plaidItemId={item.id} accountSelection label="Add accounts" variant="secondary" />
                  </div>
                )}
              </ListGroup>
            );
          })}

          {configured && (
            <div>
              <ConnectButton label="Connect another institution" variant="secondary" />
            </div>
          )}
        </div>
      )}
    </>
  );
}
