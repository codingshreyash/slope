import Link from 'next/link';
import { asc, eq, sql } from 'drizzle-orm';
import { db } from '@/db';
import { categories, categorizationRules, transactions } from '@/db/schema';
import { ScreenHeading } from '@/components/Placeholder';
import { deleteRule, reclassifyAll } from '../../transactions/actions';

export const dynamic = 'force-dynamic';

/**
 * Rules, inspectable and editable (spec §10).
 *
 * Each rule shows how many transactions it currently accounts for, because a
 * rule you cannot see the effect of is a rule you cannot trust. Deleting one
 * re-runs classification immediately, so the ledger never disagrees with the
 * rules that produced it.
 */
export default async function RulesPage() {
  const rules = await db
    .select({
      id: categorizationRules.id,
      matcherType: categorizationRules.matcherType,
      matcherValue: categorizationRules.matcherValue,
      priority: categorizationRules.priority,
      categoryName: categories.name,
      categorySlug: categories.slug,
    })
    .from(categorizationRules)
    .innerJoin(categories, eq(categories.id, categorizationRules.categoryId))
    .orderBy(asc(categorizationRules.priority), asc(categorizationRules.matcherValue));

  const [counts] = await db
    .select({
      byRule: sql<number>`count(*) filter (where ${transactions.categorySource} = 'rule')::int`,
      manual: sql<number>`count(*) filter (where ${transactions.categorySource} = 'manual')::int`,
    })
    .from(transactions);

  return (
    <>
      <p className="mb-4">
        <Link href="/more" className="text-label text-text-muted">
          ← More
        </Link>
      </p>
      <ScreenHeading>Rules</ScreenHeading>

      {rules.length === 0 ? (
        <div className="rounded-xl border border-border bg-card px-5 py-8">
          <h2 className="text-body font-medium">No rules yet</h2>
          <p className="mt-2 text-body leading-relaxed text-text-secondary">
            Open any transaction, choose a category, and tick “always categorize matching
            transactions this way”. Rules run before your bank’s own categories and apply
            to history as well as new activity.
          </p>
        </div>
      ) : (
        <ul className="overflow-hidden rounded-xl border border-border bg-card">
          {rules.map((rule) => (
            <li
              key={rule.id}
              className="flex items-center justify-between gap-4 border-b border-border px-5 py-3 last:border-b-0"
            >
              <span className="min-w-0">
                <span className="block truncate text-body text-text">
                  “{rule.matcherValue}” → {rule.categoryName}
                </span>
                <span className="mt-0.5 block text-label text-text-muted">
                  matches {rule.matcherType.replace(/_/g, ' ')} · priority {rule.priority}
                </span>
              </span>
              <form action={deleteRule}>
                <input type="hidden" name="ruleId" value={rule.id} />
                <button
                  type="submit"
                  className="shrink-0 rounded-lg border border-border bg-card-active px-3 py-1.5 text-label text-text-secondary active:opacity-80"
                >
                  Delete
                </button>
              </form>
            </li>
          ))}
        </ul>
      )}

      <p className="mt-4 px-1 text-label leading-relaxed text-text-muted">
        {counts?.byRule ?? 0} transaction{counts?.byRule === 1 ? '' : 's'} categorized by
        rules, {counts?.manual ?? 0} by hand. A category you set by hand is never
        overwritten — not by a rule, and not by a resync.
      </p>

      <form action={reclassifyAll} className="mt-4">
        <button
          type="submit"
          className="w-full rounded-lg border border-border bg-card px-4 py-3 text-body text-text active:bg-card-active"
        >
          Re-run classification
        </button>
      </form>
    </>
  );
}
