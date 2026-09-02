'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { startAuthentication, startRegistration } from '@simplewebauthn/browser';
import { SlopeMark } from './SlopeMark';

/**
 * `adopt` is setup on a deployment that already has an owner and data — the
 * owner arriving from a new domain, where the passkey they have does not work.
 */
type Mode = 'unlock' | 'setup' | 'adopt';

/**
 * The only screen between the icon tap and the dashboard.
 *
 * Registration and authentication share this component because they are the
 * same gesture to the user: present the passkey. The OS surfaces Face ID
 * itself — Slope never draws a fake biometric prompt (spec §18).
 */
export function LockScreen({ mode, subtitle }: { mode: Mode; subtitle: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [handle, setHandle] = useState('');
  const [claimSecret, setClaimSecret] = useState('');
  /** Set after a failed unlock: retry letting the device offer any passkey. */
  const [fallback, setFallback] = useState(false);

  /*
   * Turn a WebAuthn failure into something a person can act on.
   *
   * Keyed on `name`, not the message: the browser's own text for a dismissed
   * prompt is "The operation either timed out or was not allowed. See:
   * https://www.w3.org/TR/webauthn-2/..." — which was being shown verbatim,
   * spec link and all, because a filter looking for "NotAllowed" in the
   * message never matched "not allowed".
   */
  function explain(error: unknown): { message: string | null; offerFallback: boolean } {
    const name = error instanceof Error ? error.name : '';

    switch (name) {
      case 'AbortError':
        return { message: null, offerFallback: false };
      case 'NotAllowedError':
        // Covers both a dismissed sheet and a timeout; the browser does not
        // say which, so neither does Slope.
        return { message: 'Face ID did not complete. Tap to try again.', offerFallback: true };
      case 'InvalidStateError':
        return { message: 'This device already has a passkey for Slope.', offerFallback: false };
      case 'SecurityError':
        return {
          message: 'This page’s address does not match the passkey’s. Open Slope from its own domain.',
          offerFallback: false,
        };
      case 'NotSupportedError':
        return { message: 'This device cannot use passkeys.', offerFallback: false };
      default:
        return {
          message: error instanceof Error && error.message ? error.message : 'Sign-in failed.',
          offerFallback: false,
        };
    }
  }

  async function post(path: string, body?: unknown) {
    const res = await fetch(path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body ?? {}),
    });
    const data = (await res.json().catch(() => ({}))) as { error?: string };
    if (!res.ok) throw new Error(data.error ?? 'Something went wrong.');
    return data as unknown;
  }

  async function run() {
    setBusy(true);
    setError(null);
    try {
      if (mode === 'setup' || mode === 'adopt') {
        let payload: Record<string, string>;
        if (mode === 'adopt') {
          const secret = claimSecret.trim();
          if (!secret) throw new Error('Enter the claim secret first.');
          payload = { claimSecret: secret };
        } else {
          const name = handle.trim();
          if (!name) throw new Error('Choose a name first.');
          payload = { handle: name };
        }
        const options = await post('/api/auth/register/options', payload);
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const attestation = await startRegistration({ optionsJSON: options as any });
        await post('/api/auth/register/verify', { response: attestation });
      } else {
        const options = await post('/api/auth/login/options', { discoverable: fallback });
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const assertion = await startAuthentication({ optionsJSON: options as any });
        await post('/api/auth/login/verify', { response: assertion });
      }
      router.replace('/');
      router.refresh();
    } catch (e) {
      const { message, offerFallback } = explain(e);
      setError(message);
      /*
       * Slope names the credential it knows about so iOS can skip its account
       * picker. If that named credential is not the one this device holds,
       * the next attempt asks for anything the authenticator has — an
       * optimisation must never be the reason someone cannot get in.
       */
      if (offerFallback) setFallback(true);
      setBusy(false);
    }
  }

  return (
    <main className="flex min-h-dvh flex-col items-center justify-center gutter">
      <div className="w-full max-w-xs text-center">
        <SlopeMark className="mx-auto h-14 w-14" />
        <h1 className="mt-6 text-metric font-semibold tracking-tight">Slope</h1>
        <p className="mt-2 text-body leading-relaxed text-text-secondary">{subtitle}</p>

        {mode === 'setup' && (
          <input
            value={handle}
            onChange={(e) => setHandle(e.target.value)}
            placeholder="Your name"
            autoComplete="name"
            maxLength={64}
            disabled={busy}
            className="mt-6 w-full rounded-lg border border-border bg-card px-4 py-3 text-body text-text outline-none placeholder:text-text-muted focus:border-brand disabled:opacity-50"
          />
        )}

        {mode === 'adopt' && (
          <input
            value={claimSecret}
            onChange={(e) => setClaimSecret(e.target.value)}
            placeholder="Claim secret"
            type="password"
            autoComplete="off"
            spellCheck={false}
            disabled={busy}
            className="mt-6 w-full rounded-lg border border-border bg-card px-4 py-3 text-body text-text outline-none placeholder:text-text-muted focus:border-brand disabled:opacity-50"
          />
        )}

        <button
          type="button"
          onClick={run}
          disabled={busy}
          className="mt-4 w-full rounded-lg bg-brand px-4 py-3 text-body font-medium text-on-brand transition-opacity active:opacity-80 disabled:opacity-50"
        >
          {busy ? 'Waiting…' : mode === 'unlock' ? 'Unlock' : 'Create passkey'}
        </button>

        {error && (
          <p role="alert" className="mt-4 text-body text-negative">
            {error}
          </p>
        )}
      </div>
    </main>
  );
}
