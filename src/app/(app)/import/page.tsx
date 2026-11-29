import Link from 'next/link';
import { asc, eq } from 'drizzle-orm';
import { db } from '@/db';
import { accounts, institutions, plaidItems } from '@/db/schema';
import { BackLink } from '@/components/BackLink';
import { SectionHeader } from '@/components/Row';
import { PROFILES } from '@/lib/import/profiles';
import { listImports } from '@/lib/import/service';
import { uploadStatement } from './actions';

export const dynamic = 'force-dynamic';

/**
 * Historical import.
 *
 * Plaid gives what the institution chooses to give — 86 days at one bank here,
 * and no value history at all for investment accounts. A statement is the only
 * honest route further back, because Slope will not reconstruct a balance it
 * was never told.
 */
export default async function ImportPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; done?: string }>;
}) {
  const { error, done } = await searchParams;

  const [accountRows, history] = await Promise.all([
    db
      .select({ account: accounts, institution: institutions })
      .from(accounts)
      .innerJoin(plaidItems, eq(plaidItems.id, accounts.plaidItemId))
      .innerJoin(institutions, eq(institutions.id, plaidItems.institutionId))
      .orderBy(asc(institutions.name), asc(accounts.name)),
    listImports(),
  ]);

  const field =
    'h-11 w-full min-w-0 max-w-full cursor-pointer appearance-none truncate border-0 bg-transparent pr-[22px] text-right text-body text-text outline-none';

  return (
    <>
      <header className="flex items-center justify-between pt-[calc(var(--safe-top)+7px)]">
        <BackLink href="/settings">Settings</BackLink>
        <span className="text-secondary text-text-muted">1 of 2 · nothing saved yet</span>
      </header>
      <h1 className="mt-2 text-large font-semibold tracking-[-0.02em] md:text-title">Import a statement</h1>
      <p className="mt-1.5 text-body text-text-secondary">
        Add history your bank connection doesn&rsquo;t reach.
      </p>

      {done && (
        <p className="mt-5 border-y border-hairline py-3.5 text-body text-positive">Import applied.</p>
      )}
      {error && (
        <p className="mt-5 border-y border-hairline py-3.5 text-body text-negative">
          {error === 'nofile'
            ? 'Choose a file first.'
            : error === 'toolarge'
              ? 'That file is larger than 8 MB.'
              : error === 'missing'
                ? 'Choose an account and a format.'
                : error}
        </p>
      )}

      <form action={uploadStatement} className="md:max-w-[560px]">
        {/*
          A label wrapping the input is the whole drop target: the browser
          forwards a drop onto a file input's label, so this needs no script.
        */}
        <label
          htmlFor="csv"
          className="mt-6 flex h-24 cursor-pointer items-center justify-center gap-2.5 rounded-block border border-dashed border-outline-dashed"
        >
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden className="text-text-secondary">
            <path d="M12 16V4M7 9l5-5 5 5M4 20h16" />
          </svg>
          <span className="text-body">
            <span className="font-medium text-accent">Choose a CSV</span>
            <span className="text-text-muted"> or drop it here</span>
          </span>
          <input id="csv" type="file" name="file" accept=".csv,text/csv" required className="sr-only" />
        </label>

        <div className="mt-5 [&>:last-child]:border-b [&>:last-child]:border-hairline">
          <div className="flex h-[52px] items-center justify-between gap-3 border-t border-hairline">
            <label htmlFor="acct" className="shrink-0 text-body">
              Account
            </label>
            <Caret>
              <select id="acct" name="accountId" required className={field}>
                {accountRows.map(({ account, institution }) => (
                  <option key={account.id} value={account.id} className="bg-control">
                    {account.name}
                    {account.mask ? ` ···${account.mask}` : ''} · {institution.name}
                  </option>
                ))}
              </select>
            </Caret>
          </div>

          <div className="flex h-[52px] items-center justify-between gap-3 border-t border-hairline">
            <label htmlFor="fmt" className="shrink-0 text-body">
              Format
            </label>
            <Caret>
              <select id="fmt" name="profileId" required className={field}>
                {PROFILES.map((profile) => (
                  <option key={profile.id} value={profile.id} className="bg-control">
                    {profile.label}
                  </option>
                ))}
              </select>
            </Caret>
          </div>

          <div className="flex h-[52px] items-center justify-between gap-3 border-t border-hairline">
            <label htmlFor="order" className="shrink-0 text-body">
              Date order
            </label>
            <Caret>
              <select id="order" name="dateOrder" className={field}>
                <option value="" className="bg-control">
                  Detect from the file
                </option>
                <option value="mdy" className="bg-control">
                  Month / day / year
                </option>
                <option value="dmy" className="bg-control">
                  Day / month / year
                </option>
                <option value="iso" className="bg-control">
                  Year-month-day
                </option>
              </select>
            </Caret>
          </div>
        </div>

        <button
          type="submit"
          className="mt-6 h-[46px] w-full rounded-field bg-accent text-body font-medium text-on-accent transition-opacity active:opacity-80"
        >
          Preview import
        </button>
        <p className="mt-3.5 text-secondary leading-normal text-text-muted">
          You review every row before it&rsquo;s added. Rows that look like duplicates of what Slope
          already holds are held back for you to decide.
        </p>
      </form>

      {history.length > 0 && (
        <section className="mt-8 md:max-w-[560px]">
          <SectionHeader className="mb-2">Previous imports</SectionHeader>
          <div className="[&>:last-child]:border-b [&>:last-child]:border-hairline">
            {history.map(({ imp, accountName }) => (
              <div
                key={imp.id}
                className="flex items-baseline justify-between gap-4 border-t border-hairline py-3"
              >
                <span className="min-w-0">
                  <span className="block truncate text-body text-text">{imp.filename}</span>
                  <span className="mt-0.5 block truncate text-secondary text-text-muted">
                    {accountName} · {imp.profileId} · {imp.status}
                  </span>
                </span>
                <span className="shrink-0 text-secondary text-text-muted">
                  {imp.status === 'applied' ? (
                    `${imp.rowsImported} added, ${imp.rowsSkipped} skipped`
                  ) : imp.status === 'preview' ? (
                    <Link href={`/import/${imp.id}`} className="inline-flex min-h-[44px] items-center font-medium text-accent">
                      Review
                    </Link>
                  ) : (
                    '—'
                  )}
                </span>
              </div>
            ))}
          </div>
        </section>
      )}
    </>
  );
}

/** A native select keeps the platform's picker; this only adds the caret. */
function Caret({ children }: { children: React.ReactNode }) {
  return (
    <span className="relative inline-flex min-w-0 max-w-full flex-1 items-center justify-end text-text-muted">
      {children}
      <svg
        width="12"
        height="12"
        viewBox="0 0 24 24"
        fill="none"
        aria-hidden
        className="pointer-events-none absolute right-1"
      >
        <path d="M6 9l6 6 6-6" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </span>
  );
}
