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
  /**
   * `link` is the hand-off's default for anything secondary — a text link,
   * never a button. `outline` is the one bordered control on Accounts.
   */
  variant?: 'primary' | 'secondary' | 'outline' | 'link' | 'accent';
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

  const classes = {
    primary: 'min-h-[44px] w-full rounded-field bg-accent px-4 py-3 text-body font-medium text-on-accent',
    outline:
      'min-h-[44px] w-full rounded-block border border-outline px-4 py-3 text-body font-medium text-text',
    secondary: 'inline-flex min-h-[44px] items-center rounded-button bg-control px-4 text-secondary font-medium text-text',
    link: 'inline-flex min-h-[44px] items-center text-secondary font-medium text-accent',
    accent: 'inline-flex min-h-[44px] items-center rounded-button bg-accent px-3 text-secondary font-medium text-on-accent',
  }[variant];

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
        <p role="alert" className="mt-2 text-secondary text-negative">
          {error}
        </p>
      )}
    </div>
  );
}
