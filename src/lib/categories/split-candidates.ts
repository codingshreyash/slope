import 'server-only';
import { and, desc, eq, gte, inArray, lte, notExists } from 'drizzle-orm';
import { db } from '@/db';
import { categories, transactionSplits, transactions } from '@/db/schema';
import { addDays, type FinancialDate } from '@/lib/dates';
import {
  SPLIT_PROMPT_CATEGORIES,
  SPLIT_PROMPT_MIN_MINOR,
  SPLIT_PROMPT_RECENT_DAYS,
  wantsSplitPrompt,
} from './split-prompt';

export interface SplitCandidate {
  id: string;
  name: string;
  amount: bigint;
  currency: string;
  date: FinancialDate;
}

/**
 * Recent charges worth asking "was this shared?" about, newest first.
 *
 * The query narrows; `wantsSplitPrompt` decides, so the rule lives in one
 * place and the database cannot quietly disagree with its tests.
 */
export async function listSplitCandidates(today: FinancialDate): Promise<SplitCandidate[]> {
  const rows = await db
    .select({
      id: transactions.id,
      merchantName: transactions.merchantName,
      description: transactions.originalDescription,
      amount: transactions.amount,
      currency: transactions.currency,
      date: transactions.date,
      dismissed: transactions.splitPromptDismissed,
      slug: categories.slug,
    })
    .from(transactions)
    .innerJoin(categories, eq(categories.id, transactions.categoryId))
    .where(
      and(
        inArray(categories.slug, [...SPLIT_PROMPT_CATEGORIES]),
        lte(transactions.amount, -SPLIT_PROMPT_MIN_MINOR),
        gte(transactions.date, addDays(today, -SPLIT_PROMPT_RECENT_DAYS)),
        eq(transactions.splitPromptDismissed, false),
        eq(transactions.excludedFromSpending, false),
        notExists(db.select().from(transactionSplits).where(eq(transactionSplits.transactionId, transactions.id))),
      ),
    )
    .orderBy(desc(transactions.date));

  return rows
    .filter((r) =>
      wantsSplitPrompt(
        { categorySlug: r.slug, amount: r.amount, date: r.date, dismissed: r.dismissed, alreadySplit: false },
        today,
      ),
    )
    .map((r) => ({
      id: r.id,
      name: r.merchantName ?? r.description,
      amount: r.amount,
      currency: r.currency,
      date: r.date,
    }));
}
