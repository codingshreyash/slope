import { desc, eq } from 'drizzle-orm';
import { db } from '@/db';
import { accounts, transactions } from '@/db/schema';
import { Amount } from '@/components/Amount';
import { ScreenHeading } from '@/components/Placeholder';

export const dynamic = 'force-dynamic';

/**
 * A verification surface, not the real Transactions screen (spec §10). It
 * exists so synchronization can be checked by eye: enough rows to recognize,
 * the pending flag visible, and Plaid's own category shown untouched. Slope's
 * categories, rules, splits and filters are Phase 2.
 */
export default async function TransactionsPage() {
  const rows = await db
    .select({ txn: transactions, account: accounts })
    .from(transactions)
    .innerJoin(accounts, eq(accounts.id, transactions.accountId))
    .orderBy(desc(transactions.date), desc(transactions.createdAt))
    .limit(100);

  return (
    <>
      <ScreenHeading>Transactions</ScreenHeading>

      {rows.length === 0 ? (
        <div className="rounded-xl border border-border bg-card px-5 py-8">
          <h2 className="text-body font-medium">No transactions</h2>
          <p className="mt-2 text-body leading-relaxed text-text-secondary">
            Connect an institution with transaction history, then sync.
          </p>
        </div>
      ) : (
        <ul className="overflow-hidden rounded-xl border border-border bg-card">
          {rows.map(({ txn, account }) => (
            <li
              key={txn.id}
              className="flex items-baseline justify-between gap-4 border-b border-border px-5 py-3 last:border-b-0"
            >
              <span className="min-w-0">
                <span className="block truncate text-body text-text">
                  {txn.merchantName ?? txn.originalDescription}
                  {txn.pending && <span className="text-warning"> · pending</span>}
                </span>
                <span className="mt-0.5 block truncate text-label text-text-muted">
                  {txn.date} · {account.name}
                  {txn.providerCategoryPrimary ? ` · ${txn.providerCategoryPrimary}` : ''}
                </span>
              </span>
              <Amount
                minor={txn.amount}
                currency={txn.currency}
                signed
                className={`shrink-0 text-body ${txn.amount > 0n ? 'text-positive' : 'text-text'}`}
              />
            </li>
          ))}
        </ul>
      )}

      <p className="mt-5 px-1 text-label text-text-muted">
        Newest 100. Amounts use Slope&apos;s convention: money in is positive, money out is
        negative. Categories are Plaid&apos;s, retained as-is until Phase 2.
      </p>
    </>
  );
}
