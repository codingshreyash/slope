import 'server-only';
import { and, desc, eq, gte, inArray, isNull, lte, sql } from 'drizzle-orm';
import { db } from '@/db';
import {
  accountSnapshots,
  categories,
  notificationPreferences,
  notifications,
  subscriptions,
  transactions,
} from '@/db/schema';
import { env } from '@/lib/env';
import { addDays, todayInTimeZone } from '@/lib/dates';
import { getCashFlow } from '@/lib/cashflow/service';
import { sendPush } from './push';
import {
  NOTIFICATION_TYPES,
  cashFlowTrajectory,
  isoWeekKey,
  largeTransactions,
  newSubscriptions,
  priceChanges,
  weeklySummary,
  type Notification,
  type NotificationType,
} from './evaluate';

/** Comparable spending from this far back sets what "usual" means. */
const HISTORY_DAYS = 90;
/** Only transactions this recent are candidates for a large-transaction alert. */
const CANDIDATE_DAYS = 3;

export async function getPreferences(): Promise<Record<NotificationType, boolean>> {
  const rows = await db.select().from(notificationPreferences);
  const byType = new Map(rows.map((r) => [r.type, r.enabled]));
  return Object.fromEntries(
    NOTIFICATION_TYPES.map((type) => [type, byType.get(type) ?? true]),
  ) as Record<NotificationType, boolean>;
}

export async function setPreference(type: string, enabled: boolean): Promise<void> {
  await db
    .insert(notificationPreferences)
    .values({ type, enabled })
    .onConflictDoUpdate({ target: notificationPreferences.type, set: { enabled } });
}

/**
 * Work out what is worth saying, and record anything new.
 *
 * Safe to run as often as one likes: the unique dedupe key means a repeated
 * evaluation inserts nothing. That is what allows this to sit in the daily job
 * without turning into a daily digest.
 */
export async function evaluateNotifications(): Promise<{ created: number; suppressed: number }> {
  const today = todayInTimeZone(env().SLOPE_TZ);
  const preferences = await getPreferences();

  const subs = await db.select().from(subscriptions);
  const snapshots = subs.map((s) => ({
    id: s.id,
    merchant: s.merchant,
    expectedAmount: s.expectedAmount,
    currency: s.currency,
    cadence: s.cadence,
    previousAmount: s.previousAmount,
  }));

  // Anything already announced is, by definition, not new.
  const announced = await db
    .select({ key: notifications.dedupeKey })
    .from(notifications)
    .where(eq(notifications.type, 'new_subscription'));
  const knownIds = new Set(
    announced.map((a) => a.key.replace(/^new_subscription:/, '')),
  );

  const spendingHistory = await db
    .select({
      id: transactions.id,
      date: transactions.date,
      amount: transactions.amount,
      merchantName: transactions.merchantName,
      description: transactions.originalDescription,
      currency: transactions.currency,
    })
    .from(transactions)
    .innerJoin(categories, eq(categories.id, transactions.categoryId))
    .where(
      and(
        eq(categories.kind, 'spending'),
        eq(transactions.excludedFromSpending, false),
        gte(transactions.date, addDays(today, -HISTORY_DAYS)),
        lte(transactions.date, today),
      ),
    );

  const magnitudes = spendingHistory
    .filter((t) => t.amount < 0n)
    .map((t) => -t.amount);

  const candidates = spendingHistory
    .filter((t) => t.amount < 0n && t.date >= addDays(today, -CANDIDATE_DAYS))
    .map((t) => ({
      id: t.id,
      date: t.date,
      magnitude: -t.amount,
      merchant: t.merchantName ?? t.description,
      currency: t.currency,
    }));

  const cashFlow = await getCashFlow();
  const weekStart = addDays(today, -7);

  const netWorthChange = await weekNetWorthChange(weekStart, today);
  const spentThisWeek = spendingHistory
    .filter((t) => t.amount < 0n && t.date >= weekStart)
    .reduce((sum, t) => sum - t.amount, 0n);

  const currency = cashFlow?.currency ?? 'USD';

  const proposed: Notification[] = [
    ...newSubscriptions(snapshots, knownIds),
    ...priceChanges(snapshots),
    ...largeTransactions(candidates, magnitudes),
    ...cashFlowTrajectory({
      month: today.slice(0, 7),
      projected:
        cashFlow?.projection.status === 'ok' ? cashFlow.projection.projected : null,
      typical: cashFlow?.baseline.status === 'ok' ? cashFlow.baseline.typical : null,
    }),
    ...weeklySummary({
      weekKey: isoWeekKey(today),
      netWorthChange,
      spent: spentThisWeek > 0n ? { minor: spentThisWeek, currency } : null,
      // Portfolio return needs two valuations; Phase 5 declines below that.
      portfolioChangeFraction: null,
    }),
  ];

  let created = 0;
  let suppressed = 0;

  for (const note of proposed) {
    if (!preferences[note.type]) {
      suppressed += 1;
      continue;
    }
    const inserted = await db
      .insert(notifications)
      .values({
        type: note.type,
        title: note.title,
        body: note.body,
        dedupeKey: note.dedupeKey,
      })
      .onConflictDoNothing({ target: notifications.dedupeKey })
      .returning({ id: notifications.id });

    if (inserted.length === 0) continue;
    created += 1;

    /*
     * Delivery is best-effort and deliberately after the record exists. If the
     * push service is unreachable the notification is still in the app; the
     * push only makes it arrive sooner.
     */
    const result = await sendPush({
      title: note.title,
      body: note.body,
      url: '/notifications',
    });
    if (result.sent > 0) {
      await db
        .update(notifications)
        .set({ pushedAt: new Date() })
        .where(eq(notifications.id, inserted[0].id));
    }
  }

  return { created, suppressed };
}

/**
 * Net worth change across the week, using only dates where every account is
 * known — the same rule the chart uses. Returns null rather than a partial sum.
 */
async function weekNetWorthChange(
  from: string,
  to: string,
): Promise<{ minor: bigint; currency: string } | null> {
  const accountCount = await db
    .select({ n: sql<number>`count(distinct ${accountSnapshots.accountId})::int` })
    .from(accountSnapshots);
  const total = accountCount[0]?.n ?? 0;
  if (total === 0) return null;

  const days = await db
    .select({
      date: accountSnapshots.date,
      sum: sql<string>`sum(${accountSnapshots.balance})`,
      accounts: sql<number>`count(*)::int`,
      currency: sql<string>`min(${accountSnapshots.currency})`,
    })
    .from(accountSnapshots)
    .where(and(gte(accountSnapshots.date, from), lte(accountSnapshots.date, to)))
    .groupBy(accountSnapshots.date)
    .orderBy(accountSnapshots.date);

  const complete = days.filter((d) => d.accounts === total);
  if (complete.length < 2) return null;

  const first = complete[0];
  const last = complete[complete.length - 1];
  return { minor: BigInt(last.sum) - BigInt(first.sum), currency: last.currency };
}

export async function listNotifications(limit = 50) {
  return db.select().from(notifications).orderBy(desc(notifications.createdAt)).limit(limit);
}

export async function markAllRead(): Promise<void> {
  await db.update(notifications).set({ readAt: new Date() }).where(isNull(notifications.readAt));
}

export async function unreadCount(): Promise<number> {
  const [row] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(notifications)
    .where(isNull(notifications.readAt));
  return row?.n ?? 0;
}

export { inArray };
