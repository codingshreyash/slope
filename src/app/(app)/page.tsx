import Link from 'next/link';
import { db } from '@/db';
import { accounts } from '@/db/schema';
import { Placeholder, ScreenHeading } from '@/components/Placeholder';

export const dynamic = 'force-dynamic';

/**
 * Home is still a placeholder — the real net-worth hero is Phase 3, and the
 * number behind it is Phase 2.
 *
 * It reads the account count anyway, because a screen that says "no accounts
 * connected" to someone who has just connected one is simply wrong, and a
 * screen that is wrong about something small is not trusted about something
 * large.
 */
export default async function HomePage() {
  const linked = await db.select({ id: accounts.id }).from(accounts);

  return (
    <>
      <ScreenHeading>Home</ScreenHeading>

      {linked.length === 0 ? (
        <Placeholder
          title="No accounts connected"
          body="Net worth appears once an institution is linked. Slope will not show a
                number it cannot derive from real account data."
        />
      ) : (
        <section className="rounded-xl border border-border bg-card px-5 py-8">
          <h2 className="text-body font-medium text-text">
            {linked.length} account{linked.length === 1 ? '' : 's'} connected
          </h2>
          <p className="mt-2 text-body leading-relaxed text-text-secondary">
            Net worth is not computed yet — that needs transfer detection and account
            snapshots, which arrive in Phase 2. Showing a number before then would mean
            showing one Slope cannot stand behind.
          </p>
          <p className="mt-4 flex flex-wrap gap-x-4 gap-y-2 text-body">
            <Link href="/accounts" className="text-brand underline underline-offset-4">
              Balances
            </Link>
            <Link href="/transactions" className="text-brand underline underline-offset-4">
              Transactions
            </Link>
            <Link href="/portfolio" className="text-brand underline underline-offset-4">
              Holdings
            </Link>
          </p>
        </section>
      )}
    </>
  );
}
