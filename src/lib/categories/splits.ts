/**
 * Splitting a transaction between the owner's share and someone else's.
 *
 * The case this exists for: paying $120 for a dinner where $80 belongs to
 * friends who will pay it back. Slope should report $40 of spending, not $120
 * and not a later $80 of phantom income.
 *
 * Two halves, and both are required:
 *
 *   1. The expense splits into the owner's share (its real category) and the
 *      rest (Reimbursement, counted as neither).
 *   2. The repayment, when it arrives, is categorized as Reimbursement too.
 *
 * Doing only the first understates spending; doing only the second overstates
 * income. Doing both is the only arrangement where the totals are right, which
 * is why the UI says so at the point of splitting.
 */

import { REIMBURSEMENT } from './taxonomy';

export class SplitError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SplitError';
  }
}

export interface SplitPart {
  categorySlug: string;
  amount: bigint;
}

/**
 * Build the two parts of a reimbursement split.
 *
 * `ownShare` is a magnitude — how much of the transaction was genuinely the
 * owner's — and it is re-signed to match the transaction, so the parts always
 * sum to exactly the original. That exactness is not incidental: `totals()`
 * refuses to count a transaction whose splits disagree with it, so an
 * off-by-one-cent split would silently drop the whole transaction from
 * spending.
 */
export function reimbursementSplit(opts: {
  amount: bigint;
  ownShare: bigint;
  ownCategorySlug: string;
}): SplitPart[] {
  const { amount, ownShare, ownCategorySlug } = opts;

  if (amount === 0n) throw new SplitError('A zero-amount transaction cannot be split.');
  if (ownShare < 0n) throw new SplitError('Your share cannot be negative.');

  const magnitude = amount < 0n ? -amount : amount;
  if (ownShare > magnitude) {
    throw new SplitError('Your share cannot exceed the transaction amount.');
  }

  const sign = amount < 0n ? -1n : 1n;
  const own = sign * ownShare;
  const other = amount - own;

  const parts: SplitPart[] = [];
  if (own !== 0n) parts.push({ categorySlug: ownCategorySlug, amount: own });
  if (other !== 0n) parts.push({ categorySlug: REIMBURSEMENT, amount: other });

  // The whole point. Cheap to check, catastrophic to get wrong.
  const total = parts.reduce((sum, p) => sum + p.amount, 0n);
  if (total !== amount) {
    throw new SplitError(`Split parts sum to ${total} but the transaction is ${amount}.`);
  }

  return parts;
}
