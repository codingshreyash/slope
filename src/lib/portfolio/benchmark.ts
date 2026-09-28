/*
 * Deliberately NOT `server-only`: the cron job and maintenance scripts run
 * this under plain Node, where that import throws. It handles public market
 * data and no secrets, and the client/server boundary test independently
 * fails any client component that reaches the database.
 */
import { and, asc, eq, gte, lte, sql } from 'drizzle-orm';
import { db } from '@/db';
import { benchmarkPrices } from '@/db/schema';
import { z } from 'zod';
import { fromDecimal } from '@/lib/money';
import type { FinancialDate } from '@/lib/dates';

/**
 * Benchmark price data.
 *
 * Behind an interface so a second benchmark needs no reshaping (spec §7), and
 * stored locally so a chart never depends on a third party being reachable —
 * and so the same period reads identically tomorrow.
 *
 * The original plan (tasks/todo.md D7) was Stooq's CSV, chosen for needing no
 * API key. Stooq now answers that URL with a JavaScript proof-of-work bot
 * challenge instead of data, and defeating a bot check is not something Slope
 * will do. Yahoo's public chart endpoint returns the same series on a plain
 * GET with no key and no account, so it is the default.
 *
 * It is an unofficial endpoint and could change or be restricted — see the
 * note in tasks/todo.md. That is survivable precisely because prices are
 * stored locally: a fetch failure degrades freshness, never availability, and
 * swapping in a keyed provider means implementing this one interface.
 */

export const SP500 = '^SPX';

export interface BenchmarkSource {
  symbol: string;
  label: string;
  fetchDaily(): Promise<{ date: FinancialDate; close: bigint }[]>;
}

/** Index levels are not money, but the same exact-integer discipline applies. */
const INDEX_SCALE = 'USD';

/**
 * Convert a UNIX timestamp to a calendar date in UTC.
 *
 * Market closes are stamped in exchange-local time; the calendar day is what
 * matters for lining a benchmark up against a portfolio series, and UTC keeps
 * that stable regardless of where the machine running Slope happens to be.
 */
function utcDate(seconds: number): FinancialDate {
  return new Date(seconds * 1000).toISOString().slice(0, 10);
}

export const yahooSp500: BenchmarkSource = {
  symbol: SP500,
  label: 'S&P 500',
  async fetchDaily() {
    const response = await fetch(
      'https://query1.finance.yahoo.com/v8/finance/chart/%5EGSPC?range=5y&interval=1d',
      {
        headers: { 'User-Agent': 'Slope/1.0' },
        signal: AbortSignal.timeout(30_000),
        cache: 'no-store',
      },
    );
    if (!response.ok) throw new Error(`Benchmark source returned HTTP ${response.status}`);

    const body: unknown = await response.json();
    const parsed = chartResponse.safeParse(body);
    if (!parsed.success) throw new Error('Benchmark response was not the expected shape.');

    const result = parsed.data.chart.result?.[0];
    if (!result) throw new Error('Benchmark response contained no series.');

    const closes = result.indicators.quote[0]?.close ?? [];
    const out: { date: FinancialDate; close: bigint }[] = [];

    for (let i = 0; i < result.timestamp.length; i++) {
      const close = closes[i];
      // Holidays and halted sessions come back null. Skipping them leaves a
      // gap, which is the truth; carrying the previous level forward would
      // invent a trading day.
      if (close === null || close === undefined || !Number.isFinite(close)) continue;
      out.push({ date: utcDate(result.timestamp[i]), close: fromDecimal(close, INDEX_SCALE).minor });
    }
    return out;
  },
};

const chartResponse = z.object({
  chart: z.object({
    result: z
      .array(
        z.object({
          timestamp: z.array(z.number()),
          indicators: z.object({
            quote: z.array(z.object({ close: z.array(z.number().nullable()) })),
          }),
        }),
      )
      .nullable()
      .optional(),
  }),
});

/** Store a price history. Idempotent on (symbol, date). */
export async function storeBenchmarkPrices(
  symbol: string,
  prices: readonly { date: FinancialDate; close: bigint }[],
): Promise<number> {
  let written = 0;
  for (let i = 0; i < prices.length; i += 500) {
    const batch = prices.slice(i, i + 500);
    if (batch.length === 0) continue;
    await db
      .insert(benchmarkPrices)
      .values(batch.map((p) => ({ symbol, date: p.date, close: p.close })))
      .onConflictDoUpdate({
        target: [benchmarkPrices.symbol, benchmarkPrices.date],
        // `excluded` is the row being inserted. A literal here would stamp one
        // close onto every date the refresh overlaps.
        set: { close: sql`excluded.close` },
      });
    written += batch.length;
  }
  return written;
}

/**
 * Refresh from the source. Failure is non-fatal by design: yesterday's stored
 * levels still answer every question about a past period.
 */
export async function refreshBenchmark(
  source: BenchmarkSource = yahooSp500,
): Promise<{ ok: boolean; stored: number; error?: string }> {
  try {
    const prices = await source.fetchDaily();
    const stored = await storeBenchmarkPrices(source.symbol, prices);
    return { ok: true, stored };
  } catch (error) {
    return {
      ok: false,
      stored: 0,
      error: error instanceof Error ? error.message : 'unknown error',
    };
  }
}

export async function getBenchmarkPrices(
  symbol: string,
  from: FinancialDate,
  to: FinancialDate,
): Promise<{ date: FinancialDate; close: bigint }[]> {
  return db
    .select({ date: benchmarkPrices.date, close: benchmarkPrices.close })
    .from(benchmarkPrices)
    .where(
      and(
        eq(benchmarkPrices.symbol, symbol),
        gte(benchmarkPrices.date, from),
        lte(benchmarkPrices.date, to),
      ),
    )
    .orderBy(asc(benchmarkPrices.date));
}
