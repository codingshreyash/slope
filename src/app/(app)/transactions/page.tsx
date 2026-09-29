import { BackLink } from '@/components/BackLink';
import Link from 'next/link';
import { and, desc, eq, ilike, inArray, or, sql, type SQL } from 'drizzle-orm';
import { listSplitCandidates } from '@/lib/categories/split-candidates';
import { db } from '@/db';
import { accounts, categories, transactions } from '@/db/schema';
import { format } from '@/lib/money';
import { env } from '@/lib/env';
import { todayInTimeZone } from '@/lib/dates';
import { formatRelativeDay } from '@/lib/format';

export const dynamic = 'force-dynamic';

const PAGE = 100;

/**
 * Transactions (spec §10): the ledger, newest first, grouped by day.
 *
 * Filters are URL parameters, so a filtered view survives reload and back,
 * and Home or an account row can link straight into one.
 */
export default async function TransactionsPage({
  searchParams,
}: {
  searchParams: Promise<{ filter?: string; account?: string; q?: string; limit?: string }>;
}) {
  const params = await searchParams;
  const onlyUncategorized = params.filter === 'uncategorized';
  const onlySplit = params.filter === 'split';
  const accountId = params.account && /^[0-9a-f-]{36}$/i.test(params.account) ? params.account : null;
  const query = params.q?.trim().slice(0, 80) || null;
  const limit = Math.min(Math.max(Number(params.limit) || PAGE, PAGE), 2000);
  const today = todayInTimeZone(env().SLOPE_TZ);

  const splitIds = (await listSplitCandidates(today)).map((c) => c.id);

  const conditions: SQL[] = [];
  if (onlyUncategorized) conditions.push(eq(categories.kind, 'uncategorized'));
  if (onlySplit) conditions.push(splitIds.length > 0 ? inArray(transactions.id, splitIds) : sql`false`);
  if (accountId) conditions.push(eq(transactions.accountId, accountId));
  if (query) {
    // Escape LIKE wildcards so a search for "100%" means the text.
    const pattern = `%${query.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    conditions.push(
      or(ilike(transactions.merchantName, pattern), ilike(transactions.originalDescription, pattern)) as SQL,
    );
  }

  const rows = await db
    .select({ txn: transactions, account: accounts, category: categories })
    .from(transactions)
    .innerJoin(accounts, eq(accounts.id, transactions.accountId))
    .leftJoin(categories, eq(categories.id, transactions.categoryId))
    .where(conditions.length > 0 ? and(...conditions) : undefined)
    .orderBy(desc(transactions.date), desc(transactions.createdAt))
    .limit(limit + 1);

  const more = rows.length > limit;
  const shown = rows.slice(0, limit);

  const [counts] = await db
    .select({ uncategorized: sql<number>`count(*) filter (where ${categories.kind} = 'uncategorized')::int` })
    .from(transactions)
    .leftJoin(categories, eq(categories.id, transactions.categoryId));

  const accountName = accountId
    ? (await db.select({ name: accounts.name }).from(accounts).where(eq(accounts.id, accountId)))[0]?.name
    : null;

  // Group consecutive rows by date; the query already orders by date.
  const days: { date: string; rows: typeof shown }[] = [];
  for (const row of shown) {
    const last = days[days.length - 1];
    if (last && last.date === row.txn.date) last.rows.push(row);
    else days.push({ date: row.txn.date, rows: [row] });
  }

  const href = (next: Record<string, string | null>) => {
    const merged = { filter: params.filter ?? null, account: accountId, q: query, ...next };
    const qs = Object.entries(merged)
      .filter(([, v]) => v)
      .map(([k, v]) => `${k}=${encodeURIComponent(v as string)}`)
      .join('&');
    return `/transactions${qs ? `?${qs}` : ''}`;
  };

  return (
    <>
      <BackLink href="/more">More</BackLink>
      <h1 className="text-metric font-semibold tracking-tight text-text">Transactions</h1>

      <form action="/transactions" className="mt-4" role="search">
        {params.filter && <input type="hidden" name="filter" value={params.filter} />}
        {accountId && <input type="hidden" name="account" value={accountId} />}
        <input
          type="search"
          name="q"
          defaultValue={query ?? ''}
          placeholder="Search"
          enterKeyHint="search"
          autoComplete="off"
          className="h-10 w-full rounded-lg bg-card px-3 text-body text-text placeholder:text-text-muted focus:outline-none focus:ring-2 focus:ring-brand/60"
        />
      </form>

      <nav className="mt-3 flex flex-wrap gap-2" aria-label="Filter">
        <Chip href={href({ filter: null })} active={!onlyUncategorized && !onlySplit}>
          All
        </Chip>
        {(counts?.uncategorized ?? 0) > 0 || onlyUncategorized ? (
          <Chip href={href({ filter: 'uncategorized' })} active={onlyUncategorized}>
            Needs category {counts?.uncategorized ?? 0}
          </Chip>
        ) : null}
        {splitIds.length > 0 || onlySplit ? (
          <Chip href={href({ filter: 'split' })} active={onlySplit}>
            Could be split {splitIds.length}
          </Chip>
        ) : null}
        {accountName && (
          <Chip href={href({ account: null })} active clearable>
            {accountName}
          </Chip>
        )}
      </nav>

      {days.length === 0 ? (
        <p className="mt-16 text-center text-body text-text-secondary">
          {query
            ? `Nothing matches “${query}”`
            : onlySplit
              ? 'Nothing left to split'
              : onlyUncategorized
              ? 'Everything has a category'
              : 'No transactions yet'}
        </p>
      ) : (
        <div className="mt-4">
          {days.map((day) => (
            <section key={day.date} aria-label={formatRelativeDay(day.date, today)}>
              <h2 className="sticky top-[env(safe-area-inset-top)] z-10 -mx-5 bg-bg/90 px-6 pb-1.5 pt-4 text-[13px] font-medium text-text-secondary backdrop-blur-md">
                {formatRelativeDay(day.date, today)}
              </h2>
              <ul className="divide-y divide-border overflow-hidden rounded-xl bg-card">
                {day.rows.map(({ txn, account, category }) => {
                  const neutral = category?.kind === 'transfer' || category?.kind === 'uncategorized' || category?.kind === 'reimbursement';
                  return (
                    <li key={txn.id}>
                      <Link
                        href={`/transactions/${txn.id}`}
                        className="flex min-h-14 items-center gap-3 px-4 py-2.5 transition-colors hover:bg-card-active/60 active:bg-card-active"
                      >
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-body text-text">
                            {txn.merchantName ?? txn.originalDescription}
                          </span>
                          <span className="mt-0.5 block truncate text-[13px] text-text-muted">
                            {txn.pending && <span className="text-text-secondary">Pending · </span>}
                            {category?.kind === 'uncategorized' ? (
                              <span className="text-warning">Needs category</span>
                            ) : (
                              category?.name
                            )}
                            {!accountId && ` · ${account.name}`}
                            {txn.excludedFromSpending && category?.kind !== 'transfer' ? ' · Excluded' : ''}
                          </span>
                        </span>
                        <span
                          data-money
                          className={`shrink-0 text-body ${
                            neutral ? 'text-text-secondary' : txn.amount > 0n ? 'text-positive' : 'text-text'
                          } ${txn.pending ? 'opacity-70' : ''}`}
                        >
                          {format({ minor: txn.amount, currency: txn.currency }, { signed: true })}
                        </span>
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </section>
          ))}

          {more && (
            <Link
              href={href({ limit: String(limit + PAGE) })}
              scroll={false}
              className="mt-4 flex h-11 items-center justify-center rounded-xl bg-card text-body text-text-secondary active:bg-card-active"
            >
              Show more
            </Link>
          )}
        </div>
      )}
    </>
  );
}

function Chip({
  href,
  active,
  clearable = false,
  children,
}: {
  href: string;
  active: boolean;
  clearable?: boolean;
  children: React.ReactNode;
}) {
  return (
    <Link
      href={href}
      replace
      aria-current={active ? 'page' : undefined}
      className={`inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-[13px] font-medium transition-colors ${
        active ? 'bg-card-active text-text' : 'bg-card text-text-muted active:text-text-secondary'
      }`}
    >
      {children}
      {clearable && (
        <svg width="12" height="12" viewBox="0 0 12 12" aria-label="Clear" className="text-text-muted">
          <path d="M3 3l6 6M9 3l-6 6" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
        </svg>
      )}
    </Link>
  );
}
