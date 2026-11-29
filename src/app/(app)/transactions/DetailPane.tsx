import { asc, eq } from 'drizzle-orm';
import { db } from '@/db';
import { accounts, categories, transactions } from '@/db/schema';
import { CategoryPicker } from '@/components/CategoryPicker';
import { ReimbursementSplit } from '@/components/ReimbursementSplit';
import { Switch } from '@/components/Switch';
import { getSplits } from '@/lib/categories/apply';
import { findRule } from '@/lib/categories/rules';
import { wantsSplitPrompt } from '@/lib/categories/split-prompt';
import { todayInTimeZone } from '@/lib/dates';
import { env } from '@/lib/env';
import { format, toDecimalString } from '@/lib/money';
import { formatWeekdayDayLong } from '@/lib/format';
import { setAlwaysRule, toggleExclusion } from './actions';

/**
 * The laptop ledger's right-hand pane.
 *
 * The same decisions as the phone's detail page, at laptop density, rendered
 * on the server from the `selected` search param — so a chosen transaction is
 * a URL that can be linked, reloaded and navigated back to, rather than client
 * state that evaporates.
 */
export async function TransactionDetailPane({ id }: { id: string }) {
  const [row] = await db
    .select({ txn: transactions, account: accounts, category: categories })
    .from(transactions)
    .innerJoin(accounts, eq(accounts.id, transactions.accountId))
    .leftJoin(categories, eq(categories.id, transactions.categoryId))
    .where(eq(transactions.id, id))
    .limit(1);

  if (!row) {
    return <p className="text-compact text-text-muted">That transaction is no longer here.</p>;
  }

  const { txn, account, category } = row;
  const [allCategories, splits] = await Promise.all([
    db.select().from(categories).orderBy(asc(categories.sortOrder)),
    getSplits(id),
  ]);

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

  const absAmount = txn.amount < 0n ? -txn.amount : txn.amount;

  const name = txn.merchantName ?? txn.originalDescription;
  const ruleMatch = txn.merchantName ?? name.slice(0, 40);
  const ruleable = category && !['transfer', 'uncategorized'].includes(category.slug);
  const hasRule = ruleable ? await findRule(category.slug, ruleMatch) : false;

  const neutral =
    category?.kind === 'transfer' || category?.kind === 'uncategorized' || category?.kind === 'reimbursement';

  const SOURCE: Record<string, string> = {
    manual: 'Set by you',
    rule: 'By a rule',
    provider: "Your bank's guess",
    history: 'Like your other charges here',
    split: 'Kept with its split',
    transfer: 'Between your accounts',
  };

  return (
    <>
      <span className="text-body text-text-secondary">{name}</span>
      <p
        data-money
        className={`mt-1 text-detail-hero font-semibold tracking-[-0.03em] ${
          neutral ? 'text-text-secondary' : txn.amount > 0n ? 'text-positive' : 'text-text'
        }`}
      >
        {format({ minor: txn.amount, currency: txn.currency }, { signed: true })}
      </p>
      <p className="mt-2 text-secondary text-text-secondary">
        {txn.pending ? 'Pending' : 'Posted'} · {formatWeekdayDayLong(txn.date)} · {account.name}
        {account.mask && ` ···${account.mask}`}
      </p>

      <div className="mt-6 flex items-baseline justify-between">
        <span className="text-secondary font-medium text-text-secondary">Category</span>
        {txn.categorySource && <span className="text-small text-text-muted">{SOURCE[txn.categorySource]}</span>}
      </div>
      <div className="mt-2.5">
        <CategoryPicker
          transactionId={txn.id}
          currentSlug={category?.slug ?? 'uncategorized'}
          categories={allCategories.map((c) => ({ slug: c.slug, name: c.name, kind: c.kind }))}
          size="sm"
        />
      </div>

      <div className="mt-5 [&>:last-child]:border-b [&>:last-child]:border-hairline">
        {ruleable && (
          <div className="flex items-center justify-between gap-3 border-t border-hairline py-3">
            <span className="flex min-w-0 flex-col gap-0.5">
              <span className="text-compact">
                Always file {ruleMatch} as {category.name}
              </span>
              <span className="text-small text-text-muted">Past charges too</span>
            </span>
            <form action={setAlwaysRule}>
              <input type="hidden" name="on" value={String(!hasRule)} />
              <input type="hidden" name="match" value={ruleMatch} />
              <input type="hidden" name="categorySlug" value={category.slug} />
              <Switch size="sm" checked={hasRule} label={`Always file ${ruleMatch} as ${category.name}`} />
            </form>
          </div>
        )}
        <div className="flex items-center justify-between gap-3 border-t border-hairline py-3">
          <span className="flex min-w-0 flex-col gap-0.5">
            <span className="text-compact">Leave out of cash flow</span>
            <span className="text-small text-text-muted">For one-offs that would distort the month</span>
          </span>
          <form action={toggleExclusion}>
            <input type="hidden" name="transactionId" value={txn.id} />
            <input type="hidden" name="excluded" value={String(!txn.excludedFromSpending)} />
            <Switch size="sm" checked={txn.excludedFromSpending} label="Leave out of cash flow" />
          </form>
        </div>
      </div>

      {(txn.amount < 0n || splits.length > 0) && (
        <div className="mt-4">
          <ReimbursementSplit
            transactionId={txn.id}
            currency={txn.currency}
            magnitude={toDecimalString({ minor: absAmount, currency: txn.currency })}
            formatted={format({ minor: absAmount, currency: txn.currency })}
            suggest={suggestSplit}
            splits={splits.map((s) => ({
              id: s.id,
              amount: format({ minor: s.amount, currency: txn.currency }),
              categoryName: s.categoryName,
              categoryKind: s.categoryKind,
            }))}
          />
        </div>
      )}

      <div className="mt-[18px] [&>:last-child]:border-b [&>:last-child]:border-hairline">
        <div className="flex justify-between gap-4 border-t border-hairline py-[9px] text-secondary">
          <span className="shrink-0 text-text-secondary">On statement</span>
          <span className="truncate text-right font-mono text-small">{txn.originalDescription}</span>
        </div>
        {bankCategory(txn.providerCategoryDetailed, txn.providerCategoryPrimary) && (
          <div className="flex justify-between gap-4 border-t border-hairline py-[9px] text-secondary">
            <span className="shrink-0 text-text-secondary">Bank&rsquo;s category</span>
            <span className="text-right">
              {bankCategory(txn.providerCategoryDetailed, txn.providerCategoryPrimary)}
            </span>
          </div>
        )}
      </div>

      <a
        href={`/transactions/${txn.id}`}
        className="mt-[18px] inline-block text-secondary font-medium text-accent"
      >
        Open full detail
      </a>
    </>
  );
}

/** Plaid's own category, written as words rather than SCREAMING_SNAKE. */
function bankCategory(detailed: string | null, primary: string | null): string | null {
  const raw = detailed ?? primary;
  if (!raw) return null;
  const words = raw.toLowerCase().replace(/_/g, ' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
}
