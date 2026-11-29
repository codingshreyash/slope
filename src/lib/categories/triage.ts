/**
 * Server-side swipe triage queue.
 *
 * Returns uncategorized transactions ordered for fast 1-swipe confirmation,
 * with a guaranteed top-2 TriagePair (from `classificationCandidates` or a
 * sign-aware fallback) and a clean `ruleSuggestion`.
 */

import 'server-only';
import { desc, eq, sql } from 'drizzle-orm';
import { db } from '@/db';
import { accounts, categories, transactions } from '@/db/schema';
import { format } from '@/lib/money';
import { isPaymentApp } from '@/lib/transfers/self';
import { descriptionKey } from './history';
import type { TriageItem, TriagePair } from './types';

export type { TriageItem } from './types';

function fallbackPair(
  amount: bigint,
  merchantName: string | null,
  originalDescription: string,
): TriagePair {
  if (amount > 0n) {
    return {
      primary: {
        categorySlug: 'reimbursement',
        confidence: 0.4,
        reasons: ['Money arriving — could be a reimbursement'],
      },
      secondary: {
        categorySlug: 'income',
        confidence: 0.3,
        reasons: ['Money arriving — could be income'],
      },
    };
  }
  if (isPaymentApp(originalDescription, merchantName)) {
    return {
      primary: {
        categorySlug: 'other_spending',
        confidence: 0.4,
        reasons: ['Payment app outflow'],
      },
      secondary: {
        categorySlug: 'transfer',
        confidence: 0.3,
        reasons: ['Own-account transfer'],
      },
    };
  }
  return {
    primary: {
      categorySlug: 'other_spending',
      confidence: 0.4,
      reasons: ['General spending'],
    },
    secondary: {
      categorySlug: 'shopping',
      confidence: 0.3,
      reasons: ['Retail / general purchase'],
    },
  };
}

function cleanBankPrefix(raw: string): string {
  const cleaned = raw
    .trim()
    .replace(/^(?:visa\s+)?dda\s+(?:pur|ref|db|cr)?\s*(?:ap\s+)?(?:\d+\s+)*/i, '')
    .replace(
      /^(?:pos|debit\s+card|debit|card\s+purchase|purchase|recurring\s+payment|checkcard|ach\s+(?:debit|credit|withdrawal|deposit))\s+(?:\d+\s+)*/i,
      '',
    )
    .replace(/^(?:sq|tst|sp|py|dd|pp|paypal|pos|ic|bt|wpy)\s?\*\s*/i, '')
    .replace(/^(?:\d{4,}\s+)+/, '')
    .trim();
  return cleaned || raw.trim();
}

function suggestRuleValue(merchantName: string | null, originalDescription: string): string {
  const merchant = merchantName?.trim();
  const base = merchant && merchant.length >= 2 ? cleanBankPrefix(merchant) : cleanBankPrefix(originalDescription);
  const key = descriptionKey(base);
  if (key && key.length >= 4) {
    const words = base.split(/\s+/).filter((w) => w && !/^\d+$/.test(w) && !w.includes('#')).slice(0, 3);
    if (words.length > 0) return words.join(' ');
  }
  return base.slice(0, 32);
}

export async function getTriageQueue(limit = 50): Promise<TriageItem[]> {
  const rows = await db
    .select({
      id: transactions.id,
      merchantName: transactions.merchantName,
      originalDescription: transactions.originalDescription,
      amount: transactions.amount,
      currency: transactions.currency,
      date: transactions.date,
      accountName: accounts.name,
      accountMask: accounts.mask,
      classificationCandidates: transactions.classificationCandidates,
    })
    .from(transactions)
    .innerJoin(accounts, eq(accounts.id, transactions.accountId))
    .innerJoin(categories, eq(categories.id, transactions.categoryId))
    .where(eq(categories.kind, 'uncategorized'))
    .orderBy(
      sql`${transactions.triageSkippedAt} ASC NULLS FIRST`,
      desc(transactions.date),
      desc(transactions.createdAt),
    )
    .limit(limit);

  return rows.map((row) => ({
    id: row.id,
    merchantName: row.merchantName,
    originalDescription: row.originalDescription,
    amountFormatted: format({ minor: row.amount, currency: row.currency }),
    amountMinor: row.amount.toString(),
    currency: row.currency,
    date: row.date,
    accountName: row.accountName,
    accountMask: row.accountMask,
    pair:
      row.classificationCandidates ??
      fallbackPair(row.amount, row.merchantName, row.originalDescription),
    ruleSuggestion: suggestRuleValue(row.merchantName, row.originalDescription),
  }));
}
