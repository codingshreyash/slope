import Link from 'next/link';
import { notFound } from 'next/navigation';
import { and, asc, desc, eq, ne } from 'drizzle-orm';
import { db } from '@/db';
import { accounts, categories, transactions } from '@/db/schema';
import { BackLink } from '@/components/BackLink';
import { CategoryPicker } from '@/components/CategoryPicker';
import { ReimbursementSplit } from '@/components/ReimbursementSplit';
import { SectionHeader } from '@/components/Row';
import { Switch, SwitchRow } from '@/components/Switch';
import { getSplits } from '@/lib/categories/apply';
import { wantsSplitPrompt } from '@/lib/categories/split-prompt';
import { env } from '@/lib/env';
import { todayInTimeZone } from '@/lib/dates';
import { format, toDecimalString } from '@/lib/money';
import { setAlwaysRule, toggleExclusion } from '../actions';
import { findRule } from '@/lib/categories/rules';

export const dynamic = 'force-dynamic';

/**
 * Transaction detail.
 *
 * A page rather than a sheet: it is linkable, it survives a refresh, and it
 * needs no client-side state machine. The category is the primary action and
 * sits directly under the figure; everything that is merely a fact about the
 * charge is below the two decisions.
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
  const { txn, account, category } = row;

  const [allCategories, splits, [nextUncategorized]] = await Promise.all([
    db.select().from(categories).orderBy(asc(categories.sortOrder)),
    getSplits(id),
    // The next one still waiting, newest first, so this walks the same order
    // as the Needs category filter.
    db
      .select({ id: transactions.id })
      .from(transactions)
      .innerJoin(categories, eq(categories.id, transactions.categoryId))
      .where(and(eq(categories.kind, 'uncategorized'), ne(transactions.id, id)))
      .orderBy(desc(transactions.date), desc(transactions.createdAt))
      .limit(1),
  ]);

  const name = txn.merchantName ?? txn.originalDescription;
  /*
   * A sensible default for a rule: the merchant when Plaid enriched one,
   * otherwise a readable fragment of the raw description.
   */
  const ruleMatch = txn.merchantName ?? guessRuleValue(txn.originalDescription);
  const ruleable = category && !['transfer', 'uncategorized'].includes(category.slug);
  const hasRule = ruleable ? await findRule(category.slug, ruleMatch) : false;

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
      magnitude={toDecimalString({ minor: txn.amount < 0n ? -txn.amount : txn.amount, currency: txn.currency })}
      formatted={format({ minor: txn.amount < 0n ? -txn.amount : txn.amount, currency: txn.currency })}
      suggest={suggestSplit}
      splits={splits.map((s) => ({
        id: s.id,
        amount: format({ minor: s.amount, currency: txn.currency }),
        categoryName: s.categoryName,
        categoryKind: s.categoryKind,
      }))}
    />
  );

  const SOURCE: Record<string, string> = {
    manual: 'Set by you',
    rule: 'By a rule',
    provider: "Your bank's guess",
    history: 'Like your other charges here',
    split: 'Kept with its split',
    transfer: 'Between your accounts',
  };

  const positive = txn.amount > 0n && category?.kind === 'income';

  return (
    <>
      <header className="flex items-center justify-between pt-[calc(var(--safe-top)+7px)]">
        <BackLink href="/transactions">Transactions</BackLink>
        {txn.pending && <span className="text-secondary text-text-muted">Pending</span>}
      </header>

      <section className="pt-[22px]">
        <span className="text-body text-text-secondary">{name}</span>
        <h1 data-money className={`mt-1 text-hero font-semibold tracking-[-0.03em] ${positive ? 'text-positive' : ''}`}>
          {format({ minor: txn.amount, currency: txn.currency }, { signed: true })}
        </h1>
        <p className="mt-1.5 text-body text-text-secondary">
          {formatLongDay(txn.date)} · {account.name}
          {account.mask && ` ···${account.mask}`}
        </p>
      </section>

      {/* The category is why someone opens this screen, so it comes first. */}
      <section className="mt-7">
        <SectionHeader className="pb-2.5" aside={
          txn.categorySource && <span className="text-secondary text-text-muted">{SOURCE[txn.categorySource]}</span>
        }>
          Category
        </SectionHeader>
        <CategoryPicker
          transactionId={txn.id}
          currentSlug={category?.slug ?? 'uncategorized'}
          categories={allCategories.map((c) => ({ slug: c.slug, name: c.name, kind: c.kind }))}
        />
      </section>

      <section className="mt-6 [&>:last-child]:border-b [&>:last-child]:border-hairline">
        {ruleable && (
          <SwitchRow title={`Always file ${ruleMatch} as ${category.name}`} detail="Past charges too">
            <form action={setAlwaysRule}>
              <input type="hidden" name="on" value={String(!hasRule)} />
              <input type="hidden" name="match" value={ruleMatch} />
              <input type="hidden" name="categorySlug" value={category.slug} />
              <Switch checked={hasRule} label={`Always file ${ruleMatch} as ${category.name}`} />
            </form>
          </SwitchRow>
        )}
        <SwitchRow
          title="Leave out of cash flow"
          detail="For one-offs that would distort the month"
        >
          <form action={toggleExclusion}>
            <input type="hidden" name="transactionId" value={txn.id} />
            <input type="hidden" name="excluded" value={String(!txn.excludedFromSpending)} />
            <Switch checked={txn.excludedFromSpending} label="Leave out of cash flow" />
          </form>
        </SwitchRow>
      </section>

      <section className="mt-7">
        <SectionHeader className="mb-2">Details</SectionHeader>
        <div className="[&>:last-child]:border-b [&>:last-child]:border-hairline">
          <Detail label="On statement">
            <span className="font-mono text-secondary">{txn.originalDescription}</span>
          </Detail>
          {bankCategory(txn.providerCategoryDetailed, txn.providerCategoryPrimary) && (
            <Detail label="Bank's category">
              {bankCategory(txn.providerCategoryDetailed, txn.providerCategoryPrimary)}
            </Detail>
          )}
          {txn.transferPairId && <Detail label="Matched">The other side of this transfer</Detail>}
        </div>
      </section>

      {/*
        Secondary actions are text links, never buttons. Only the ones Slope
        can actually carry out appear: there is no note field and no receipt
        store, and a control that cannot do anything should not be offered.
      */}
      <div className="mt-5 flex flex-wrap items-start gap-x-5 gap-y-3 text-compact font-medium">
        {split}
        {nextUncategorized && category?.kind === 'uncategorized' && (
          <Link href={`/transactions/${nextUncategorized.id}`} className="text-accent">
            Next uncategorized
          </Link>
        )}
        <Link
          href={`/transactions?q=${encodeURIComponent(txn.merchantName ?? name)}`}
          className="ml-auto text-text-secondary"
        >
          All {txn.merchantName ?? 'like this'}
        </Link>
      </div>
    </>
  );
}

function Detail({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex justify-between gap-4 border-t border-hairline py-[11px]">
      <span className="shrink-0 text-body text-text-secondary">{label}</span>
      <span className="text-right text-body text-text">{children}</span>
    </div>
  );
}

/** Plaid's own category, written as words rather than SCREAMING_SNAKE. */
function bankCategory(detailed: string | null, primary: string | null): string | null {
  const raw = detailed ?? primary;
  if (!raw) return null;
  const words = raw.toLowerCase().replace(/_/g, ' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/**
 * Pull a plausible merchant fragment out of a raw bank description.
 *
 * Deliberately crude. Guessing well is not the point — giving the owner a
 * starting point is, and the rule switch names exactly what it will match.
 */
function guessRuleValue(description: string): string {
  return description
    .replace(/^(VISA\s+)?DDA\s+(PUR\s+)?(AP\s+)?\d*\s*/i, '')
    .replace(/\s+\d{4,}.*$/, '')
    .trim()
    .slice(0, 40);
}

/**
 * "Monday, Nov 9" — a financial date, so formatted in UTC.
 *
 * Long weekday, short month: the weekday is what someone recognises a charge
 * by, and spelling out "November" as well pushed the account name onto a
 * second line on a 390px screen.
 */
function formatLongDay(date: string): string {
  return new Date(`${date}T00:00:00Z`).toLocaleDateString('en-US', {
    weekday: 'long',
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  });
}
