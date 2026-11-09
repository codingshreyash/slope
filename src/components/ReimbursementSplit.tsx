'use client';

import { useState } from 'react';
import { dismissSplitPrompt, removeSplit, splitForReimbursement } from '@/app/(app)/transactions/actions';

export interface SplitPart {
  id: string;
  amount: string;
  categoryName: string;
  categoryKind: string;
}

/**
 * "I paid for other people."
 *
 * Enter what was actually yours; the rest becomes Reimbursement and counts as
 * neither spending nor income.
 *
 * The note about categorizing the repayment is not decoration. Splitting the
 * expense alone understates spending; letting the repayment land in income
 * overstates income by the same amount. Both halves or neither.
 *
 * Secondary actions are text links, never buttons, so collapsed this is the
 * word "Split" sitting in the row of actions under the detail. It opens in
 * place, taking the full width of that row, because a form squeezed into a
 * flex column beside another link is unusable.
 */
export function ReimbursementSplit({
  transactionId,
  currency,
  magnitude,
  formatted,
  splits,
  suggest = false,
}: {
  transactionId: string;
  currency: string;
  /** Absolute transaction amount as a decimal string, e.g. "120.00". */
  magnitude: string;
  formatted: string;
  splits: SplitPart[];
  /** Open and ask, because this charge looks like it may have been shared. */
  suggest?: boolean;
}) {
  const [share, setShare] = useState('');

  if (splits.length > 0) {
    return (
      <section className="basis-full">
        <h2 className="mb-2 text-secondary font-medium text-text-secondary">Split</h2>
        <div className="[&>:last-child]:border-b [&>:last-child]:border-hairline">
          {splits.map((part) => (
            <div
              key={part.id}
              className="flex items-baseline justify-between gap-4 border-t border-hairline py-[11px]"
            >
              <span className="text-body text-text">{part.categoryName}</span>
              <span data-money className="text-body text-text">
                {part.amount}
              </span>
            </div>
          ))}
        </div>
        <form action={removeSplit} className="mt-3">
          <input type="hidden" name="transactionId" value={transactionId} />
          <button type="submit" className="text-compact font-medium text-accent active:opacity-60">
            Remove split
          </button>
          <p className="mt-2 text-secondary leading-normal text-text-muted">
            The Reimbursement part counts as neither spending nor income. File the repayment as
            Reimbursement too when it arrives, or it will count as income.
          </p>
        </form>
      </section>
    );
  }

  // Collapsed: splitting is occasional, and an open form on every transaction
  // is noise on the ones it does not apply to.
  return (
    <details open={suggest} className="[&[open]]:basis-full">
      <summary className="inline-flex cursor-pointer list-none text-compact font-medium text-accent [&::-webkit-details-marker]:hidden">
        Split
      </summary>
      <form action={splitForReimbursement} className="mt-3 max-w-sm">
        <input type="hidden" name="transactionId" value={transactionId} />
        <input type="hidden" name="currency" value={currency} />
        {suggest && (
          <p className="mb-3 text-secondary leading-normal text-text-secondary">
            A charge this size is often shared. If others owe you part of it, split it so only
            your share counts as spending.
          </p>
        )}
        <label htmlFor="own-share" className="block text-secondary text-text-secondary">
          How much of {formatted} was yours?
        </label>
        <input
          id="own-share"
          name="ownShare"
          value={share}
          onChange={(e) => setShare(e.target.value)}
          inputMode="decimal"
          placeholder={magnitude}
          className="mt-2 h-10 w-full rounded-button border border-outline bg-transparent px-3 text-body text-text outline-none placeholder:text-text-muted focus:border-accent"
        />
        <p className="mt-2 text-secondary leading-normal text-text-muted">
          The rest counts as neither spending nor income. When they pay you back, file that
          payment as Reimbursement too, or it will count as income.
        </p>
        <div className="mt-3 flex items-center gap-5">
          <button
            type="submit"
            disabled={!share.trim()}
            className="inline-flex h-10 items-center rounded-button bg-accent px-4 text-compact font-medium text-on-accent transition-opacity active:opacity-80 disabled:opacity-40"
          >
            Split
          </button>
          {suggest && (
            <button
              type="submit"
              formAction={dismissSplitPrompt}
              className="text-compact text-text-secondary active:opacity-60"
            >
              It was all mine
            </button>
          )}
        </div>
      </form>
    </details>
  );
}
