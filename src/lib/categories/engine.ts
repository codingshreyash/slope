/**
 * Multi-signal categorization engine.
 *
 * Aggregates independent SignalVotes into either:
 *   - `confident`: high confidence (>= 0.75) and clear margin (>= 0.25)
 *   - `ambiguous`: top-2 TriagePair (X vs Y) for 1-swipe user confirmation
 *   - `unknown`: insufficient signal (< 0.25)
 *
 * Pure: no database or framework imports.
 */

import type { CategorySource, ClassifiableTransaction } from './classify';
import { checkAuthoritativeSignal, collectSignalVotes } from './signals';
import { TRANSFER, kindOf } from './taxonomy';
import type { CategoryCandidate, EngineDecision, SignalContext, SignalVote } from './types';
import { isPaymentApp } from '@/lib/transfers/self';

export const CONFIDENT_MIN = 0.75;
export const MARGIN_MIN = 0.25;
export const AMBIGUOUS_MIN = 0.25;

function fallbackCandidate(
  txn: ClassifiableTransaction,
  primarySlug: string,
): CategoryCandidate {
  if (txn.amount !== undefined && txn.amount > 0n) {
    return primarySlug === 'reimbursement'
      ? { categorySlug: 'income', confidence: 0.2, reasons: ['Common inflow category'] }
      : { categorySlug: 'reimbursement', confidence: 0.2, reasons: ['Common inflow category'] };
  }
  if (isPaymentApp(txn.originalDescription, txn.merchantName)) {
    return primarySlug === TRANSFER
      ? { categorySlug: 'other_spending', confidence: 0.2, reasons: ['Payment app spending'] }
      : { categorySlug: TRANSFER, confidence: 0.2, reasons: ['Payment app transfer'] };
  }
  return primarySlug === 'other_spending'
    ? { categorySlug: 'shopping', confidence: 0.2, reasons: ['Retail / general purchase'] }
    : { categorySlug: 'other_spending', confidence: 0.2, reasons: ['General spending fallback'] };
}

function dominantSource(votes: readonly SignalVote[]): CategorySource {
  let historyWeight = 0;
  let otherWeight = 0;
  for (const v of votes) {
    if (v.signal === 'history') historyWeight += v.weight;
    else otherWeight += v.weight;
  }
  return historyWeight > 0 && historyWeight >= otherWeight ? 'history' : 'provider';
}

export function evaluateTransaction(
  txn: ClassifiableTransaction & { id?: string },
  ctx: SignalContext,
  manualSlug?: string | null,
): EngineDecision {
  const authoritative = checkAuthoritativeSignal(txn, ctx, manualSlug);
  if (authoritative) return authoritative;

  const rawVotes = collectSignalVotes(txn, ctx);

  // Sign guard: inflows never get spending candidates; outflows never get income candidates.
  const votes = rawVotes.filter((v) => {
    if (txn.amount === undefined) return true;
    const kind = kindOf(v.categorySlug);
    if (txn.amount > 0n && kind === 'spending') return false;
    if (txn.amount < 0n && kind === 'income') return false;
    return true;
  });

  if (votes.length === 0) return { kind: 'unknown' };

  const grouped = new Map<
    string,
    { rawWeight: number; reasons: string[]; votes: SignalVote[] }
  >();
  for (const vote of votes) {
    const entry = grouped.get(vote.categorySlug) ?? {
      rawWeight: 0,
      reasons: [],
      votes: [],
    };
    entry.rawWeight += vote.weight;
    if (!entry.reasons.includes(vote.reason)) entry.reasons.push(vote.reason);
    entry.votes.push(vote);
    grouped.set(vote.categorySlug, entry);
  }

  const candidates: Array<CategoryCandidate & { source: CategorySource }> = [];
  for (const [categorySlug, entry] of grouped) {
    candidates.push({
      categorySlug,
      confidence: Math.min(1, Math.round(entry.rawWeight * 1000) / 1000),
      reasons: entry.reasons,
      source: dominantSource(entry.votes),
    });
  }

  candidates.sort(
    (a, b) => b.confidence - a.confidence || a.categorySlug.localeCompare(b.categorySlug),
  );

  const top = candidates[0];
  if (!top || top.confidence < AMBIGUOUS_MIN) {
    return { kind: 'unknown' };
  }

  const second = candidates[1];
  const margin = top.confidence - (second?.confidence ?? 0);

  if (top.confidence >= CONFIDENT_MIN && margin >= MARGIN_MIN) {
    return {
      kind: 'confident',
      categorySlug: top.categorySlug,
      source: top.source,
      confidence: top.confidence,
      reasons: top.reasons,
    };
  }

  const primary: CategoryCandidate = {
    categorySlug: top.categorySlug,
    confidence: top.confidence,
    reasons: top.reasons,
  };
  const secondary: CategoryCandidate =
    second && second.confidence >= 0.15
      ? {
          categorySlug: second.categorySlug,
          confidence: second.confidence,
          reasons: second.reasons,
        }
      : fallbackCandidate(txn, top.categorySlug);

  return {
    kind: 'ambiguous',
    pair: { primary, secondary },
  };
}
