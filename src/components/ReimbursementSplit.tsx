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
      <section className="mt-8 overflow-hidden rounded-xl bg-card">
        <header className="border-b border-border px-5 py-4">
          <h2 className="text-body font-medium text-text">Split</h2>
        </header>
        <ul>
          {splits.map((part) => (
            <li
              key={part.id}
              className="flex items-baseline justify-between gap-4 border-b border-border px-5 py-3"
            >
              <span className="text-body text-text">{part.categoryName}</span>
              <span data-money className="text-body text-text">
                {part.amount}
              </span>
            </li>
          ))}
        </ul>
        <form action={removeSplit} className="px-5 py-4">
          <input type="hidden" name="transactionId" value={transactionId} />
          <button
            type="submit"
            className="inline-flex h-10 items-center rounded-full bg-card-active px-5 text-[14px] text-text active:opacity-80"
          >
            Remove split
          </button>
          <p className="mt-2 text-[13px] leading-relaxed text-text-muted">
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
    <details className="group mt-8 rounded-xl bg-card" open={suggest}>
      <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between px-4 text-body text-text [&::-webkit-details-marker]:hidden">
        I paid for other people
        <svg width="16" height="16" viewBox="0 0 20 20" fill="none" aria-hidden className="text-text-muted transition-transform group-open:rotate-90">
          <path d="M8 5l5 5-5 5" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </summary>
      {suggest && (
        <p className="px-4 pb-3 text-[13px] leading-relaxed text-text-secondary">
          A meal this size is often shared. If others owe you part of it, split it so only your
          share counts as spending.
        </p>
      )}
      <form action={splitForReimbursement} className="px-4 pb-4">
        <input type="hidden" name="transactionId" value={transactionId} />
        <input type="hidden" name="currency" value={currency} />
        <label htmlFor="own-share" className="block text-[13px] text-text-secondary">
          How much of {formatted} was yours?
        </label>
        <input
          id="own-share"
          name="ownShare"
          value={share}
          onChange={(e) => setShare(e.target.value)}
          inputMode="decimal"
          placeholder={magnitude}
          className="mt-2 h-11 w-full rounded-lg bg-card-active px-3 text-body text-text outline-none placeholder:text-text-muted focus:ring-2 focus:ring-brand/60"
        />
        <p className="mt-2 text-[13px] leading-relaxed text-text-muted">
          The rest counts as neither spending nor income. When they pay you back, file that
          payment as Reimbursement too, or it will count as income.
        </p>
        <button
          type="submit"
          disabled={!share.trim()}
          className="mt-3 inline-flex h-10 items-center rounded-full bg-card-active px-5 text-[14px] font-medium text-text transition-opacity active:opacity-80 disabled:opacity-40"
        >
          Split
        </button>
      </form>
      {suggest && (
        <form action={dismissSplitPrompt} className="border-t border-border px-4 py-3">
          <input type="hidden" name="transactionId" value={transactionId} />
          <button type="submit" className="text-[14px] text-text-secondary active:opacity-60">
            It was all mine
          </button>
        </form>
      )}
    </details>
  );
}
