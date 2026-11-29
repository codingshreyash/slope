import Link from 'next/link';
import { and, asc, desc, eq, gte, ilike, inArray, lte, or, sql, type SQL } from 'drizzle-orm';
import { BackLink } from '@/components/BackLink';
import { FilterSelect } from '@/components/FilterSelect';
import { TriageDeck } from '@/components/TriageDeck';
import { listSplitCandidates } from '@/lib/categories/split-candidates';
import { stripBankPrefix } from '@/lib/categories/format';
import { TransactionsKeyNav } from '@/components/TransactionsKeyNav';
import { getTriageQueue } from '@/lib/categories/triage';
import { db } from '@/db';
import { accounts, categories, subscriptionCharges, transactions } from '@/db/schema';
import { format } from '@/lib/money';
import { env } from '@/lib/env';
import { monthBounds, todayInTimeZone } from '@/lib/dates';
import { formatDay, formatLedgerDay, formatMonthName, formatMonthYear } from '@/lib/format';
import { TransactionDetailPane } from './DetailPane';

export const dynamic = 'force-dynamic';

const PAGE = 100;

/**
 * Transactions: the ledger, newest first, grouped by day.
 *
 * Filters are URL parameters, so a filtered view survives reload and back, and
 * Home or an account row can link straight into one.
 *
 * The laptop layout is a master-detail rather than a longer list: selecting a
 * row fills a pane on the right, which is also a URL, so a chosen transaction
 * can be linked and survives a reload.
 */
export default async function TransactionsPage({
  searchParams,
}: {
  searchParams: Promise<{
    filter?: string;
    account?: string;
    q?: string;
    limit?: string;
    month?: string;
    selected?: string;
    triage?: string;
  }>;
}) {
  const params = await searchParams;
  const onlyUncategorized = params.filter === 'uncategorized';
  const onlySplit = params.filter === 'split';
  const onlyPending = params.filter === 'pending';
  const wantsTriage = params.triage === '1' && onlyUncategorized;
  const accountId = params.account && /^[0-9a-f-]{36}$/i.test(params.account) ? params.account : null;
  const query = params.q?.trim().slice(0, 80) || null;
  const month = params.month && /^\d{4}-\d{2}$/.test(params.month) ? params.month : null;
  const limit = Math.min(Math.max(Number(params.limit) || PAGE, PAGE), 2000);
  const today = todayInTimeZone(env().SLOPE_TZ);

  const splitIds = (await listSplitCandidates(today)).map((c) => c.id);

  const conditions: SQL[] = [];
  if (onlyUncategorized) conditions.push(eq(categories.kind, 'uncategorized'));
  if (onlySplit) conditions.push(splitIds.length > 0 ? inArray(transactions.id, splitIds) : sql`false`);
  if (onlyPending) conditions.push(eq(transactions.pending, true));
  if (accountId) conditions.push(eq(transactions.accountId, accountId));
  if (month) {
    const { start, end } = monthBounds(`${month}-01`);
    conditions.push(gte(transactions.date, start), lte(transactions.date, end));
  }
  if (query) {
    // Escape LIKE wildcards so a search for "100%" means the text.
    const pattern = `%${query.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    conditions.push(
      or(ilike(transactions.merchantName, pattern), ilike(transactions.originalDescription, pattern)) as SQL,
    );
  }

  const [rows, [counts], allAccounts, [span]] = await Promise.all([
    db
      .select({ txn: transactions, account: accounts, category: categories })
      .from(transactions)
      .innerJoin(accounts, eq(accounts.id, transactions.accountId))
      .leftJoin(categories, eq(categories.id, transactions.categoryId))
      .where(conditions.length > 0 ? and(...conditions) : undefined)
      .orderBy(desc(transactions.date), desc(transactions.createdAt))
      .limit(limit + 1),
    db
      .select({
        uncategorized: sql<number>`count(*) filter (where ${categories.kind} = 'uncategorized')::int`,
        pending: sql<number>`count(*) filter (where ${transactions.pending})::int`,
        total: sql<number>`count(*)::int`,
      })
      .from(transactions)
      .leftJoin(categories, eq(categories.id, transactions.categoryId)),
    db.select({ id: accounts.id, name: accounts.name, mask: accounts.mask }).from(accounts).orderBy(asc(accounts.name)),
    db
      .select({ first: sql<string | null>`min(${transactions.date})`, last: sql<string | null>`max(${transactions.date})` })
      .from(transactions),
  ]);

  const uncategorizedCount = counts?.uncategorized ?? 0;
  const showTriage = wantsTriage && uncategorizedCount > 0;

  const [triageQueue, triageCategories] = showTriage
    ? await Promise.all([
        getTriageQueue(),
        db
          .select({ slug: categories.slug, name: categories.name, kind: categories.kind })
          .from(categories)
          .orderBy(asc(categories.sortOrder)),
      ])
    : [[], []];

  const subscriptionTxnIds = new Set(
    (await db.select({ id: subscriptionCharges.transactionId }).from(subscriptionCharges)).map((r) => r.id),
  );
  const splitCandidateIds = new Set(splitIds);

  const more = rows.length > limit;
  const shown = rows.slice(0, limit);

  // Group consecutive rows by date; the query already orders by date.
  const days: { date: string; rows: typeof shown }[] = [];
  for (const row of shown) {
    const last = days[days.length - 1];
    if (last && last.date === row.txn.date) last.rows.push(row);
    else days.push({ date: row.txn.date, rows: [row] });
  }

  const currency = shown[0]?.txn.currency ?? 'USD';
  /** A day's net movement, which is what the figure beside a day heading is. */
  const dayTotal = (group: (typeof days)[number]) =>
    group.rows.reduce((sum, r) => sum + r.txn.amount, 0n);

  const href = (next: Record<string, string | null>) => {
    const merged = {
      filter: params.filter ?? null,
      account: accountId,
      q: query,
      month,
      selected: params.selected ?? null,
      triage: params.triage ?? null,
      ...next,
    };
    const qs = Object.entries(merged)
      .filter(([, v]) => v)
      .map(([k, v]) => `${k}=${encodeURIComponent(v as string)}`)
      .join('&');
    return `/transactions${qs ? `?${qs}` : ''}`;
  };

  // Every month the ledger actually covers, newest first.
  const months: string[] = [];
  if (span?.first && span.last) {
    const cursor = new Date(`${span.last.slice(0, 7)}-01T00:00:00Z`);
    const floor = Date.parse(`${span.first.slice(0, 7)}-01T00:00:00Z`);
    while (cursor.getTime() >= floor) {
      months.push(cursor.toISOString().slice(0, 7));
      cursor.setUTCMonth(cursor.getUTCMonth() - 1);
    }
  }

  const pendingCount = counts?.pending ?? 0;
  const selected = params.selected ?? shown[0]?.txn.id ?? null;

  const monthOptions = (short: boolean) => [
    { value: '', label: short ? 'All' : 'All months', href: href({ month: null, limit: null }) },
    ...months.map((m) => ({
      value: m,
      label: short ? shortMonth(m, today) : formatMonthYear(`${m}-01`),
      href: href({ month: m, limit: null }),
    })),
  ];

  const accountOptions = (short: boolean) => [
    { value: '', label: short ? 'All accounts' : 'All accounts', href: href({ account: null, limit: null }) },
    ...allAccounts.map((a) => ({
      value: a.id,
      label: short ? a.name : a.mask ? `${a.name} ···${a.mask}` : a.name,
      href: href({ account: a.id, limit: null }),
    })),
  ];

  /*
   * `short` exists because the phone has about 350px for all of this. The
   * hand-off fits it by collapsing both filters into one "Nov · all accounts"
   * button; two native selects do the same job without inventing a popover,
   * but only if they are labelled for the width they are in.
   */
  const filters = (short: boolean) => (
    <>
      <div role="tablist" aria-label="Filter" className="flex shrink gap-[18px] md:gap-[22px]">
        <FilterTab href={href({ filter: null, triage: null })} selected={!onlyUncategorized && !onlySplit && !onlyPending}>
          All
        </FilterTab>
        {(uncategorizedCount > 0 || onlyUncategorized) && (
          <FilterTab href={href({ filter: 'uncategorized' })} selected={onlyUncategorized}>
            {short ? 'Category' : 'Needs category'}
            <span className="text-accent">{uncategorizedCount}</span>
          </FilterTab>
        )}
        {(splitIds.length > 0 || onlySplit) && (
          <FilterTab href={href({ filter: 'split', triage: null })} selected={onlySplit}>
            Split?
            <span className="text-warning">{splitIds.length}</span>
          </FilterTab>
        )}
        {!short && (pendingCount > 0 || onlyPending) && (
          <FilterTab href={href({ filter: 'pending', triage: null })} selected={onlyPending}>
            Pending
          </FilterTab>
        )}
      </div>
      <div className="flex shrink-0 items-center gap-2 md:gap-3">
        <FilterSelect
          name="month"
          label="Month"
          value={month ?? ''}
          options={monthOptions(short)}
          className="w-[62px] md:w-[124px]"
        />
        <FilterSelect
          name="account"
          label="Account"
          value={accountId ?? ''}
          options={accountOptions(short)}
          className="w-[104px] md:w-[150px]"
        />
      </div>
    </>
  );

  const empty = query
    ? `Nothing matches “${query}”`
    : onlySplit
      ? 'Nothing left to split'
      : onlyUncategorized
        ? 'Everything has a category'
        : month
          ? `Nothing in ${formatMonthYear(`${month}-01`)}`
          : 'No transactions yet';

  return (
    <>
      {/* ---------------------------------------------------------------- phone */}
      <div className="md:hidden">
        <header className="flex items-center justify-between pt-[calc(var(--safe-top)+7px)]">
          <BackLink href="/more">More</BackLink>
          <Link href="/import" className="text-body font-medium text-accent">
            Import
          </Link>
        </header>
        <div className="mt-2 flex items-baseline justify-between gap-3">
          <h1 className="text-large font-semibold tracking-[-0.02em]">Transactions</h1>
          {uncategorizedCount > 0 && (
            <Link
              href={showTriage ? href({ triage: null }) : href({ filter: 'uncategorized', triage: '1' })}
              className="inline-flex min-h-[44px] items-center rounded-button px-2.5 text-body font-medium text-accent"
            >
              {showTriage ? 'Back to list' : 'Triage'}
            </Link>
          )}
        </div>

        <form action="/transactions" role="search" className="mt-3.5 flex h-9 items-center gap-2 rounded-field bg-surface px-2.5 text-text-muted">
          {params.filter && <input type="hidden" name="filter" value={params.filter} />}
          {accountId && <input type="hidden" name="account" value={accountId} />}
          {month && <input type="hidden" name="month" value={month} />}
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
            <circle cx="11" cy="11" r="7" />
            <path d="M20 20l-3.5-3.5" />
          </svg>
          <input
            type="search"
            name="q"
            defaultValue={query ?? ''}
            placeholder="Search"
            enterKeyHint="search"
            autoComplete="off"
            className="min-w-0 flex-1 bg-transparent text-body text-text outline-none"
          />
        </form>

        <div className="mt-3 flex items-center justify-between gap-3 overflow-x-auto border-b border-hairline">
          {filters(true)}
        </div>

        {showTriage ? (
          <TriageDeck
            items={triageQueue}
            categories={triageCategories}
            backToListHref={href({ triage: null })}
          />
        ) : days.length === 0 ? (
          <p className="mt-16 text-center text-body text-text-secondary">{empty}</p>
        ) : (
          <section>
            {days.map((day) => (
              <div key={day.date}>
                <div className="flex items-baseline justify-between pb-1.5 pt-5">
                  <h2 className="text-secondary font-medium text-text-secondary">
                    {formatLedgerDay(day.date, today)}
                  </h2>
                  <span
                    data-money
                    className={`text-secondary ${dayTotal(day) > 0n ? 'text-positive' : 'text-text-muted'}`}
                  >
                    {format({ minor: dayTotal(day), currency }, { signed: true })}
                  </span>
                </div>
                {day.rows.map(({ txn, account, category }, i) => (
                  <Link
                    key={txn.id}
                    href={`/transactions/${txn.id}`}
                    className={`flex items-baseline justify-between gap-3 border-t border-hairline py-[11px] text-text ${
                      i === day.rows.length - 1 ? 'border-b' : ''
                    }`}
                  >
                    <span className="flex min-w-0 flex-col gap-0.5">
                      <span className="truncate text-body" title={txn.originalDescription}>
                        {stripBankPrefix(txn.merchantName ?? txn.originalDescription)}
                      </span>
                      <span className="flex min-w-0 items-baseline text-secondary text-text-muted">
                        <span className="truncate">
                          <RowMeta
                            txn={txn}
                            category={category}
                            accountName={accountId ? null : account.name}
                            subscription={subscriptionTxnIds.has(txn.id)}
                            splitCandidate={splitCandidateIds.has(txn.id)}
                          />
                        </span>
                        {!accountId && account.mask && (
                          <span className="shrink-0">{`\u00A0···${account.mask}`}</span>
                        )}
                      </span>
                    </span>
                    <Amount txn={txn} category={category} />
                  </Link>
                ))}
              </div>
            ))}
            {more && (
              <Link
                href={href({ limit: String(limit + PAGE) })}
                scroll={false}
                className="mt-3.5 inline-block text-secondary font-medium text-accent"
              >
                Earlier
              </Link>
            )}
          </section>
        )}
      </div>

      {/* --------------------------------------------------------------- laptop */}
      <div className="hidden md:block">
        <header className="flex flex-wrap items-center justify-between gap-6">
          <div className="flex items-baseline gap-3">
            <h1 className="text-title font-semibold tracking-[-0.01em]">Transactions</h1>
            <span className="text-secondary text-text-muted">
              {counts?.total ?? 0}
              {span?.first && ` since ${formatDay(span.first, today)}`}
            </span>
          </div>
          <div className="flex items-center gap-3">
            <form action="/transactions" role="search" className="flex h-[34px] w-[280px] items-center gap-2 rounded-button bg-surface px-2.5 text-text-muted">
              {params.filter && <input type="hidden" name="filter" value={params.filter} />}
              {accountId && <input type="hidden" name="account" value={accountId} />}
              {month && <input type="hidden" name="month" value={month} />}
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                <circle cx="11" cy="11" r="7" />
                <path d="M20 20l-3.5-3.5" />
              </svg>
              <input
                type="search"
                name="q"
                defaultValue={query ?? ''}
                placeholder="Search merchants and descriptions"
                autoComplete="off"
                className="min-w-0 flex-1 bg-transparent text-compact text-text outline-none"
              />
            </form>
            {uncategorizedCount > 0 && (
              <Link
                href={showTriage ? href({ triage: null }) : href({ filter: 'uncategorized', triage: '1' })}
                className={`inline-flex h-[34px] items-center rounded-button border px-3 text-secondary font-medium transition-colors ${
                  showTriage
                    ? 'border-accent bg-accent-tint text-accent'
                    : 'border-outline text-text hover:border-text-muted'
                }`}
              >
                {showTriage ? 'Back to list' : `Triage (${uncategorizedCount})`}
              </Link>
            )}
            <Link
              href="/import"
              className="inline-flex h-[34px] items-center rounded-button border border-outline px-3 text-secondary font-medium text-text"
            >
              Import CSV
            </Link>
          </div>
        </header>

        <div className="mt-5 flex items-center justify-between gap-6 border-b border-hairline">{filters(false)}</div>

        {showTriage ? (
          <div className="py-6">
            <TriageDeck
              items={triageQueue}
              categories={triageCategories}
              backToListHref={href({ triage: null })}
            />
          </div>
        ) : days.length === 0 ? (
          <p className="mt-16 text-center text-body text-text-secondary">{empty}</p>
        ) : (
          <div className="grid grid-cols-[1fr_360px] items-start">
            <section className="min-w-0 pr-10">
              <div className="grid grid-cols-[1.6fr_1fr_1fr_110px] gap-3 pb-2 pt-3.5 text-small text-text-muted">
                <span>Merchant</span>
                <span>Category</span>
                <span>Account</span>
                <span className="text-right">Amount</span>
              </div>
              {days.map((day) => (
                <div key={day.date}>
                  <div className="flex items-baseline justify-between pb-1.5 pt-[18px]">
                    <span className="text-secondary font-medium text-text-secondary">
                      {formatLedgerDay(day.date, today)}
                    </span>
                    <span
                      data-money
                      className={`text-secondary ${dayTotal(day) > 0n ? 'text-positive' : 'text-text-muted'}`}
                    >
                      {format({ minor: dayTotal(day), currency }, { signed: true })}
                    </span>
                  </div>
                  {day.rows.map(({ txn, account, category }) => {
                    const isSelected = txn.id === selected;
                    return (
                      <Link
                        key={txn.id}
                        data-txn-id={txn.id}
                        href={href({ selected: txn.id })}
                        scroll={false}
                        replace
                        aria-current={isSelected ? 'true' : undefined}
                        className={`-ml-3 grid grid-cols-[1.6fr_1fr_1fr_110px] items-baseline gap-3 rounded-chip border-t border-edge py-[11px] pl-3 pr-2.5 text-text ${
                          isSelected ? 'bg-surface shadow-[inset_0_0_0_1px_var(--color-accent-35)]' : ''
                        }`}
                      >
                        <span className="flex min-w-0 flex-col gap-0.5">
                          <span className="truncate text-compact" title={txn.originalDescription}>
                            {stripBankPrefix(txn.merchantName ?? txn.originalDescription)}
                          </span>
                          <span className="truncate text-small text-text-muted">
                            <RowMarker
                              txn={txn}
                              subscription={subscriptionTxnIds.has(txn.id)}
                              splitCandidate={splitCandidateIds.has(txn.id)}
                            />
                          </span>
                        </span>
                        <span className="truncate text-secondary text-text-secondary">
                          {category?.kind === 'uncategorized' ? (
                            <span className="text-warning">Needs category</span>
                          ) : (
                            category?.name
                          )}
                        </span>
                        <span className="flex min-w-0 items-baseline text-secondary text-text-muted">
                          <span className="truncate">{account.name}</span>
                          {account.mask && <span className="shrink-0">{`\u00A0···${account.mask}`}</span>}
                        </span>
                        <Amount txn={txn} category={category} className="text-compact" />
                      </Link>
                    );
                  })}
                </div>
              ))}
              {more && (
                <Link
                  href={href({ limit: String(limit + PAGE) })}
                  scroll={false}
                  className="mt-4 inline-block text-secondary font-medium text-accent"
                >
                  Earlier
                </Link>
              )}
            </section>

            <aside
              aria-label="Transaction detail"
              className="min-h-[700px] min-w-0 border-l border-hairline pl-10 pt-[22px]"
            >
              <TransactionsKeyNav
                ids={days.flatMap((d) => d.rows.map((r) => r.txn.id))}
                selectedId={selected}
              />
              {selected ? <TransactionDetailPane id={selected} /> : null}
            </aside>
          </div>
        )}
      </div>
    </>
  );
}

/** "Nov", or "Nov 25" once the year stops being obvious. */
function shortMonth(month: string, today: string): string {
  const name = formatMonthName(`${month}-01`).slice(0, 3);
  return month.slice(0, 4) === today.slice(0, 4) ? name : `${name} ${month.slice(2, 4)}`;
}

function FilterTab({
  href,
  selected,
  children,
}: {
  href: string;
  selected: boolean;
  children: React.ReactNode;
}) {
  return (
    <Link
      href={href}
      replace
      scroll={false}
      role="tab"
      aria-selected={selected}
      className={`flex h-8 shrink-0 items-center gap-1.5 border-b-2 text-compact font-medium transition-colors md:h-[34px] ${
        selected ? 'border-text text-text' : 'border-transparent text-text-secondary hover:text-text'
      }`}
    >
      {children}
    </Link>
  );
}

/** "Pending · Dining · Sapphire" — the line under a merchant. */
/**
 * At most one leading marker. Pending, "Split?" and "Subscription" all want
 * the front of the line, and three of them would push the category and
 * account off the end of a 390px row — so they are ranked: what is still
 * moving, then what is being asked, then what is merely true.
 */
function RowMarker({
  txn,
  subscription = false,
  splitCandidate = false,
}: {
  txn: { pending: boolean };
  subscription?: boolean;
  splitCandidate?: boolean;
}) {
  if (txn.pending) return <span className="text-text-secondary">Pending</span>;
  if (splitCandidate) return <span className="text-warning">Split?</span>;
  if (subscription) return <>Subscription</>;
  return null;
}

function RowMeta({
  txn,
  category,
  accountName,
  subscription = false,
  splitCandidate = false,
}: {
  txn: { pending: boolean; excludedFromSpending: boolean };
  category: { name: string; kind: string } | null;
  accountName: string | null;
  /** Slope has matched this charge to a detected subscription. */
  subscription?: boolean;
  /** Large enough, and in a category, that it may be shared. */
  splitCandidate?: boolean;
}) {
  const marker = <RowMarker txn={txn} subscription={subscription} splitCandidate={splitCandidate} />;
  const hasMarker = txn.pending || splitCandidate || subscription;

  return (
    <>
      {marker}
      {hasMarker && ' · '}
      {category?.kind === 'uncategorized' ? (
        <span className="text-warning">Needs category</span>
      ) : (
        category?.name
      )}
      {accountName && ` · ${accountName}`}
      {txn.excludedFromSpending && category?.kind !== 'transfer' ? ' · Excluded' : ''}
    </>
  );
}

/**
 * Money in is green; money out is plain. A transfer or an uncategorized charge
 * is neither, so it is muted — colour here would claim a direction Slope has
 * deliberately not decided.
 */
function Amount({
  txn,
  category,
  className = 'text-body',
}: {
  txn: { amount: bigint; currency: string; pending: boolean };
  category: { kind: string } | null;
  className?: string;
}) {
  const neutral =
    category?.kind === 'transfer' || category?.kind === 'uncategorized' || category?.kind === 'reimbursement';
  return (
    <span
      data-money
      className={`shrink-0 text-right ${className} ${
        neutral ? 'text-text-secondary' : txn.amount > 0n ? 'text-positive' : 'text-text'
      } ${txn.pending ? 'opacity-70' : ''}`}
    >
      {format({ minor: txn.amount, currency: txn.currency }, { signed: true })}
    </span>
  );
}
