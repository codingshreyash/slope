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
 * Manual sync, with a plain summary of what changed. Seeing "0 added" on a
 * second run is how the idempotency claim gets checked by eye, so the counts
 * are shown rather than swallowed.
 */
export function SyncButton({ plaidItemId }: { plaidItemId?: string }) {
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
      setSummary(
        results
          .map((r) => {
            if (r.failed) return `${r.institutionName}: could not sync — ${r.failed}`;
            const parts = [
              `${r.accountsSynced} account${r.accountsSynced === 1 ? '' : 's'}`,
              `${r.transactionsAdded} new`,
              `${r.transactionsUpdated} updated`,
            ];
            if (r.transactionsRemoved) parts.push(`${r.transactionsRemoved} removed`);
            if (r.holdingsSynced) parts.push(`${r.holdingsSynced} holdings`);
            if (r.cashFlowsSynced) parts.push(`${r.cashFlowsSynced} investment flows`);
            if (r.skipped.length) parts.push(`no ${r.skipped.join(', ')}`);
            return `${r.institutionName}: ${parts.join(' · ')}${
              r.warnings.length ? ` — ${r.warnings.join(' ')}` : ''
            }`;
          })
          .join('\n') || 'Nothing connected yet.',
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
        className="rounded-lg border border-border bg-card-active px-3 py-1.5 text-label font-medium text-text transition-opacity active:opacity-80 disabled:opacity-50"
      >
        {busy ? 'Syncing…' : 'Sync'}
      </button>
      {summary && (
        <p className="mt-2 whitespace-pre-line text-label text-text-muted">{summary}</p>
      )}
      {error && (
        <p role="alert" className="mt-2 text-label text-negative">
          {error}
        </p>
      )}
    </div>
  );
}
