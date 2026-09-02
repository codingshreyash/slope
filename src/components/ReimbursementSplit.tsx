'use client';

import { useState } from 'react';
import { removeSplit, splitForReimbursement } from '@/app/(app)/transactions/actions';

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
}: {
  transactionId: string;
  currency: string;
  /** Absolute transaction amount as a decimal string, e.g. "120.00". */
  magnitude: string;
  formatted: string;
  splits: SplitPart[];
}) {
  const [share, setShare] = useState('');

  if (splits.length > 0) {
    return (
      <section className="mt-4 overflow-hidden rounded-xl border border-border bg-card">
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
            className="w-full rounded-lg border border-border bg-card-active px-4 py-2.5 text-body text-text active:opacity-80"
          >
            Remove split
          </button>
          <p className="mt-2 text-label leading-relaxed text-text-muted">
            The Reimbursement part counts as neither spending nor income. Categorize the
            repayment as Reimbursement too when it arrives — otherwise it lands in income and
            cancels the correction.
          </p>
        </form>
      </section>
    );
  }

  return (
    <form action={splitForReimbursement} className="mt-4">
      <input type="hidden" name="transactionId" value={transactionId} />
      <input type="hidden" name="currency" value={currency} />

      <fieldset className="rounded-xl border border-border bg-card px-5 py-4">
        <legend className="px-1 text-label uppercase tracking-wider text-text-muted">
          I paid for other people
        </legend>

        <label className="mt-2 block text-body text-text-secondary">
          How much of {formatted} was actually yours?
        </label>
        <input
          name="ownShare"
          value={share}
          onChange={(e) => setShare(e.target.value)}
          inputMode="decimal"
          placeholder={magnitude}
          className="mt-2 w-full rounded-lg border border-border bg-surface px-3 py-2 text-body text-text outline-none placeholder:text-text-muted focus:border-brand"
        />

        <p className="mt-2 text-label leading-relaxed text-text-muted">
          The rest becomes Reimbursement and counts as neither spending nor income. When the
          repayment arrives, categorize it as Reimbursement too — splitting the expense but
          leaving the repayment as income would overstate income by exactly the amount you
          reclaimed.
        </p>

        <button
          type="submit"
          disabled={!share.trim()}
          className="mt-3 w-full rounded-lg bg-brand px-4 py-2.5 text-body font-medium text-on-brand transition-opacity active:opacity-80 disabled:opacity-40"
        >
          Split
        </button>
      </fieldset>
    </form>
  );
}
