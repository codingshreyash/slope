/**
 * Independent classification signals for the multi-signal engine.
 *
 * Pure: no database or framework imports. All money checks use `bigint` minor
 * units directly.
 */

import { type ClassifiableTransaction, ruleMatches } from './classify';
import { recallCategory, recallCategoryDistribution } from './history';
import { scoreKeywordSignal } from './keywords';
import { TRANSFER, UNCATEGORIZED, mapProviderCategory } from './taxonomy';
import type { EngineDecision, SignalContext, SignalVote } from './types';
import { normalizeMerchant } from '@/lib/subscriptions/detect-key';
import { isPaymentApp, isPaymentToSelf } from '@/lib/transfers/self';

const BROAD_PRIMARY = new Set([
  'GENERAL_MERCHANDISE',
  'GENERAL_SERVICES',
  'GOVERNMENT_AND_NON_PROFIT',
]);

const FOOD_TOKENS = /\b(cafe|coffee|espresso|bakery|bagel|bistro|deli|tea|boba|juice|sandwich)\b/i;

function isCashWithdrawal(description: string): boolean {
  if (/\b(fee|deposit|return|returned|transfer|xfer|reversal|adjustment)\b/i.test(description)) {
    return false;
  }
  return /\b(atm|cash)\b.*\bw(ith)?d(ra)?w(al)?\b|\bw(ith)?d(ra)?w(al)?\b.*\b(atm|cash)\b|\batm\s+w\/d\b/i.test(
    description,
  );
}

/**
 * Authoritative short-circuits that bypass multi-signal scoring:
 *   1. Owner's manual category
 *   2. Owner-defined categorization rules (ordered by priority, then specificity)
 *   3. Payment-app transfer naming the owner
 */
export function checkAuthoritativeSignal(
  txn: ClassifiableTransaction,
  ctx: SignalContext,
  manualSlug?: string | null,
): EngineDecision | null {
  if (manualSlug) {
    return {
      kind: 'confident',
      categorySlug: manualSlug,
      source: 'manual',
      confidence: 1,
      reasons: ['Manually categorized'],
    };
  }

  const ordered = [...ctx.rules].sort(
    (a, b) => a.priority - b.priority || b.matcherValue.length - a.matcherValue.length,
  );
  for (const rule of ordered) {
    if (ruleMatches(rule, txn)) {
      return {
        kind: 'confident',
        categorySlug: rule.categorySlug,
        source: 'rule',
        ruleValue: rule.matcherValue,
        confidence: 1,
        reasons: [`Matched rule "${rule.matcherValue}"`],
      };
    }
  }

  if (isPaymentToSelf(txn.originalDescription, txn.merchantName, ctx.ownerNames)) {
    return {
      kind: 'confident',
      categorySlug: TRANSFER,
      source: 'transfer',
      confidence: 1,
      reasons: ['Payment to yourself'],
    };
  }

  return null;
}

/**
 * Collect independent votes from history, Plaid provider categories, keywords,
 * and bigint/recurrence heuristics.
 */
export function collectSignalVotes(
  txn: ClassifiableTransaction,
  ctx: SignalContext,
): SignalVote[] {
  const votes: SignalVote[] = [];

  // 1. Historical merchant patterns
  let hasSplitHistory = false;
  if (txn.amount !== undefined) {
    const recalled = recallCategory(
      txn.merchantName,
      txn.originalDescription,
      txn.amount,
      ctx.learned,
    );
    if (recalled) {
      votes.push({
        signal: 'history',
        categorySlug: recalled,
        weight: 0.8,
        reason: 'Matches your past categorization for this merchant',
      });
    } else {
      const dist = recallCategoryDistribution(
        txn.merchantName,
        txn.originalDescription,
        txn.amount,
        ctx.learnedDist,
      );
      const significant = dist.filter((entry) => entry.share >= 0.2);
      hasSplitHistory = significant.length >= 2;
      for (const entry of dist) {
        if (entry.share < 0.15) continue;
        const pct = Math.round(entry.share * 100);
        votes.push({
          signal: 'history',
          categorySlug: entry.slug,
          weight: entry.share * 0.75,
          reason: `${pct}% of past transactions for this merchant`,
        });
      }
    }
  }

  // 2. Provider (Plaid PFC) signal
  const mapped = mapProviderCategory(
    txn.providerCategoryPrimary,
    txn.providerCategoryDetailed,
  );
  const hasOwnerNames = ctx.ownerNames.some((n) => n.trim().length > 0);
  const paymentApp = isPaymentApp(txn.originalDescription, txn.merchantName);

  if (
    mapped === UNCATEGORIZED &&
    (txn.providerCategoryDetailed === 'TRANSFER_IN_TRANSFER_IN_FROM_APPS' ||
      txn.providerCategoryDetailed === 'TRANSFER_OUT_TRANSFER_OUT_TO_APPS' ||
      paymentApp)
  ) {
    if (txn.amount !== undefined && txn.amount > 0n) {
      votes.push(
        {
          signal: 'provider',
          categorySlug: 'reimbursement',
          weight: 0.45,
          reason: 'Payment app inflow (could be reimbursement)',
        },
        {
          signal: 'provider',
          categorySlug: 'income',
          weight: 0.35,
          reason: 'Payment app inflow (could be income)',
        },
      );
    } else if (txn.amount !== undefined && txn.amount < 0n && paymentApp) {
      if (hasOwnerNames) {
        // Owner names are configured and did not match self: payment to another person.
        votes.push({
          signal: 'provider',
          categorySlug: 'other_spending',
          weight: 0.8,
          reason: 'Payment app outflow to another person',
        });
      } else {
        votes.push(
          {
            signal: 'provider',
            categorySlug: 'other_spending',
            weight: 0.45,
            reason: 'Payment app outflow',
          },
          {
            signal: 'provider',
            categorySlug: TRANSFER,
            weight: 0.3,
            reason: 'Payment app transfer',
          },
        );
      }
    }
  } else if (mapped !== UNCATEGORIZED) {
    const detailedMatch =
      txn.providerCategoryDetailed &&
      mapProviderCategory(null, txn.providerCategoryDetailed) === mapped;
    if (detailedMatch) {
      votes.push({
        signal: 'provider',
        categorySlug: mapped,
        weight: 0.85,
        reason: `Bank category: ${txn.providerCategoryDetailed}`,
      });
    } else if (
      txn.providerCategoryPrimary &&
      BROAD_PRIMARY.has(txn.providerCategoryPrimary)
    ) {
      if (!hasSplitHistory) {
        votes.push({
          signal: 'provider',
          categorySlug: mapped,
          weight: 0.45,
          reason: `Broad bank category: ${txn.providerCategoryPrimary}`,
        });
      }
    } else {
      votes.push({
        signal: 'provider',
        categorySlug: mapped,
        weight: 0.78,
        reason: `Bank category: ${txn.providerCategoryPrimary ?? 'provider'}`,
      });
    }
  }

  // 3. Keyword / MCC-style signal (skip broad retail boost when split history exists)
  for (const kv of scoreKeywordSignal(txn)) {
    if (hasSplitHistory && kv.categorySlug === 'shopping') continue;
    votes.push(kv);
  }

  // 4. Amount & recurrence heuristics (bigint-only)
  const subKey = normalizeMerchant(txn.merchantName, txn.originalDescription);
  if (subKey && ctx.subscriptionMerchants.has(subKey)) {
    const subSlug = ctx.subscriptionMerchants.get(subKey);
    if (subSlug && subSlug !== UNCATEGORIZED) {
      votes.push({
        signal: 'heuristic',
        categorySlug: subSlug,
        weight: 0.4,
        reason: 'Matches active subscription',
      });
    } else {
      votes.push(
        {
          signal: 'heuristic',
          categorySlug: 'bills_utilities',
          weight: 0.3,
          reason: 'Recurring subscription pattern',
        },
        {
          signal: 'heuristic',
          categorySlug: 'entertainment',
          weight: 0.2,
          reason: 'Recurring subscription pattern',
        },
      );
    }
  }

  if (txn.amount !== undefined && txn.amount < 0n) {
    if (isCashWithdrawal(txn.originalDescription)) {
      votes.push({
        signal: 'heuristic',
        categorySlug: 'cash',
        weight: 0.8,
        reason: 'ATM / cash withdrawal description',
      });
    }

    const text = `${txn.merchantName ?? ''} ${txn.originalDescription}`;
    if (txn.amount >= -2500n && FOOD_TOKENS.test(text)) {
      votes.push({
        signal: 'heuristic',
        categorySlug: 'dining',
        weight: 0.2,
        reason: 'Small food/cafe amount',
      });
    }

    if (txn.amount <= -50000n && txn.amount % 5000n === 0n) {
      votes.push(
        {
          signal: 'heuristic',
          categorySlug: 'bills_utilities',
          weight: 0.2,
          reason: 'Large round payment amount',
        },
        {
          signal: 'heuristic',
          categorySlug: 'loan_payments',
          weight: 0.15,
          reason: 'Large round payment amount',
        },
      );
    }
  }

  return votes;
}
