import { eq, ne, sql } from 'drizzle-orm';
import { db } from '@/db';
import { accounts, categories, plaidItems, transactions } from '@/db/schema';
import { ListGroup, ListRow } from '@/components/ListRow';
import { listSubscriptions } from '@/lib/subscriptions/service';
import { getSyncStatus } from '@/lib/insights';
import { format } from '@/lib/money';
import { formatAgo } from '@/lib/format';

export const dynamic = 'force-dynamic';

/**
 * Spec §4: everything that is not a primary question lives here. Each row
 * says something true about its screen, so More answers a question or two
 * before anything is tapped.
 */
export default async function MorePage() {
  const [subs, sync, [accountCount], [attention], [uncategorized]] = await Promise.all([
    listSubscriptions(),
    getSyncStatus(),
    db.select({ n: sql<number>`count(*)::int` }).from(accounts),
    db.select({ n: sql<number>`count(*)::int` }).from(plaidItems).where(ne(plaidItems.status, 'active')),
    db
      .select({ n: sql<number>`count(*)::int` })
      .from(transactions)
      .innerJoin(categories, eq(categories.id, transactions.categoryId))
      .where(eq(categories.kind, 'uncategorized')),
  ]);

  const active = subs.filter((s) => s.status === 'active');
  const monthly = active.reduce((acc, s) => acc + s.monthly, 0n);

  return (
    <>
      <h1 className="text-metric font-semibold tracking-tight text-text">More</h1>
      <div className="mt-6">
        <ListGroup>
          <ListRow
            href="/subscriptions"
            title="Subscriptions"
            detail={active.length > 0 ? `${active.length} active` : 'None found yet'}
            valueDetail={
              active.length > 0
                ? `${format({ minor: monthly, currency: active[0].currency }, { compactCents: true })}/mo`
                : undefined
            }
          />
          <ListRow
            href="/transactions"
            title="Transactions"
            detail={
              uncategorized.n > 0 ? (
                <span className="text-warning">{uncategorized.n} need a category</span>
              ) : (
                'Search and categorize'
              )
            }
          />
          <ListRow
            href="/accounts"
            title="Accounts"
            detail={
              attention.n > 0 ? (
                <span className="text-warning">
                  {attention.n} connection{attention.n === 1 ? '' : 's'} need{attention.n === 1 ? 's' : ''} attention
                </span>
              ) : sync.lastSynced ? (
                `${accountCount.n} account${accountCount.n === 1 ? '' : 's'} · updated ${formatAgo(sync.lastSynced)}`
              ) : (
                'Connect a bank or brokerage'
              )
            }
          />
          <ListRow href="/settings" title="Settings" detail="Rules, import, notifications, security" />
        </ListGroup>
      </div>
    </>
  );
}
