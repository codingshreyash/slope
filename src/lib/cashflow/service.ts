import 'server-only';
import { asc, eq } from 'drizzle-orm';
import { db } from '@/db';
import { categories, transactionSplits, transactions } from '@/db/schema';
import { env } from '@/lib/env';
import { todayInTimeZone, type FinancialDate } from '@/lib/dates';
import type { CategoryKind } from '@/lib/categories/taxonomy';
import {
  completeMonths,
  monthKeyOf,
  monthlyTotals,
  projectMonthEnd,
  typicalSpending,
  type Baseline,
  type DatedTransaction,
  type MonthKey,
  type MonthTotals,
  type Projection,
} from './monthly';
import { zero, type Money } from '@/lib/money';

export interface CategorySpend {
  slug: string;
  name: string;
  amount: Money;
}

export interface CashFlowView {
  currency: string;
  today: FinancialDate;
  /** The month being shown, which is this month unless one was asked for. */
  currentMonth: MonthKey;
  /** The month Slope is actually in, so a screen can say "so far". */
  thisMonth: MonthKey;
  /** Months with any activity, oldest first — what the stepper may reach. */
  availableMonths: MonthKey[];
  current: MonthTotals | null;
  history: MonthTotals[];
  complete: MonthKey[];
  baseline: Baseline;
  projection: Projection;
  byCategory: CategorySpend[];
  earliestData: FinancialDate | null;
}

/**
 * Assemble the cash-flow view.
 *
 * Loads the whole ledger — a few hundred rows at personal scale — and hands it
 * to the pure functions in monthly.ts, which are where the decisions and the
 * refusals live.
 */
/**
 * Assemble the cash-flow view, for this month or an earlier one.
 *
 * A past month is complete, so it gets no projection: "on pace for" is a
 * statement about a month still running, and attaching one to October would
 * be a forecast of the past.
 */
export async function getCashFlow(month?: MonthKey): Promise<CashFlowView | null> {
  const today = todayInTimeZone(env().SLOPE_TZ);

  const rows = await db
    .select({
      id: transactions.id,
      date: transactions.date,
      amount: transactions.amount,
      currency: transactions.currency,
      excluded: transactions.excludedFromSpending,
      kind: categories.kind,
      slug: categories.slug,
      name: categories.name,
    })
    .from(transactions)
    .leftJoin(categories, eq(categories.id, transactions.categoryId))
    .orderBy(asc(transactions.date));

  if (rows.length === 0) return null;

  const currencies = new Set(rows.map((r) => r.currency));
  if (currencies.size > 1) return null; // Slope does not convert currencies.
  const currency = [...currencies][0];

  /*
   * Splits replace a transaction's own category entirely, so they have to be
   * loaded before anything is totalled. Omitting them would count the full
   * amount of a split dinner as spending — the exact number the split exists
   * to correct.
   */
  const splitRows = await db
    .select({
      transactionId: transactionSplits.transactionId,
      amount: transactionSplits.amount,
      kind: categories.kind,
    })
    .from(transactionSplits)
    .innerJoin(categories, eq(categories.id, transactionSplits.categoryId));

  const splitsByTransaction = new Map<string, { categoryKind: CategoryKind; amount: bigint }[]>();
  for (const split of splitRows) {
    splitsByTransaction.set(split.transactionId, [
      ...(splitsByTransaction.get(split.transactionId) ?? []),
      { categoryKind: split.kind as CategoryKind, amount: split.amount },
    ]);
  }

  const ledger: DatedTransaction[] = rows.map((r) => ({
    id: r.id,
    date: r.date,
    amount: r.amount,
    currency: r.currency,
    categoryKind: (r.kind ?? 'uncategorized') as CategoryKind,
    excludedFromSpending: r.excluded,
    splits: splitsByTransaction.get(r.id),
  }));

  const history = monthlyTotals(ledger, currency);
  const thisMonth = monthKeyOf(today);
  const availableMonths = [...history.map((m) => m.month)].sort();
  // An unknown month would silently show an empty screen as though it were a
  // month with no spending, so it falls back rather than inventing one.
  const currentMonth = month && availableMonths.includes(month) ? month : thisMonth;
  const earliestData = rows[0].date;
  const complete = completeMonths(
    history.map((m) => m.month),
    earliestData,
    today,
  );

  // Spending per day-of-month, for the projection's within-month shape.
  const dailyByMonth = new Map<MonthKey, Map<number, bigint>>();
  for (const row of rows) {
    if (row.excluded || row.kind !== 'spending') continue;
    const month = monthKeyOf(row.date);
    const day = Number(row.date.slice(8));
    const forMonth = dailyByMonth.get(month) ?? new Map<number, bigint>();
    forMonth.set(day, (forMonth.get(day) ?? 0n) - row.amount);
    dailyByMonth.set(month, forMonth);
  }

  const current = history.find((m) => m.month === currentMonth) ?? null;
  const isThisMonth = currentMonth === thisMonth;

  // Current-month spending by category. A refund inside a category reduces it.
  const byCategoryMap = new Map<string, { name: string; minor: bigint }>();
  const splitDetail = await db
    .select({
      transactionId: transactionSplits.transactionId,
      amount: transactionSplits.amount,
      kind: categories.kind,
      slug: categories.slug,
      name: categories.name,
    })
    .from(transactionSplits)
    .innerJoin(categories, eq(categories.id, transactionSplits.categoryId));
  const detailByTransaction = new Map<string, typeof splitDetail>();
  for (const d of splitDetail) {
    {
      const bucket = detailByTransaction.get(d.transactionId);
      if (bucket) bucket.push(d);
      else detailByTransaction.set(d.transactionId, [d]);
    }
  }

  for (const row of rows) {
    if (row.excluded) continue;
    if (monthKeyOf(row.date) !== currentMonth) continue;

    // A split transaction contributes through its parts, not its own category.
    const parts = detailByTransaction.get(row.id);
    if (parts) {
      for (const part of parts) {
        if (part.kind !== 'spending') continue;
        const entry = byCategoryMap.get(part.slug) ?? { name: part.name, minor: 0n };
        entry.minor -= part.amount;
        byCategoryMap.set(part.slug, entry);
      }
      continue;
    }

    if (row.kind !== 'spending') continue;
    const key = row.slug ?? 'uncategorized';
    const entry = byCategoryMap.get(key) ?? { name: row.name ?? 'Uncategorized', minor: 0n };
    entry.minor -= row.amount;
    byCategoryMap.set(key, entry);
  }

  const byCategory: CategorySpend[] = [...byCategoryMap.entries()]
    .map(([slug, v]) => ({ slug, name: v.name, amount: { minor: v.minor, currency } }))
    .filter((c) => c.amount.minor !== 0n)
    .sort((a, b) => (b.amount.minor > a.amount.minor ? 1 : -1));

  return {
    currency,
    today,
    currentMonth,
    thisMonth,
    availableMonths,
    current,
    history: history.filter((m) => m.month !== currentMonth).reverse(),
    complete,
    baseline: typicalSpending(history, complete, currency),
    projection: isThisMonth
      ? projectMonthEnd({
          monthToDateSpending: current?.spending ?? zero(currency),
          today,
          monthly: history,
          complete,
          dailyByMonth,
          currency,
        })
      : { status: 'unavailable', reason: `${currentMonth} is complete; there is nothing left to project.` },
    byCategory,
    earliestData,
  };
}
