/**
 * What Home should point out, if anything.
 *
 * Each rule reports only something the owner can act on or would want to
 * know, and most days every rule is silent — Home then shows nothing here,
 * which is the intended state rather than an empty one. The thresholds are the
 * ones notifications already use, so Home never raises something a push
 * would consider too weak to mention, or the reverse.
 */

import 'server-only';
import { and, eq, sql } from 'drizzle-orm';
import { db } from '@/db';
import { accounts, categories, institutions, plaidItems, transactions, users } from '@/db/schema';
import { format } from '@/lib/money';
import { daysBetween, todayInTimeZone, type FinancialDate } from '@/lib/dates';
import { env } from '@/lib/env';
import { formatDay } from '@/lib/format';
import { cashFlowTrajectory } from '@/lib/notifications/evaluate';
import { listSplitCandidates } from '@/lib/categories/split-candidates';
import { isUnclaimed } from '@/lib/auth/session';
import type { CashFlowView } from '@/lib/cashflow/service';
import type { SubscriptionView } from '@/lib/subscriptions/service';

export interface Insight {
  key: string;
  /** 'attention' is coloured; 'info' is not. */
  tone: 'attention' | 'info';
  title: string;
  detail: string;
  href: string;
  /**
   * How many things this row stands for, shown hard right and summed into
   * Home's "Review n". Absent where the row is a state rather than a queue —
   * an unprotected sign-in is one fact, not four of them, and giving it a
   * count would inflate a number the owner reads as "things to work through".
   */
  count?: number;
  /** A one-line action rendered in place of a count. */
  action?: { label: string; href: string };
  /** Laptop-only rows: the phone surfaces these elsewhere. */
  wideOnly?: boolean;
}

/** What Home's "Review n" counts: the queue, not the states. */
export function reviewCount(insights: readonly Insight[]): number {
  return insights.reduce((total, insight) => total + (insight.count ?? 0), 0);
}

/** A price change stays worth mentioning for about a billing cycle and a half. */
const PRICE_CHANGE_RECENT_DAYS = 45;
/** Older than this, a connection that says it is healthy has stopped updating. */
const STALE_SYNC_HOURS = 36;

export interface SyncStatus {
  /**
   * The OLDEST successful sync across connections, not the newest.
   *
   * Home renders this as "Updated 2h ago", a statement about the figures on
   * the page — and the page is only as current as its stalest input. Taking
   * the newest meant four institutions, three of them days behind, still read
   * as updated just now. Null when nothing has ever synced.
   */
  lastSynced: Date | null;
  connections: number;
  /** Connections that cannot currently update. */
  unhealthy: number;
  /** Accounts across every connection, for Home's "n accounts, all synced". */
  accounts: number;
}

export async function getSyncStatus(): Promise<SyncStatus> {
  const [[row], [accountRow]] = await Promise.all([
    db
      .select({
        last: sql<Date | null>`min(${plaidItems.lastSuccessfulSync})`,
        neverSynced: sql<number>`count(*) filter (where ${plaidItems.lastSuccessfulSync} is null)::int`,
        n: sql<number>`count(*)::int`,
        unhealthy: sql<number>`count(*) filter (where ${plaidItems.status} <> 'active')::int`,
      })
      .from(plaidItems),
    db.select({ n: sql<number>`count(*)::int` }).from(accounts),
  ]);
  return {
    accounts: accountRow?.n ?? 0,
    // A connection that has never synced makes "updated" untrue of the page,
    // whatever the others report. min() ignores nulls, so it is checked here.
    lastSynced: row?.last && !row.neverSynced ? new Date(row.last) : null,
    connections: row?.n ?? 0,
    unhealthy: row?.unhealthy ?? 0,
  };
}

export async function getInsights(opts: {
  today: FinancialDate;
  cashFlow: CashFlowView | null;
  subscriptions: readonly SubscriptionView[];
  now?: Date;
}): Promise<Insight[]> {
  const { today, cashFlow, subscriptions, now = new Date() } = opts;
  const insights: Insight[] = [];

  // Connections first: every other number on the screen depends on them.
  const items = await db
    .select({ id: plaidItems.id, status: plaidItems.status, last: plaidItems.lastSuccessfulSync, name: institutions.name })
    .from(plaidItems)
    .innerJoin(institutions, eq(institutions.id, plaidItems.institutionId));

  for (const item of items) {
    if (item.status !== 'active') {
      insights.push({
        key: `reconnect:${item.id}`,
        tone: 'attention',
        title: `Reconnect ${item.name}`,
        detail: item.last
          ? `Balances have not updated since ${formatDay(isoDate(item.last), today)}.`
          : 'Slope cannot read this connection until you sign in again.',
        href: '/accounts',
      });
    } else if (item.last && now.getTime() - item.last.getTime() > STALE_SYNC_HOURS * 3_600_000) {
      insights.push({
        key: `stale:${item.id}`,
        tone: 'attention',
        title: `${item.name} has not updated since ${formatDay(isoDate(item.last), today)}`,
        detail: 'Numbers from it may be out of date.',
        href: '/accounts',
      });
    }
  }

  if (cashFlow && cashFlow.projection.status === 'ok' && cashFlow.baseline.status === 'ok') {
    const [trajectory] = cashFlowTrajectory({
      month: cashFlow.currentMonth,
      projected: cashFlow.projection.projected,
      typical: cashFlow.baseline.typical,
    });
    if (trajectory) {
      insights.push({ key: 'trajectory', tone: 'attention', title: trajectory.title, detail: trajectory.body, href: '/cash-flow' });
    }
  }

  for (const sub of subscriptions) {
    if (
      sub.status === 'active' &&
      sub.previousAmount !== null &&
      sub.priceChangedAt &&
      daysBetween(sub.priceChangedAt, today) <= PRICE_CHANGE_RECENT_DAYS
    ) {
      const rose = sub.expectedAmount > sub.previousAmount;
      insights.push({
        key: `price:${sub.id}`,
        tone: rose ? 'attention' : 'info',
        title: `${sub.merchant} ${rose ? 'went up' : 'went down'} to ${format({ minor: sub.expectedAmount, currency: sub.currency })}`,
        detail: `Was ${format({ minor: sub.previousAmount, currency: sub.currency })}, changed ${formatDay(sub.priceChangedAt, today)}.`,
        href: '/subscriptions',
      });
    }
  }

  /*
   * Payment-app transfers cannot be placed until Slope knows the owner's
   * name: to yourself is a transfer, to anyone else is spending.
   */
  const [owner] = await db.select({ names: users.transferNames }).from(users).limit(1);
  if (owner && owner.names.length === 0) {
    const [p2p] = await db
      .select({ n: sql<number>`count(*)::int` })
      .from(transactions)
      .innerJoin(categories, eq(categories.id, transactions.categoryId))
      .where(
        and(
          eq(categories.kind, 'uncategorized'),
          sql`${transactions.originalDescription} ~* '(zelle|venmo|cash ?app|paypal|apple cash)'`,
        ),
      );
    if (p2p && p2p.n > 0) {
      insights.push({
        key: 'owner-name',
        tone: 'info',
        title: 'Add your name to sort Zelle payments',
        detail: 'Payments to yourself become transfers; payments to anyone else count as spending.',
        href: '/settings',
      });
    }
  }

  const toSplit = await listSplitCandidates(today);
  if (toSplit.length === 1) {
    const [meal] = toSplit;
    insights.push({
      key: `split:${meal.id}`,
      tone: 'info',
      title: `Split ${meal.name}, ${format({ minor: -meal.amount, currency: meal.currency }, { compactCents: true })}?`,
      detail: `${formatDay(meal.date, today)}. If others owe you part, only your share counts as spending.`,
      href: `/transactions/${meal.id}`,
    });
  } else if (toSplit.length > 1) {
    insights.push({
      key: 'split',
      tone: 'attention',
      title: `Split ${toSplit.length} meals over $100?`,
      detail: 'Only your share counts as spending.',
      href: '/transactions?filter=split',
      count: toSplit.length,
    });
  }

  const [uncategorized] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(transactions)
    .innerJoin(categories, eq(categories.id, transactions.categoryId))
    .where(eq(categories.kind, 'uncategorized'));

  if (uncategorized && uncategorized.n > 0) {
    insights.push({
      key: 'uncategorized',
      tone: 'info',
      title: `Categorize ${uncategorized.n} transaction${uncategorized.n === 1 ? '' : 's'}`,
      detail: 'Left out of cash flow until you do.',
      href: '/transactions?filter=uncategorized',
      count: uncategorized.n,
    });
  }

  /*
   * An unprotected deployment belongs on Home, not only in Settings: it is the
   * one thing here that is about the data being readable by anyone who finds
   * the address. Laptop-only because the phone already says it twice, on More
   * and on Settings, and a third time on a 390px screen is nagging.
   */
  if (await isUnclaimed()) {
    insights.push({
      key: 'no-passkey',
      tone: 'attention',
      title: "Sign-in isn't protected yet",
      detail: 'Anyone who reaches this address can open Slope.',
      href: '/settings',
      action: { label: 'Add passkey', href: '/setup' },
      wideOnly: true,
    });
  }

  return insights;
}

/** The financial day an instant fell on, in the deployment's time zone. */
function isoDate(instant: Date): FinancialDate {
  return todayInTimeZone(env().SLOPE_TZ, instant);
}

/**
 * The few figures the app shell itself needs: the review badge beside
 * Transactions and the attention dot beside Settings.
 *
 * Deliberately not `getInsights`. The shell renders on every screen, and
 * getInsights pulls the whole cash-flow view and the subscription list to
 * decide whether to mention a trajectory or a price change — none of which
 * the sidebar shows. These are two cheap counts instead.
 */
export async function getShellStatus(): Promise<{
  needsReview: number;
  /** Charges large enough, and in a category, that they may have been shared. */
  splitCandidates: number;
  /** Charges left out of every total until someone says what they are. */
  uncategorized: number;
  securityNeedsAttention: boolean;
}> {
  const today = todayInTimeZone(env().SLOPE_TZ);
  const [toSplit, uncategorizedRows, unclaimed] = await Promise.all([
    listSplitCandidates(today),
    db
      .select({ n: sql<number>`count(*)::int` })
      .from(transactions)
      .innerJoin(categories, eq(categories.id, transactions.categoryId))
      .where(eq(categories.kind, 'uncategorized')),
    isUnclaimed(),
  ]);

  const uncategorized = uncategorizedRows[0]?.n ?? 0;
  return {
    needsReview: toSplit.length + uncategorized,
    splitCandidates: toSplit.length,
    uncategorized,
    securityNeedsAttention: unclaimed,
  };
}
