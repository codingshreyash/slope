import Link from 'next/link';
import { desc, eq, sql } from 'drizzle-orm';
import { db } from '@/db';
import { accounts, categories, transactions } from '@/db/schema';
import { Amount } from '@/components/Amount';
import { ScreenHeading } from '@/components/Placeholder';

export const dynamic = 'force-dynamic';

/**
 * A verification surface, not the real Transactions screen (spec §10). It
 * exists so synchronization can be checked by eye: enough rows to recognize,
 * the pending flag visible, and Plaid's own category shown untouched. Slope's
 * categories, rules, splits and filters are Phase 2.
 */
export default async function TransactionsPage({
  searchParams,
}: {
  searchParams: Promise<{ filter?: string }>;
}) {
  const { filter } = await searchParams;
  const onlyUncategorized = filter === 'uncategorized';

  const rows = await db
    .select({ txn: transactions, account: accounts, category: categories })
    .from(transactions)
    .innerJoin(accounts, eq(accounts.id, transactions.accountId))
    .leftJoin(categories, eq(categories.id, transactions.categoryId))
    .where(onlyUncategorized ? eq(categories.kind, 'uncategorized') : undefined)
    .orderBy(desc(transactions.date), desc(transactions.createdAt))
    .limit(100);

  const [counts] = await db
    .select({
      total: sql<number>`count(*)::int`,
      uncategorized: sql<number>`count(*) filter (where ${categories.kind} = 'uncategorized')::int`,
    })
    .from(transactions)
    .leftJoin(categories, eq(categories.id, transactions.categoryId));

  return (
    <>
      <ScreenHeading>Transactions</ScreenHeading>

      <nav className="mb-4 flex gap-2" aria-label="Filter">
        <Link
          href="/transactions"
          aria-current={onlyUncategorized ? undefined : 'page'}
          className={`rounded-lg border px-3 py-1.5 text-label font-medium ${
            onlyUncategorized
              ? 'border-border bg-card text-text-muted'
              : 'border-border bg-card-active text-text'
          }`}
        >
          All {counts?.total ?? 0}
        </Link>
        <Link
          href="/transactions?filter=uncategorized"
          aria-current={onlyUncategorized ? 'page' : undefined}
          className={`rounded-lg border px-3 py-1.5 text-label font-medium ${
            onlyUncategorized
              ? 'border-border bg-card-active text-text'
              : 'border-border bg-card text-text-muted'
          }`}
        >
          Uncategorized {counts?.uncategorized ?? 0}
        </Link>
      </nav>

      {rows.length === 0 ? (
        <div className="rounded-xl border border-border bg-card px-5 py-8">
          <h2 className="text-body font-medium">
            {onlyUncategorized ? 'Nothing needs a category' : 'No transactions'}
          </h2>
          <p className="mt-2 text-body leading-relaxed text-text-secondary">
            {onlyUncategorized
              ? 'Every transaction has been classified.'
              : 'Connect an institution with transaction history, then sync.'}
          </p>
        </div>
      ) : (
        <ul className="overflow-hidden rounded-xl border border-border bg-card">
          {rows.map(({ txn, account, category }) => (
            <li key={txn.id} className="border-b border-border last:border-b-0">
              <Link
                href={`/transactions/${txn.id}`}
                className="flex items-baseline justify-between gap-4 px-5 py-3 transition-colors active:bg-card-active"
              >
              <span className="min-w-0">
                <span className="block truncate text-body text-text">
                  {txn.merchantName ?? txn.originalDescription}
                  {txn.pending && <span className="text-warning"> · pending</span>}
                </span>
                <span className="mt-0.5 block truncate text-label text-text-muted">
                  {txn.date} · {account.name}
                  {category ? ` · ${category.name}` : ''}
                  {txn.excludedFromSpending ? ' · excluded' : ''}
                </span>
              </span>
              <Amount
                minor={txn.amount}
                currency={txn.currency}
                signed
                className={`shrink-0 text-body ${
                  category?.kind === 'transfer' || category?.kind === 'uncategorized'
                    ? 'text-text-secondary'
                    : txn.amount > 0n
                      ? 'text-positive'
                      : 'text-text'
                }`}
              />
              </Link>
            </li>
          ))}
        </ul>
      )}

      <p className="mt-5 px-1 text-label leading-relaxed text-text-muted">
        Newest 100. Money in is positive, money out is negative. Green marks income;
        transfers and uncategorized rows are greyed because they count as neither income
        nor spending. Editing categories and creating rules arrive with Settings.
      </p>
    </>
  );
}
