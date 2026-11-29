import Link from 'next/link';
import { asc, eq, sql } from 'drizzle-orm';
import { db } from '@/db';
import { categories, categorizationRules, transactions } from '@/db/schema';
import { BackLink } from '@/components/BackLink';
import { deleteRule, reclassifyAll } from '../../transactions/actions';

export const dynamic = 'force-dynamic';

/**
 * Rules, inspectable and editable.
 *
 * Each rule shows how many transactions it currently accounts for, because a
 * rule you cannot see the effect of is a rule you cannot trust. Deleting one
 * re-runs classification immediately, so the ledger never disagrees with the
 * rules that produced it.
 */
export default async function RulesPage() {
  const [rules, [counts]] = await Promise.all([
    db
      .select({
        id: categorizationRules.id,
        matcherType: categorizationRules.matcherType,
        matcherValue: categorizationRules.matcherValue,
        priority: categorizationRules.priority,
        categoryName: categories.name,
      })
      .from(categorizationRules)
      .innerJoin(categories, eq(categories.id, categorizationRules.categoryId))
      .orderBy(asc(categorizationRules.priority), asc(categorizationRules.matcherValue)),
    db
      .select({
        byRule: sql<number>`count(*) filter (where ${transactions.categorySource} = 'rule')::int`,
        manual: sql<number>`count(*) filter (where ${transactions.categorySource} = 'manual')::int`,
        provider: sql<number>`count(*) filter (where ${transactions.categorySource} = 'provider')::int`,
        total: sql<number>`count(*)::int`,
      })
      .from(transactions),
  ]);

  return (
    <>
      <header className="pt-[calc(var(--safe-top)+7px)]">
        <BackLink href="/settings">Settings</BackLink>
      </header>
      <div className="mt-2 flex items-baseline justify-between gap-3">
        <h1 className="text-large font-semibold tracking-[-0.02em] md:text-title">Rules</h1>
        <span className="text-secondary text-text-muted">
          {rules.length} rule{rules.length === 1 ? '' : 's'} · {counts?.total ?? 0} transactions
        </span>
      </div>

      {rules.length === 0 ? (
        <section className="mt-10 border-b border-hairline pb-7">
          <p className="text-row font-medium">A rule files one merchant under one category, forever.</p>
          <p className="mt-2 max-w-prose text-compact leading-normal text-text-secondary">
            It runs before your bank&rsquo;s own category and rewrites history too. Anything
            you&rsquo;ve categorized by hand is left alone.
          </p>
          <ol className="mt-6 flex list-none flex-col gap-2.5 p-0 text-body">
            <li className="flex gap-3">
              <span className="w-5 text-text-muted">1</span>Open a transaction
            </li>
            <li className="flex gap-3">
              <span className="w-5 text-text-muted">2</span>Pick its category
            </li>
            <li className="flex gap-3">
              <span className="w-5 text-text-muted">3</span>Turn on{' '}
              <span className="font-medium">Always file … this way</span>
            </li>
          </ol>
          <Link
            href="/transactions"
            className="mt-6 inline-flex h-11 items-center rounded-field bg-accent px-[18px] text-body font-medium text-on-accent"
          >
            Start with a recent transaction
          </Link>
        </section>
      ) : (
        <section className="mt-6 [&>:last-child]:border-b [&>:last-child]:border-hairline">
          {rules.map((rule) => (
            <div
              key={rule.id}
              className="flex items-center justify-between gap-4 border-t border-hairline py-3"
            >
              <span className="min-w-0">
                <span className="block truncate text-body text-text">
                  {rule.matcherValue} → {rule.categoryName}
                </span>
                <span className="mt-0.5 block text-secondary text-text-muted">
                  matches {rule.matcherType.replace(/_/g, ' ')} · priority {rule.priority}
                </span>
              </span>
              <form action={deleteRule}>
                <input type="hidden" name="ruleId" value={rule.id} />
                <button type="submit" className="shrink-0 text-secondary font-medium text-accent active:opacity-70">
                  Delete
                </button>
              </form>
            </div>
          ))}
        </section>
      )}

      <section className="mt-6">
        <form action={reclassifyAll}>
          <button
            type="submit"
            className="flex w-full items-center justify-between border-b border-hairline py-3.5 text-left text-body text-text"
          >
            <span>Re-run classification</span>
            <span className="text-secondary text-text-muted">{counts?.total ?? 0} transactions</span>
          </button>
        </form>
        <p className="mt-2.5 text-secondary leading-normal text-text-muted">
          {counts?.byRule ?? 0} categorized by rules · {counts?.manual ?? 0} by hand ·{' '}
          {counts?.provider ?? 0} by your banks. A category you set by hand is never overwritten —
          not by a rule, and not by a resync.
        </p>
      </section>
    </>
  );
}
