/**
 * Pure keyword and MCC-style token rules for transaction descriptions.
 *
 * Runs over normalized `merchantName + originalDescription` without touching
 * the database. Used as one independent signal in the multi-signal engine.
 */

import type { ClassifiableTransaction } from './classify';
import type { SignalVote } from './types';

interface KeywordRule {
  pattern: RegExp;
  categorySlug: string;
  weight: number;
  reason: string;
}

const KEYWORD_RULES: readonly KeywordRule[] = [
  // Groceries
  {
    pattern:
      /\b(trader joe'?s?|whole foods|safeway|kroger|aldi|wegmans|publix|sprouts|h-?e-?b|wegman|costco|sam'?s club|supermarket|grocery|fresh market|instacart|erewhon)\b/i,
    categorySlug: 'groceries',
    weight: 0.65,
    reason: 'Grocery / supermarket merchant keyword',
  },
  // Dining & Coffee
  {
    pattern:
      /\b(starbucks|peet'?s|blue bottle|philz|dunkin|coffee|cafe|espresso|bakery|bagel|chipotle|sweetgreen|cava|panera|mcdonald'?s?|chick-fil-a|shake shack|in-n-out|doordash|uber\s*eats|grubhub|postmates|restaurant|bistro|taqueria|pizzeria|sushi|ramen|steakhouse|diner)\b/i,
    categorySlug: 'dining',
    weight: 0.5,
    reason: 'Dining / cafe merchant keyword',
  },
  // Transportation & Fuel
  {
    pattern:
      /\b(lyft|waymo|chevron|shell|exxon|mobil|arco|valero|gas station|fuel|mta|bart|caltrain|metro|transit|clipper|e-?zpass|fastrak|toll|parking|parkwhiz|spothero|chargepoint|evgo|supercharger)\b/i,
    categorySlug: 'transportation',
    weight: 0.6,
    reason: 'Transit / fuel / rideshare keyword',
  },
  {
    // Uber rides, excluding Uber Eats
    pattern: /\buber\b(?!\s*eats)/i,
    categorySlug: 'transportation',
    weight: 0.55,
    reason: 'Rideshare keyword (Uber)',
  },
  // Travel
  {
    pattern:
      /\b(united air|delta air|american air|southwest air|jetblue|alaska air|airlines?|airways|marriott|hilton|hyatt|airbnb|vrbo|hotel|expedia|booking\.com|kayak|amtrak)\b/i,
    categorySlug: 'travel',
    weight: 0.65,
    reason: 'Airline / lodging / travel keyword',
  },
  // Health & Pharmacy & Fitness
  {
    pattern:
      /\b(cvs|walgreens|rite aid|pharmacy|drugstore|hospital|clinic|medical|dental|dentist|optometry|therapy|therapist|urgent care|kaiser|one medical|quest diagnostics|labcorp|equinox|peloton|planet fitness|orangetheory|soulcycle|sephora|ulta)\b/i,
    categorySlug: 'health',
    weight: 0.6,
    reason: 'Health / pharmacy / fitness keyword',
  },
  // Bills & Utilities & Telecom & Insurance
  {
    pattern:
      /\b(pg&e|pge|coned|con ed|edison|electric|comcast|xfinity|verizon|at&t|t-?mobile|mint mobile|google fi|internet|utility|utilities|geico|state farm|progressive|allstate|lemonade|icloud|aws|google cloud|dropbox)\b/i,
    categorySlug: 'bills_utilities',
    weight: 0.6,
    reason: 'Utility / telecom / insurance keyword',
  },
  // Entertainment & Streaming
  {
    pattern:
      /\b(netflix|spotify|hulu|disney\s*\+|disney plus|hbo|apple tv|youtube|twitch|audible|playstation|xbox|nintendo|steamgames|steam|amc|regal|cinemark|ticketmaster|stubhub|seatgeek|eventbrite|cinema|theater|theatre)\b/i,
    categorySlug: 'entertainment',
    weight: 0.6,
    reason: 'Streaming / entertainment keyword',
  },
  // Shopping
  {
    pattern:
      /\b(amazon|amzn|target|walmart|best buy|apple store|apple\.com|ikea|home depot|lowe'?s|nordstrom|uniqlo|zara|old navy|nike|rei|patagonia|lululemon|etsy|ebay|wayfair)\b/i,
    categorySlug: 'shopping',
    weight: 0.5,
    reason: 'Retail / shopping merchant keyword',
  },
  // Bank Fees
  {
    pattern:
      /\b(overdraft|nsf fee|wire fee|atm fee|late fee|annual fee|monthly service fee|maintenance fee|foreign transaction fee|bank fee)\b/i,
    categorySlug: 'fees',
    weight: 0.7,
    reason: 'Bank / service fee keyword',
  },
  // Loan Payments
  {
    pattern:
      /\b(mortgage|student loan|nelnet|navient|mohela|auto loan|car payment|loan payment)\b/i,
    categorySlug: 'loan_payments',
    weight: 0.65,
    reason: 'Loan / mortgage payment keyword',
  },
  // Income
  {
    pattern:
      /\b(payroll|direct deposit|salary|paycheck|gusto|adp|workday|rippling|irs treas|tax refund|dividend|interest paid|interest earned)\b/i,
    categorySlug: 'income',
    weight: 0.65,
    reason: 'Payroll / deposit / interest keyword',
  },
];

function normalizeText(txn: ClassifiableTransaction): string {
  return `${txn.merchantName ?? ''} ${txn.originalDescription}`
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Score a transaction against keyword / MCC-style merchant patterns.
 * Returns at most one vote per categorySlug (taking the highest weight).
 */
export function scoreKeywordSignal(txn: ClassifiableTransaction): SignalVote[] {
  const text = normalizeText(txn);
  if (!text) return [];

  const bySlug = new Map<string, SignalVote>();
  for (const rule of KEYWORD_RULES) {
    if (!rule.pattern.test(text)) continue;
    const existing = bySlug.get(rule.categorySlug);
    if (!existing || rule.weight > existing.weight) {
      bySlug.set(rule.categorySlug, {
        signal: 'keyword',
        categorySlug: rule.categorySlug,
        weight: rule.weight,
        reason: rule.reason,
      });
    }
  }
  return [...bySlug.values()];
}
