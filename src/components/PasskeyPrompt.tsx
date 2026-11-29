'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { startRegistration } from '@simplewebauthn/browser';

const LOCAL_KEY = 'slope_passkey_local';
const DISMISSED_KEY = 'slope_passkey_dismissed';

/**
 * Sleek single-line dismissible prompt on Home offering 1-tap Touch ID /
 * platform passkey registration on the current device when supported and not
 * already registered or dismissed.
 */
export function PasskeyPrompt({ className = '' }: { className?: string }) {
  const router = useRouter();
  const [visible, setVisible] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;

    async function checkAvailability() {
      try {
        if (
          typeof window === 'undefined' ||
          localStorage.getItem(LOCAL_KEY) ||
          localStorage.getItem(DISMISSED_KEY)
        ) {
          return;
        }
        const check = window.PublicKeyCredential?.isUserVerifyingPlatformAuthenticatorAvailable;
        if (!check) return;
        const available = await check();
        if (!cancelled && available) {
          setVisible(true);
        }
      } catch {
        // Platform authenticator check failed or blocked; stay hidden.
      }
    }

    void checkAvailability();
    return () => {
      cancelled = true;
    };
  }, []);

  if (!visible) return null;

  async function handleRegister() {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const optRes = await fetch('/api/auth/register/options', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      const options = await optRes.json().catch(() => ({}));
      if (!optRes.ok) {
        throw new Error((options as { error?: string }).error ?? 'Could not start registration.');
      }

      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const attestation = await startRegistration({ optionsJSON: options as any });

      const verifyRes = await fetch('/api/auth/register/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ response: attestation, label: 'Touch ID' }),
      });
      const verifyData = (await verifyRes.json().catch(() => ({}))) as { error?: string };
      if (!verifyRes.ok) {
        throw new Error(verifyData.error ?? 'Could not verify passkey.');
      }

      localStorage.setItem(LOCAL_KEY, '1');
      setVisible(false);
      router.refresh();
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'Touch ID setup did not complete.';
      setError(msg);
      setBusy(false);
    }
  }

  function handleDismiss() {
    try {
      localStorage.setItem(DISMISSED_KEY, '1');
    } catch {
      // Ignore storage errors
    }
    setVisible(false);
  }

  return (
    <div
      className={`flex items-center justify-between gap-3 rounded-surface border border-hairline-soft bg-surface px-4 py-2.5 ${className}`}
    >
      <div className="flex min-w-0 items-center gap-2.5">
        <span className="size-1.5 shrink-0 rounded-full bg-accent" aria-hidden />
        <p className="truncate text-compact text-text-secondary">
          {error ? <span className="text-warning">{error}</span> : 'Unlock faster on this device.'}
        </p>
      </div>
      <div className="flex shrink-0 items-center gap-2">
        <button
          type="button"
          onClick={handleRegister}
          disabled={busy}
          className="inline-flex min-h-[32px] items-center whitespace-nowrap rounded-button bg-accent px-3 text-secondary font-medium text-on-accent disabled:opacity-60"
        >
          {busy ? 'Adding…' : 'Add Touch ID on this device'}
        </button>
        <button
          type="button"
          onClick={handleDismiss}
          aria-label="Dismiss Touch ID prompt"
          className="inline-flex size-8 items-center justify-center rounded-button text-text-muted hover:text-text"
        >
          <svg
            width="14"
            height="14"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden
          >
            <path d="M18 6L6 18M6 6l12 12" />
          </svg>
        </button>
      </div>
    </div>
  );
}
