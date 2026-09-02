import 'server-only';
import { asc, eq } from 'drizzle-orm';
import { db } from '@/db';
import { categories, transactions } from '@/db/schema';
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
  currentMonth: MonthKey;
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
export async function getCashFlow(): Promise<CashFlowView | null> {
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
  if (currencies.size > 1) return null; // Phase 4 does not convert currencies.
  const currency = [...currencies][0];

  const ledger: DatedTransaction[] = rows.map((r) => ({
    id: r.id,
    date: r.date,
    amount: r.amount,
    currency: r.currency,
    categoryKind: (r.kind ?? 'uncategorized') as CategoryKind,
    excludedFromSpending: r.excluded,
  }));

  const history = monthlyTotals(ledger, currency);
  const currentMonth = monthKeyOf(today);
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

  // Current-month spending by category. A refund inside a category reduces it.
  const byCategoryMap = new Map<string, { name: string; minor: bigint }>();
  for (const row of rows) {
    if (row.excluded || row.kind !== 'spending') continue;
    if (monthKeyOf(row.date) !== currentMonth) continue;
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
    current,
    history: history.filter((m) => m.month !== currentMonth).reverse(),
    complete,
    baseline: typicalSpending(history, complete, currency),
    projection: projectMonthEnd({
      monthToDateSpending: current?.spending ?? zero(currency),
      today,
      monthly: history,
      complete,
      dailyByMonth,
      currency,
    }),
    byCategory,
    earliestData,
  };
}
