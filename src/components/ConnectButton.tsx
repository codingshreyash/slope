'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { openPlaidLink } from '@/lib/plaid/link';

async function postJson<T>(path: string, body?: unknown): Promise<T> {
  const response = await fetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body ?? {}),
  });
  const data = (await response.json().catch(() => ({}))) as { error?: string };
  if (!response.ok) throw new Error(data.error ?? 'Something went wrong.');
  return data as T;
}

/**
 * Connects a new institution, or re-authenticates an existing one when given
 * `plaidItemId` (Link's update mode).
 */
export function ConnectButton({
  plaidItemId,
  accountSelection = false,
  label = 'Connect account',
  variant = 'primary',
}: {
  plaidItemId?: string;
  /** Update mode with account selection — adds accounts to an existing link. */
  accountSelection?: boolean;
  label?: string;
  variant?: 'primary' | 'secondary';
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function connect() {
    setBusy(true);
    setError(null);
    try {
      const { linkToken } = await postJson<{ linkToken: string }>('/api/plaid/link-token', {
        plaidItemId,
        accountSelection,
      });

      const publicToken = await openPlaidLink(linkToken);
      if (!publicToken) {
        setBusy(false);
        return; // Closed without finishing.
      }

      await postJson('/api/plaid/exchange', { publicToken });
      router.refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Something went wrong.');
    } finally {
      setBusy(false);
    }
  }

  const classes =
    variant === 'primary'
      ? 'w-full rounded-lg bg-brand px-4 py-3 text-body font-medium text-on-brand'
      : 'inline-flex h-9 items-center rounded-full bg-card-active px-4 text-[13px] font-medium text-text';

  return (
    <div>
      <button
        type="button"
        onClick={connect}
        disabled={busy}
        className={`${classes} transition-opacity active:opacity-80 disabled:opacity-50`}
      >
        {busy ? 'Connecting…' : label}
      </button>
      {error && (
        <p role="alert" className="mt-2 text-[13px] text-negative">
          {error}
        </p>
      )}
    </div>
  );
}
