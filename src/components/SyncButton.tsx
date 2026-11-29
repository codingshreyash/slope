'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';

interface SyncResult {
  institutionName: string;
  accountsSynced: number;
  transactionsAdded: number;
  transactionsUpdated: number;
  transactionsRemoved: number;
  holdingsSynced: number;
  cashFlowsSynced: number;
  skipped: string[];
  warnings: string[];
  failed?: string;
}

/**
 * Manual sync, with a plain answer: up to date, how many new transactions, or
 * which institution could not be reached. The detailed counts are in the
 * response for anyone checking idempotency by hand.
 */
export function SyncButton({
  plaidItemId,
  variant = 'link',
  label = 'Sync now',
}: {
  plaidItemId?: string;
  variant?: 'link' | 'outline';
  label?: string;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [summary, setSummary] = useState<string | null>(null);

  async function sync() {
    setBusy(true);
    setError(null);
    setSummary(null);
    try {
      const response = await fetch('/api/plaid/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ plaidItemId }),
      });
      const data = (await response.json().catch(() => ({}))) as {
        error?: string;
        results?: SyncResult[];
      };
      if (!response.ok) throw new Error(data.error ?? 'Sync failed.');

      const results = data.results ?? [];
      const failed = results.filter((r) => r.failed);
      const added = results.reduce((n, r) => n + (r.failed ? 0 : r.transactionsAdded), 0);
      setSummary(
        failed.length > 0
          ? `Could not update ${failed.map((r) => r.institutionName).join(' or ')}. Try again shortly.`
          : added > 0
            ? `${added} new transaction${added === 1 ? '' : 's'}`
            : 'Up to date',
      );
      router.refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Sync failed.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      <button
        type="button"
        onClick={sync}
        disabled={busy}
        className={`${
          variant === 'outline'
            ? 'inline-flex min-h-[44px] items-center rounded-button border border-outline px-3 text-secondary font-medium text-text'
            : 'inline-flex min-h-[44px] items-center text-body font-medium text-accent'
        } transition-opacity active:opacity-70 disabled:opacity-60`}
      >
        {busy ? 'Syncing…' : label}
      </button>
      {summary && (
        <p role="status" className="mt-2 text-secondary text-text-muted">{summary}</p>
      )}
      {error && (
        <p role="alert" className="mt-2 text-secondary text-negative">
          {error}
        </p>
      )}
    </div>
  );
}
