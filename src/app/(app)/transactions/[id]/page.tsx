import Link from 'next/link';
import { notFound } from 'next/navigation';
import { asc, eq } from 'drizzle-orm';
import { db } from '@/db';
import { accounts, categories, transactions } from '@/db/schema';
import { Amount } from '@/components/Amount';
import { CategoryPicker } from '@/components/CategoryPicker';
import { ReimbursementSplit } from '@/components/ReimbursementSplit';
import { getSplits } from '@/lib/categories/apply';
import { format, toDecimalString } from '@/lib/money';
import { toggleExclusion } from '../actions';

export const dynamic = 'force-dynamic';

/**
 * Transaction detail (spec §10).
 *
 * A page rather than a sheet: it is linkable, it survives a refresh, and it
 * needs no client-side state machine. UI polish is Phase 3's business.
 */
export default async function TransactionPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;

  const [row] = await db
    .select({ txn: transactions, account: accounts, category: categories })
    .from(transactions)
    .innerJoin(accounts, eq(accounts.id, transactions.accountId))
    .leftJoin(categories, eq(categories.id, transactions.categoryId))
    .where(eq(transactions.id, id))
    .limit(1);

  if (!row) notFound();

  const [allCategories, splits] = await Promise.all([
    db.select().from(categories).orderBy(asc(categories.sortOrder)),
    getSplits(id),
  ]);

  const { txn, account, category } = row;

  /*
   * A sensible default for a rule: the merchant when Plaid enriched one,
   * otherwise a readable fragment of the raw description. TD's descriptions
   * carry a terminal id and a city, so the middle is the useful part — but the
   * owner can edit it, because only they know which part identifies the place.
   */
  const suggestedRule = txn.merchantName ?? guessRuleValue(txn.originalDescription);

  return (
    <>
      <p className="mb-4">
        <Link href="/transactions" className="text-label text-text-muted">
          ← Transactions
        </Link>
      </p>

      <section className="rounded-xl border border-border bg-card px-5 py-5">
        <h1 className="text-body font-medium text-text">
          {txn.merchantName ?? txn.originalDescription}
        </h1>
        <p data-money className="mt-2 text-metric font-semibold tracking-tight text-text">
          <Amount minor={txn.amount} currency={txn.currency} signed />
        </p>

        <dl className="mt-4 space-y-2 border-t border-border pt-4 text-body">
          <div className="flex justify-between gap-4">
            <dt className="text-text-muted">Date</dt>
            <dd className="text-text">{txn.date}</dd>
          </div>
          <div className="flex justify-between gap-4">
            <dt className="text-text-muted">Account</dt>
            <dd className="truncate text-text">{account.name}</dd>
          </div>
          <div className="flex justify-between gap-4">
            <dt className="text-text-muted">Category</dt>
            <dd className="text-text">
              {category?.name ?? 'Uncategorized'}
              {txn.categorySource ? (
                <span className="text-text-muted"> · {txn.categorySource}</span>
              ) : null}
            </dd>
          </div>
          {txn.pending && (
            <div className="flex justify-between gap-4">
              <dt className="text-text-muted">Status</dt>
              <dd className="text-warning">Pending</dd>
            </div>
          )}
          <div className="flex justify-between gap-4">
            <dt className="shrink-0 text-text-muted">Description</dt>
            <dd className="text-right text-text-secondary">{txn.originalDescription}</dd>
          </div>
        </dl>
      </section>

      <CategoryPicker
        transactionId={txn.id}
        currentSlug={category?.slug ?? 'uncategorized'}
        categories={allCategories.map((c) => ({ slug: c.slug, name: c.name, kind: c.kind }))}
        suggestedRule={suggestedRule}
      />

      <ReimbursementSplit
        transactionId={txn.id}
        currency={txn.currency}
        magnitude={toDecimalString({
          minor: txn.amount < 0n ? -txn.amount : txn.amount,
          currency: txn.currency,
        })}
        formatted={format({
          minor: txn.amount < 0n ? -txn.amount : txn.amount,
          currency: txn.currency,
        })}
        splits={splits.map((s) => ({
          id: s.id,
          amount: format({ minor: s.amount, currency: txn.currency }),
          categoryName: s.categoryName,
          categoryKind: s.categoryKind,
        }))}
      />

      <form action={toggleExclusion} className="mt-4">
        <input type="hidden" name="transactionId" value={txn.id} />
        <input type="hidden" name="excluded" value={String(!txn.excludedFromSpending)} />
        <button
          type="submit"
          className="w-full rounded-lg border border-border bg-card px-4 py-3 text-body text-text active:bg-card-active"
        >
          {txn.excludedFromSpending ? 'Include in spending' : 'Exclude from spending'}
        </button>
        <p className="mt-2 px-1 text-label leading-relaxed text-text-muted">
          Excluded transactions stay in this history but are left out of income and
          spending totals.
        </p>
      </form>
    </>
  );
}

/**
 * Pull a plausible merchant fragment out of a raw bank description.
 *
 * Deliberately crude and always editable. Guessing well is not the point —
 * giving the owner a starting point they can correct is.
 */
function guessRuleValue(description: string): string {
  return description
    .replace(/^(VISA\s+)?DDA\s+(PUR\s+)?(AP\s+)?\d*\s*/i, '')
    .replace(/\s+\d{4,}.*$/, '')
    .trim()
    .slice(0, 40);
}
