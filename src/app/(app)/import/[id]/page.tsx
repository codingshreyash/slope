import Link from 'next/link';
import { notFound } from 'next/navigation';
import { eq } from 'drizzle-orm';
import { db } from '@/db';
import { accounts, imports } from '@/db/schema';
import { Amount } from '@/components/Amount';
import { ScreenHeading } from '@/components/Placeholder';
import { readStaged, summarize } from '@/lib/import/service';
import { cancelImport, confirmImport } from '../actions';

export const dynamic = 'force-dynamic';

/**
 * Import preview (spec §14).
 *
 * Shows exactly what would be added, what is already held, and what could not
 * be read — before anything is written. Possible duplicates are opt-in: the
 * default leaves them out, because a missed row is visible and a doubled one
 * is not.
 */
export default async function ImportPreviewPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;

  const [record] = await db
    .select({ imp: imports, accountName: accounts.name })
    .from(imports)
    .innerJoin(accounts, eq(accounts.id, imports.accountId))
    .where(eq(imports.id, id))
    .limit(1);

  if (!record) notFound();

  const staged = readStaged(record.imp.staged);
  const summary = summarize(staged.rows);
  const currency = record.imp.currency;

  const preview = staged.rows.slice(0, 40);

  return (
    <>
      <p className="mb-4">
        <Link href="/import" className="text-label text-text-muted">
          ← Import
        </Link>
      </p>
      <ScreenHeading>Review import</ScreenHeading>

      <section className="rounded-xl border border-border bg-card px-5 py-5">
        <h2 className="text-body font-medium text-text">{record.imp.filename}</h2>
        <p className="mt-1 text-label text-text-muted">
          {record.accountName} · read as {record.imp.profileId}
        </p>

        <dl className="mt-4 grid grid-cols-3 gap-3 border-t border-border pt-4">
          <div>
            <dt className="text-label text-text-muted">New</dt>
            <dd data-money className="mt-0.5 text-metric font-semibold text-text">{summary.neu}</dd>
          </div>
          <div>
            <dt className="text-label text-text-muted">Already held</dt>
            <dd data-money className="mt-0.5 text-metric font-semibold text-text-secondary">
              {summary.duplicates}
            </dd>
          </div>
          <div>
            <dt className="text-label text-text-muted">Uncertain</dt>
            <dd data-money className="mt-0.5 text-metric font-semibold text-warning">
              {summary.possible}
            </dd>
          </div>
        </dl>
      </section>

      {staged.dateOrderAmbiguous && (
        <section className="mt-4 rounded-xl border border-warning/40 bg-card px-5 py-4">
          <h2 className="text-body font-medium text-warning">Check the date order</h2>
          <p className="mt-2 text-body leading-relaxed text-text-secondary">
            Every date in this file has a day of 12 or lower, so 03/04 could be 4 March or
            3 April. Slope read it month-first. If that is wrong, discard this and re-upload
            choosing day-first — the difference moves a month of history.
          </p>
        </section>
      )}

      {(staged.problems.length > 0 || staged.malformed.length > 0) && (
        <section className="mt-4 rounded-xl border border-border bg-card px-5 py-4">
          <h2 className="text-body font-medium text-text">
            {staged.problems.length + staged.malformed.length} row
            {staged.problems.length + staged.malformed.length === 1 ? '' : 's'} could not be read
          </h2>
          <ul className="mt-2 space-y-1 text-label text-text-secondary">
            {staged.malformed.slice(0, 5).map((m) => (
              <li key={`m${m.line}`}>
                Line {m.line}: {m.cells} columns, which does not match the header.
              </li>
            ))}
            {staged.problems.slice(0, 8).map((p) => (
              <li key={`p${p.line}`}>
                Line {p.line}: {p.reason}
              </li>
            ))}
          </ul>
          <p className="mt-2 text-label leading-relaxed text-text-muted">
            These are reported rather than skipped quietly. They will not be imported.
          </p>
        </section>
      )}

      <section className="mt-4 overflow-hidden rounded-xl border border-border bg-card">
        <header className="border-b border-border px-5 py-4">
          <h2 className="text-body font-medium text-text">
            First {preview.length} of {staged.rows.length}
          </h2>
        </header>
        <ul>
          {preview.map((row) => (
            <li
              key={row.candidate.line}
              className="flex items-baseline justify-between gap-4 border-b border-border px-5 py-3 last:border-b-0"
            >
              <span className="min-w-0">
                <span className="block truncate text-body text-text">
                  {row.candidate.description}
                </span>
                <span className="mt-0.5 block truncate text-label text-text-muted">
                  {row.candidate.date}
                  {row.verdict.kind === 'duplicate' && ' · already held'}
                  {row.verdict.kind === 'possible' && ` · ${row.verdict.reason}`}
                </span>
              </span>
              <Amount
                minor={row.candidate.amount}
                currency={currency}
                className={`shrink-0 text-body ${
                  row.verdict.kind === 'new'
                    ? 'text-text'
                    : row.verdict.kind === 'possible'
                      ? 'text-warning'
                      : 'text-text-muted'
                }`}
              />
            </li>
          ))}
        </ul>
      </section>

      {record.imp.status === 'preview' ? (
        <>
          <form action={confirmImport} className="mt-4">
            <input type="hidden" name="importId" value={record.imp.id} />
            {summary.possible > 0 && (
              <label className="mb-3 flex items-start gap-2.5 rounded-xl border border-border bg-card px-5 py-4 text-body text-text">
                <input type="checkbox" name="includePossible" className="mt-1 accent-brand" />
                <span>
                  Also import the {summary.possible} uncertain row
                  {summary.possible === 1 ? '' : 's'}
                  <span className="mt-0.5 block text-label text-text-muted">
                    Left off by default. Importing one that was already held would double it.
                  </span>
                </span>
              </label>
            )}
            <button
              type="submit"
              className="w-full rounded-lg bg-brand px-4 py-3 text-body font-medium text-on-brand active:opacity-80"
            >
              Import {summary.neu} transaction{summary.neu === 1 ? '' : 's'}
            </button>
          </form>

          <form action={cancelImport} className="mt-3">
            <input type="hidden" name="importId" value={record.imp.id} />
            <button
              type="submit"
              className="w-full rounded-lg border border-border bg-card px-4 py-3 text-body text-text-secondary active:bg-card-active"
            >
              Discard
            </button>
          </form>
        </>
      ) : (
        <p className="mt-4 rounded-xl border border-border bg-card px-5 py-4 text-body text-text-secondary">
          This import was {record.imp.status}.
        </p>
      )}
    </>
  );
}
