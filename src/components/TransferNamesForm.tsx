'use client';

import { useFormStatus } from 'react-dom';
import { saveTransferNames } from '@/app/(app)/settings/actions';

function Save() {
  const { pending } = useFormStatus();
  return (
    <button
      type="submit"
      disabled={pending}
      className="inline-flex h-9 shrink-0 items-center rounded-full bg-card-active px-4 text-[13px] font-medium text-text disabled:opacity-60"
    >
      {pending ? 'Saving…' : 'Save'}
    </button>
  );
}

/** The owner's name as Zelle and Venmo print it. See lib/transfers/self.ts. */
export function TransferNamesForm({ names }: { names: string[] }) {
  return (
    <form action={saveTransferNames} className="px-4 py-3">
      <label htmlFor="transfer-names" className="block text-body text-text">
        Your name on payments
      </label>
      <p className="mt-0.5 text-[13px] leading-relaxed text-text-muted">
        A Zelle or Venmo naming you went to your own account, so it counts as a transfer, not
        spending. Use your full name; separate spellings with commas.
      </p>
      <div className="mt-3 flex items-center gap-2">
        <input
          id="transfer-names"
          name="names"
          defaultValue={names.join(', ')}
          placeholder="Alex Morgan, A Morgan"
          autoComplete="name"
          className="h-10 min-w-0 flex-1 rounded-lg bg-card-active px-3 text-body text-text outline-none placeholder:text-text-muted focus:ring-2 focus:ring-brand/60"
        />
        <Save />
      </div>
    </form>
  );
}
