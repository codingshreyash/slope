import Link from 'next/link';
import { asc, eq } from 'drizzle-orm';
import { db } from '@/db';
import { accounts, institutions, plaidItems } from '@/db/schema';
import { ScreenHeading } from '@/components/Placeholder';
import { PROFILES } from '@/lib/import/profiles';
import { listImports } from '@/lib/import/service';
import { uploadStatement } from './actions';

export const dynamic = 'force-dynamic';

/**
 * Historical import (spec §14).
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

  const accountRows = await db
    .select({ account: accounts, institution: institutions })
    .from(accounts)
    .innerJoin(plaidItems, eq(plaidItems.id, accounts.plaidItemId))
    .innerJoin(institutions, eq(institutions.id, plaidItems.institutionId))
    .orderBy(asc(institutions.name), asc(accounts.name));

  const history = await listImports();

  return (
    <>
      <p className="mb-4">
        <Link href="/more" className="text-label text-text-muted">
          ← More
        </Link>
      </p>
      <ScreenHeading>Import a statement</ScreenHeading>

      {done && (
        <p className="mb-4 rounded-xl border border-border bg-card px-5 py-4 text-body text-positive">
          Import applied.
        </p>
      )}
      {error && (
        <p className="mb-4 rounded-xl border border-border bg-card px-5 py-4 text-body text-negative">
          {error === 'nofile'
            ? 'Choose a file first.'
            : error === 'toolarge'
              ? 'That file is larger than 8 MB.'
              : error === 'missing'
                ? 'Choose an account and a format.'
                : error}
        </p>
      )}

      <form action={uploadStatement} className="rounded-xl border border-border bg-card px-5 py-5">
        <label className="block text-label uppercase tracking-wider text-text-muted">Account</label>
        <select
          name="accountId"
          required
          className="mt-2 w-full rounded-lg border border-border bg-surface px-3 py-2 text-body text-text"
        >
          {accountRows.map(({ account, institution }) => (
            <option key={account.id} value={account.id}>
              {institution.name} · {account.name}
              {account.mask ? ` ····${account.mask}` : ''}
            </option>
          ))}
        </select>

        <label className="mt-4 block text-label uppercase tracking-wider text-text-muted">
          Format
        </label>
        <select
          name="profileId"
          required
          className="mt-2 w-full rounded-lg border border-border bg-surface px-3 py-2 text-body text-text"
        >
          {PROFILES.map((profile) => (
            <option key={profile.id} value={profile.id}>
              {profile.label}
            </option>
          ))}
        </select>

        <label className="mt-4 block text-label uppercase tracking-wider text-text-muted">
          Date order
        </label>
        <select
          name="dateOrder"
          className="mt-2 w-full rounded-lg border border-border bg-surface px-3 py-2 text-body text-text"
        >
          <option value="">Detect from the file</option>
          <option value="mdy">Month first (03/04 = 4 March)</option>
          <option value="dmy">Day first (03/04 = 3 April)</option>
          <option value="iso">ISO (2026-03-04)</option>
        </select>

        <label className="mt-4 block text-label uppercase tracking-wider text-text-muted">
          CSV file
        </label>
        <input
          type="file"
          name="file"
          accept=".csv,text/csv"
          required
          className="mt-2 w-full rounded-lg border border-border bg-surface px-3 py-2 text-body text-text-secondary file:mr-3 file:rounded file:border-0 file:bg-card-active file:px-3 file:py-1 file:text-text"
        />

        <button
          type="submit"
          className="mt-5 w-full rounded-lg bg-brand px-4 py-3 text-body font-medium text-on-brand active:opacity-80"
        >
          Preview import
        </button>

        <p className="mt-3 text-label leading-relaxed text-text-muted">
          Nothing is added until you review it. Slope reconciles the file against what it already
          holds for that account, and anything that might be a duplicate is held back for you to
          decide.
        </p>
      </form>

      {history.length > 0 && (
        <section className="mt-4 overflow-hidden rounded-xl border border-border bg-card">
          <header className="border-b border-border px-5 py-4">
            <h2 className="text-body font-medium text-text">Previous imports</h2>
          </header>
          <ul>
            {history.map(({ imp, accountName }) => (
              <li
                key={imp.id}
                className="flex items-baseline justify-between gap-4 border-b border-border px-5 py-3 last:border-b-0"
              >
                <span className="min-w-0">
                  <span className="block truncate text-body text-text">{imp.filename}</span>
                  <span className="mt-0.5 block truncate text-label text-text-muted">
                    {accountName} · {imp.profileId} · {imp.status}
                  </span>
                </span>
                <span className="shrink-0 text-label text-text-muted">
                  {imp.status === 'applied'
                    ? `${imp.rowsImported} added, ${imp.rowsSkipped} skipped`
                    : imp.status === 'preview'
                      ? <Link href={`/import/${imp.id}`} className="text-brand underline underline-offset-4">review</Link>
                      : '—'}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}
