import Link from 'next/link';
import { db } from '@/db';
import { transactions } from '@/db/schema';
import { Placeholder, ScreenHeading } from '@/components/Placeholder';

export const dynamic = 'force-dynamic';

/**
 * Cash Flow is Phase 4. Like Home, this reads real state rather than asserting
 * emptiness it has not checked.
 */
export default async function CashFlowPage() {
  const rows = await db.select({ id: transactions.id }).from(transactions).limit(1);

  return (
    <>
      <ScreenHeading>Cash Flow</ScreenHeading>

      {rows.length === 0 ? (
        <Placeholder
          title="No transactions yet"
          body="Income, spending and the month-end projection need at least one linked
                account with transaction history."
        />
      ) : (
        <section className="rounded-xl border border-border bg-card px-5 py-8">
          <h2 className="text-body font-medium text-text">Not calculated yet</h2>
          <p className="mt-2 text-body leading-relaxed text-text-secondary">
            Income and spending totals need transfers excluded first — money moved between
            your own accounts is neither. That classification is Phase 2, and the
            projection built on top of it is Phase 4.
          </p>
          <p className="mt-4 text-body">
            <Link href="/transactions" className="text-brand underline underline-offset-4">
              See the raw transactions
            </Link>
          </p>
        </section>
      )}
    </>
  );
}
