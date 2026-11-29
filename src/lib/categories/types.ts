/**
 * Types for the multi-signal categorization engine and swipe triage queue.
 *
 * Pure data contracts — no database or framework imports.
 */

import type { CategorySource, Rule } from './classify';
import type { Learned, MerchantDistEntry } from './history';

export type SignalName =
  | 'rule'
  | 'transfer'
  | 'history'
  | 'provider'
  | 'keyword'
  | 'heuristic';

export interface SignalVote {
  signal: SignalName;
  categorySlug: string;
  weight: number;
  reason: string;
}

export interface CategoryCandidate {
  categorySlug: string;
  confidence: number;
  reasons: string[];
}

export interface TriagePair {
  primary: CategoryCandidate;
  secondary: CategoryCandidate;
}

export type EngineDecision =
  | {
      kind: 'confident';
      categorySlug: string;
      source: CategorySource;
      ruleValue?: string;
      confidence: number;
      reasons: string[];
    }
  | {
      kind: 'ambiguous';
      pair: TriagePair;
    }
  | {
      kind: 'unknown';
    };

export interface SignalContext {
  rules: readonly Rule[];
  ownerNames: readonly string[];
  learned: ReadonlyMap<string, Learned>;
  learnedDist: ReadonlyMap<string, readonly MerchantDistEntry[]>;
  /** Normalized merchant -> categorySlug (or null if subscription is uncategorized). */
  subscriptionMerchants: ReadonlyMap<string, string | null>;
}

export interface TriageItem {
  id: string;
  merchantName: string | null;
  originalDescription: string;
  amountFormatted: string;
  amountMinor: string;
  currency: string;
  date: string;
  accountName: string;
  accountMask: string | null;
  pair: TriagePair;
  ruleSuggestion: string;
}
