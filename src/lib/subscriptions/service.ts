import 'server-only';
import { asc, eq, inArray } from 'drizzle-orm';
import { db } from '@/db';
import { categories, subscriptionCharges, subscriptions, transactions } from '@/db/schema';
import { env } from '@/lib/env';
import { todayInTimeZone, daysBetween, type FinancialDate } from '@/lib/dates';
import { normalizeMerchant } from './detect-key';
import { isPaymentApp } from '@/lib/transfers/self';
import {
  detectPriceChange,
  detectRecurrence,
  detectWithinMerchant,
  type Recurrence,
  isEligibleCategory,
  monthlyCost,
  nextExpectedDate,
  type Charge,
} from './detect';

export { normalizeMerchant };

export interface DetectionSummary {
  detected: number;
  lapsed: number;
  considered: number;
}

/**
 * Rebuild the subscription list from the ledger.
 *
 * Wholesale rather than incremental: a subscription is a claim about a pattern,
 * and a pattern that no longer holds should stop being claimed. Cancelling
 * Netflix should remove it, not leave it asserted forever.
 */
export async function detectSubscriptions(): Promise<DetectionSummary> {
  const today = todayInTimeZone(env().SLOPE_TZ);

  const rows = await db
    .select({
      id: transactions.id,
      date: transactions.date,
      amount: transactions.amount,
      currency: transactions.currency,
      merchantName: transactions.merchantName,
      description: transactions.originalDescription,
      pending: transactions.pending,
      excluded: transactions.excludedFromSpending,
      categoryId: transactions.categoryId,
      slug: categories.slug,
      kind: categories.kind,
      categoryName: categories.name,
    })
    .from(transactions)
    .leftJoin(categories, eq(categories.id, transactions.categoryId))
    .orderBy(asc(transactions.date));

  const groups = new Map<string, typeof rows>();
  for (const row of rows) {
    if (row.excluded || row.pending) continue;
    const key = normalizeMerchant(row.merchantName, row.description);
    // Apple services can be filed alongside ordinary household bills. Still
    // require the same recurring price and timing evidence as other merchants.
    const appleBill = key === 'apple' && row.slug === 'bills_utilities' && row.kind === 'spending';
    if (!appleBill && !isEligibleCategory(row.slug, row.kind)) continue;
    /*
     * A fixed monthly Zelle to a landlord or a cleaner passes every numeric
     * test, but paying a person is not subscribing to a service.
     */
    if (isPaymentApp(row.description, row.merchantName)) continue;
    if (!key) continue;
    {
      const bucket = groups.get(key);
      if (bucket) bucket.push(row);
      else groups.set(key, [row]);
    }
  }

  /*
   * Upsert on the merchant key rather than wiping the table.
   *
   * Ids have to survive a re-run: anything that refers to a subscription —
   * a notification saying it is new, a future user annotation — would
   * otherwise be orphaned every night, and every subscription would look
   * newly discovered forever.
   */
  const seen: string[] = [];
  const summary: DetectionSummary = { detected: 0, lapsed: 0, considered: groups.size };

  /*
   * Each candidate is a merchant's whole history, or — when that is not
   * regular — an exact-price series inside it (see detectWithinMerchant).
   * The second kind is keyed by merchant and price, so iCloud and Apple Music
   * are two subscriptions rather than one.
   */
  type Row = (typeof rows)[number];
  const candidates: { key: string; groupRows: Row[]; recurrence: Recurrence }[] = [];
  for (const [key, groupRows] of groups) {
    const result = detectRecurrence(groupRows);
    if (result.status === 'subscription') {
      candidates.push({ key, groupRows, recurrence: result.recurrence });
      continue;
    }
    for (const found of detectWithinMerchant(groupRows)) {
      candidates.push({
        key: `${key}#${found.recurrence.expectedAmount}`,
        groupRows: found.charges as Row[],
        recurrence: found.recurrence,
      });
    }
  }

  for (const { key, groupRows, recurrence } of candidates) {
    const charges: Charge[] = groupRows.map((r) => ({ date: r.date, amount: r.amount }));
    const next = nextExpectedDate(recurrence);
    const change = detectPriceChange(charges);

    /*
     * Lapsed when nothing has arrived for well over one full cycle. The grace
     * period is a whole extra interval, so a bill that simply landed a few
     * days late is not reported as cancelled.
     */
    const overdueBy = daysBetween(recurrence.lastCharge, today) - recurrence.intervalDays;
    const status = overdueBy > recurrence.intervalDays ? 'lapsed' : 'active';

    const values = {
      merchant: groupRows[0].merchantName ?? groupRows[0].description,
      normalizedMerchant: key,
      cadence: recurrence.cadence,
      expectedAmount: recurrence.expectedAmount,
      currency: groupRows[0].currency,
      intervalDays: recurrence.intervalDays,
      nextExpectedDate: status === 'active' ? next : null,
      firstCharge: recurrence.firstCharge,
      lastCharge: recurrence.lastCharge,
      status,
      previousAmount: change?.from ?? null,
      priceChangedAt: change?.date ?? null,
      categoryId: groupRows[0].categoryId,
      updatedAt: new Date(),
    };

    const [row] = await db
      .insert(subscriptions)
      .values(values)
      .onConflictDoUpdate({ target: subscriptions.normalizedMerchant, set: values })
      .returning();

    seen.push(row.id);

    await db.delete(subscriptionCharges).where(eq(subscriptionCharges.subscriptionId, row.id));
    await db.insert(subscriptionCharges).values(
      groupRows.map((r) => ({ subscriptionId: row.id, transactionId: r.id })),
    );

    summary.detected += 1;
    if (status === 'lapsed') summary.lapsed += 1;
  }

  // A pattern that no longer holds should stop being claimed — cancelling a
  // service must remove it, not leave it asserted forever.
  const stale = await db.select({ id: subscriptions.id }).from(subscriptions);
  const keep = new Set(seen);
  for (const row of stale) {
    if (!keep.has(row.id)) await db.delete(subscriptions).where(eq(subscriptions.id, row.id));
  }

  return summary;
}

export interface SubscriptionView {
  id: string;
  merchant: string;
  cadence: string;
  expectedAmount: bigint;
  currency: string;
  nextExpectedDate: FinancialDate | null;
  status: string;
  monthly: bigint;
  previousAmount: bigint | null;
  priceChangedAt: FinancialDate | null;
  charges: number;
  categoryName: string | null;
  lastCharge: FinancialDate;
}

export async function listSubscriptions(): Promise<SubscriptionView[]> {
  const rows = await db
    .select({ sub: subscriptions, categoryName: categories.name })
    .from(subscriptions)
    .leftJoin(categories, eq(categories.id, subscriptions.categoryId))
    .orderBy(asc(subscriptions.merchant));

  if (rows.length === 0) return [];

  const counts = await db
    .select({ subscriptionId: subscriptionCharges.subscriptionId })
    .from(subscriptionCharges)
    .where(inArray(subscriptionCharges.subscriptionId, rows.map((r) => r.sub.id)));

  const byId = new Map<string, number>();
  for (const c of counts) byId.set(c.subscriptionId, (byId.get(c.subscriptionId) ?? 0) + 1);

  return rows.map(({ sub, categoryName }) => ({
    id: sub.id,
    merchant: sub.merchant,
    cadence: sub.cadence,
    expectedAmount: sub.expectedAmount,
    currency: sub.currency,
    nextExpectedDate: sub.nextExpectedDate,
    status: sub.status,
    monthly: monthlyCost({
      cadence: sub.cadence as 'monthly',
      expectedAmount: sub.expectedAmount,
      intervalDays: sub.intervalDays,
      charges: 0,
      firstCharge: sub.firstCharge,
      lastCharge: sub.lastCharge,
    }),
    previousAmount: sub.previousAmount,
    priceChangedAt: sub.priceChangedAt,
    charges: byId.get(sub.id) ?? 0,
    categoryName,
    lastCharge: sub.lastCharge,
  }));
}
