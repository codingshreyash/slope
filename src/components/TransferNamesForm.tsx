'use client';

import { useFormStatus } from 'react-dom';
import { saveTransferNames } from '@/app/(app)/settings/actions';

function Save() {
  const { pending } = useFormStatus();
  return (
    <button
      type="submit"
      disabled={pending}
      className="inline-flex h-10 shrink-0 items-center rounded-button bg-control px-3.5 text-compact font-medium text-text disabled:opacity-60 md:h-9"
    >
      {pending ? 'Saving…' : 'Save'}
    </button>
  );
}

/** The owner's name as Zelle and Venmo print it. See lib/transfers/self.ts. */
export function TransferNamesForm({ names }: { names: string[] }) {
  return (
    <form action={saveTransferNames} className="border-y border-hairline py-3">
      <label htmlFor="transfer-names" className="block text-body md:text-compact">
        Your name on Zelle and Venmo
      </label>
      <div className="mt-2.5 flex items-center gap-2 md:max-w-[460px]">
        <input
          id="transfer-names"
          name="names"
          defaultValue={names.join(', ')}
          placeholder="Alex Morgan, A Morgan"
          autoComplete="name"
          className="h-10 min-w-0 flex-1 rounded-button border border-outline bg-transparent px-3 text-body text-text outline-none placeholder:text-text-muted focus:border-accent md:h-9 md:text-compact"
        />
        <Save />
      </div>
      <p className="mt-2 text-secondary leading-normal text-text-muted">
        Payments to this name count as transfers, not spending. Separate spellings with commas.
      </p>
    </form>
  );
}
