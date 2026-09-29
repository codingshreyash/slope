import { wantsSplitPrompt } from '@/lib/categories/split-prompt';
import { env } from '@/lib/env';
import { todayInTimeZone } from '@/lib/dates';
import { BackLink } from '@/components/BackLink';
import { notFound } from 'next/navigation';
import { and, asc, desc, eq, ne } from 'drizzle-orm';
import { db } from '@/db';
import { accounts, categories, transactions } from '@/db/schema';
import { ListGroup, ListRow } from '@/components/ListRow';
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
 * needs no client-side state machine.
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

  const [allCategories, splits, [nextUncategorized]] = await Promise.all([
    db.select().from(categories).orderBy(asc(categories.sortOrder)),
    getSplits(id),
    // The next one still waiting, newest first, so "Next" walks the same
    // order as the Needs category filter.
    db
      .select({ id: transactions.id })
      .from(transactions)
      .innerJoin(categories, eq(categories.id, transactions.categoryId))
      .where(and(eq(categories.kind, 'uncategorized'), ne(transactions.id, id)))
      .orderBy(desc(transactions.date), desc(transactions.createdAt))
      .limit(1),
  ]);

  const { txn, account, category } = row;

  /*
   * A sensible default for a rule: the merchant when Plaid enriched one,
   * otherwise a readable fragment of the raw description. TD's descriptions
   * carry a terminal id and a city, so the middle is the useful part — but the
   * owner can edit it, because only they know which part identifies the place.
   */
  const suggestedRule = txn.merchantName ?? guessRuleValue(txn.originalDescription);

  const suggestSplit = wantsSplitPrompt(
    {
      categorySlug: category?.slug ?? null,
      amount: txn.amount,
      date: txn.date,
      dismissed: txn.splitPromptDismissed,
      alreadySplit: splits.length > 0,
    },
    todayInTimeZone(env().SLOPE_TZ),
  );

  const split = (txn.amount < 0n || splits.length > 0) && (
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
        suggest={suggestSplit}
        splits={splits.map((s) => ({
          id: s.id,
          amount: format({ minor: s.amount, currency: txn.currency }),
          categoryName: s.categoryName,
          categoryKind: s.categoryKind,
        }))}
      />
      );

  const source: Record<string, string> = {
    manual: 'set by you',
    rule: 'by a rule',
    provider: 'from your bank',
    history: 'like your other charges here',
    split: 'kept with its split',
    transfer: 'between your accounts',
  };

  return (
    <>
      <BackLink href="/transactions">Transactions</BackLink>

      <section>
        <h1 className="text-body font-medium text-text-secondary">
          {txn.merchantName ?? txn.originalDescription}
        </h1>
        <p
          data-money
          className={`mt-1 text-hero font-semibold tracking-tight ${txn.amount > 0n && category?.kind === 'income' ? 'text-positive' : 'text-text'}`}
        >
          {format({ minor: txn.amount, currency: txn.currency }, { signed: true })}
        </p>
        <p className="mt-1.5 text-[13px] text-text-muted">
          {txn.pending && <span className="text-text-secondary">Pending · </span>}
          {formatLongDay(txn.date)}
        </p>
      </section>

      <div className="mt-8">
        <ListGroup>
          <ListRow title="Account" value={account.name} valueDetail={account.mask ? `·${account.mask}` : undefined} />
          <ListRow
            title="Category"
            value={category?.kind === 'uncategorized' || !category ? <span className="text-warning">Needs category</span> : category.name}
            valueDetail={txn.categorySource ? source[txn.categorySource] : undefined}
          />
          <ListRow title="On statement" detail={txn.originalDescription} wrap />
        </ListGroup>
      </div>

      {/*
        Only money out can have been partly someone else's. When the charge
        looks shared, the question comes before the category, which is
        already right; splitting is why the owner is here.
      */}
      {suggestSplit && split}

      <CategoryPicker
        transactionId={txn.id}
        currentSlug={category?.slug ?? 'uncategorized'}
        categories={allCategories.map((c) => ({ slug: c.slug, name: c.name, kind: c.kind }))}
        suggestedRule={suggestedRule}
        nextUncategorizedId={nextUncategorized?.id ?? null}
      />

      {!suggestSplit && split}

      <form action={toggleExclusion} className="mt-8">
        <input type="hidden" name="transactionId" value={txn.id} />
        <input type="hidden" name="excluded" value={String(!txn.excludedFromSpending)} />
        <button
          type="submit"
          className="flex min-h-12 w-full items-center justify-center rounded-xl bg-card px-4 text-body text-text active:bg-card-active"
        >
          {txn.excludedFromSpending ? 'Count in income and spending' : 'Leave out of income and spending'}
        </button>
        <p className="mt-2 px-1 text-[13px] leading-relaxed text-text-muted">
          {txn.excludedFromSpending
            ? 'Left out of totals. It stays in your history.'
            : 'For one-offs that would distort a month, like a deposit you are holding for someone.'}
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

/** "Sunday, September 20, 2026" — a financial date, so formatted in UTC. */
function formatLongDay(date: string): string {
  return new Date(`${date}T00:00:00Z`).toLocaleDateString('en-US', {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC',
  });
}
