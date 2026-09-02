import { asc, eq } from 'drizzle-orm';
import { db } from '@/db';
import { accounts, institutions, plaidItems } from '@/db/schema';
import { Amount } from '@/components/Amount';
import { ConnectButton } from '@/components/ConnectButton';
import { SyncButton } from '@/components/SyncButton';
import { ScreenHeading } from '@/components/Placeholder';
import { isPlaidConfigured } from '@/lib/plaid/client';

export const dynamic = 'force-dynamic';

const STATUS_LABEL: Record<string, { text: string; className: string }> = {
  active: { text: 'Connected', className: 'text-text-muted' },
  reconnect_required: { text: 'Reconnect required', className: 'text-warning' },
  revoked: { text: 'Disconnected', className: 'text-negative' },
};

export default async function AccountsPage() {
  const items = await db
    .select({ item: plaidItems, institution: institutions })
    .from(plaidItems)
    .innerJoin(institutions, eq(institutions.id, plaidItems.institutionId))
    .orderBy(asc(institutions.name));

  const allAccounts = await db.select().from(accounts).orderBy(asc(accounts.name));
  const byItem = new Map<string, typeof allAccounts>();
  for (const account of allAccounts) {
    {
      const bucket = byItem.get(account.plaidItemId);
      if (bucket) bucket.push(account);
      else byItem.set(account.plaidItemId, [account]);
    }
  }

  return (
    <>
      <div className="mb-5 flex items-baseline justify-between">
        <ScreenHeading>Accounts</ScreenHeading>
        {items.length > 0 && <SyncButton />}
      </div>

      {!isPlaidConfigured() && (
        <p className="mb-5 rounded-xl border border-border bg-card px-5 py-4 text-body text-warning">
          Plaid is not configured. Add PLAID_CLIENT_ID and PLAID_SECRET to .env.local.
        </p>
      )}

      {items.length === 0 ? (
        <div className="rounded-xl border border-border bg-card px-5 py-8">
          <h2 className="text-body font-medium">No institutions connected</h2>
          <p className="mt-2 mb-5 text-body leading-relaxed text-text-secondary">
            Connect a bank or brokerage to pull in balances, transactions and holdings.
            Slope has read-only access and cannot move money.
          </p>
          <ConnectButton />
        </div>
      ) : (
        <div className="space-y-4">
          {items.map(({ item, institution }) => {
            const status = STATUS_LABEL[item.status] ?? STATUS_LABEL.active;
            const rows = byItem.get(item.id) ?? [];

            return (
              <section key={item.id} className="overflow-hidden rounded-xl border border-border bg-card">
                <header className="flex items-start justify-between gap-3 border-b border-border px-5 py-4">
                  <div>
                    <h2 className="text-body font-medium text-text">{institution.name}</h2>
                    <p className={`mt-0.5 text-label ${status.className}`}>
                      {status.text}
                      {item.errorCode ? ` · ${item.errorCode}` : ''}
                      {item.lastSuccessfulSync
                        ? ` · synced ${item.lastSuccessfulSync.toLocaleString('en-US', {
                            dateStyle: 'medium',
                            timeStyle: 'short',
                          })}`
                        : ' · never synced'}
                    </p>
                  </div>
                  {item.status === 'active' ? (
                    <div className="flex shrink-0 flex-col items-end gap-2">
                      <SyncButton plaidItemId={item.id} />
                      {/*
                        Accounts skipped at link time can be added later without
                        making a second connection to the same institution.
                      */}
                      <ConnectButton
                        plaidItemId={item.id}
                        accountSelection
                        label="Add accounts"
                        variant="secondary"
                      />
                    </div>
                  ) : (
                    <ConnectButton plaidItemId={item.id} label="Reconnect" variant="secondary" />
                  )}
                </header>

                {rows.length === 0 ? (
                  <p className="px-5 py-4 text-body text-text-muted">No accounts yet.</p>
                ) : (
                  <ul>
                    {rows.map((account) => (
                      <li
                        key={account.id}
                        className="flex items-baseline justify-between gap-4 border-b border-border px-5 py-3 last:border-b-0"
                      >
                        <span className="min-w-0">
                          {/* The name truncates; the mask does not, since it is
                              how the account is told apart from its siblings. */}
                          <span className="flex items-baseline gap-1 text-body text-text">
                            <span className="truncate">{account.name}</span>
                            {account.mask ? (
                              <span className="shrink-0 text-text-muted">····{account.mask}</span>
                            ) : null}
                          </span>
                          <span className="mt-0.5 block text-label text-text-muted">
                            {account.type}
                            {account.subtype ? ` · ${account.subtype}` : ''}
                          </span>
                        </span>
                        <span className="shrink-0 text-right">
                          <Amount
                            minor={account.currentBalance}
                            currency={account.currency}
                            className="block text-body text-text"
                          />
                          {account.availableBalance !== null &&
                            account.availableBalance !== account.currentBalance && (
                              <span className="mt-0.5 block text-label text-text-muted">
                                <Amount
                                  minor={account.availableBalance}
                                  currency={account.currency}
                                />{' '}
                                available
                              </span>
                            )}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            );
          })}

          <div className="pt-1">
            <ConnectButton label="Connect another institution" />
          </div>
        </div>
      )}

      <p className="mt-5 px-1 text-label leading-relaxed text-text-muted">
        Balances are shown exactly as the institution reports them — a credit-card balance is
        an amount owed, not a negative asset. Net worth flips that sign once, on Home.
      </p>
    </>
  );
}
