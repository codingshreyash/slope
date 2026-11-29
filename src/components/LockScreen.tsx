'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { startAuthentication, startRegistration } from '@simplewebauthn/browser';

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
export function LockScreen({
  mode,
  title,
  subtitle,
  origin,
}: {
  mode: Mode;
  /** Two short lines; the hand-off breaks them deliberately. */
  title: React.ReactNode;
  subtitle: string;
  /** "localhost:3000 · http" — said plainly, because it decides what works. */
  origin: { host: string; protocol: string } | null;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [handle, setHandle] = useState('');
  const [claimSecret, setClaimSecret] = useState('');
  /** Set after a failed unlock: retry letting the device offer any passkey. */
  const [fallback, setFallback] = useState(false);
  const [reveal, setReveal] = useState(false);
  const autoTried = useRef(false);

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

  /*
   * `auto` marks the attempt Slope made on its own, before being asked.
   *
   * Safari will not raise a passkey prompt without a user gesture, and
   * launching from the home screen is not one — so this attempt is expected
   * to fail there, and must fail silently. Telling someone "Face ID did not
   * complete" about a prompt they never saw would be worse than the extra
   * tap it is trying to save.
   */
  async function run({ auto = false }: { auto?: boolean } = {}) {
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
      if (auto) {
        // The platform wants a gesture. Show the button and say nothing.
        setBusy(false);
        return;
      }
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

  /*
   * Try the biometric before being asked.
   *
   * Where the platform allows a prompt without a gesture this removes the
   * Unlock tap entirely; where it does not — Safari, and so the iPhone — the
   * attempt is refused instantly and the button appears as before, with no
   * error shown for a prompt nobody saw. Costs one rejected call and saves a
   * tap wherever it is permitted.
   */
  useEffect(() => {
    if (mode !== 'unlock' || autoTried.current) return;
    autoTried.current = true;
    void run({ auto: true });
    // run closes over state that does not change before this fires once.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode]);

  /*
   * Amber on anything that is not https, localhost included. A browser does
   * treat http://localhost as a secure context, so this is stricter than it
   * strictly needs to be — but Settings already tells this deployment that
   * push is unavailable over http, and two screens disagreeing about the
   * same address is worse than one of them being cautious.
   */
  const insecure = origin !== null && origin.protocol !== 'https:';

  return (
    <main className="gutter flex min-h-dvh flex-col justify-between pb-12 pt-16">
      <div className="pt-20">
        <svg width="40" height="40" viewBox="0 0 24 24" fill="none" aria-hidden>
          <path
            d="M4 18c5 0 9-3 16-12"
            stroke="var(--color-accent)"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
        <h1 className="mt-5 text-large font-semibold leading-tight tracking-[-0.02em]">{title}</h1>
        <p className="mt-3 max-w-sm text-body leading-normal text-text-secondary">{subtitle}</p>
      </div>

      <form
        className="flex flex-col gap-3.5"
        onSubmit={(e) => {
          e.preventDefault();
          void run();
        }}
      >
        {mode === 'setup' && (
          <div className="flex flex-col gap-1.5">
            <label htmlFor="handle" className="text-secondary text-text-secondary">
              Your name
            </label>
            <input
              id="handle"
              value={handle}
              onChange={(e) => setHandle(e.target.value)}
              autoComplete="name"
              maxLength={64}
              disabled={busy}
              className="h-12 rounded-field border border-outline bg-transparent px-3.5 text-body text-text outline-none focus:border-accent disabled:opacity-50"
            />
          </div>
        )}

        {mode === 'adopt' && (
          <div className="flex flex-col gap-1.5">
            <label htmlFor="secret" className="text-secondary text-text-secondary">
              Claim secret
            </label>
            <div className="flex h-12 items-center gap-2 rounded-field border border-outline pl-3.5 pr-1.5">
              <input
                id="secret"
                value={claimSecret}
                onChange={(e) => setClaimSecret(e.target.value)}
                placeholder="From the server's setup output"
                type={reveal ? 'text' : 'password'}
                autoComplete="one-time-code"
                spellCheck={false}
                disabled={busy}
                className="min-w-0 flex-1 bg-transparent text-body tracking-[0.06em] text-text outline-none placeholder:tracking-normal placeholder:text-text-muted disabled:opacity-50"
              />
              <button
                type="button"
                onClick={() => setReveal((r) => !r)}
                aria-label={reveal ? 'Hide secret' : 'Show secret'}
                className="grid size-9 place-items-center rounded-button text-text-secondary"
              >
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                  <path d="M1 12s4-7 11-7 11 7 11 7-4 7-11 7S1 12 1 12z" />
                  <circle cx="12" cy="12" r="3" />
                  {reveal && <path d="M3 3l18 18" />}
                </svg>
              </button>
            </div>
            <span className="text-small text-text-muted">
              Printed where Slope is running, and in <span className="font-mono">.env.local</span> or your server environment variables.
            </span>
          </div>
        )}

        <button
          type="submit"
          disabled={busy}
          className="h-12 rounded-field bg-accent text-body font-medium text-on-accent transition-opacity active:opacity-80 disabled:opacity-50"
        >
          {busy ? 'Waiting…' : mode === 'unlock' ? 'Unlock' : 'Create passkey on this device'}
        </button>

        {error && (
          <p role="alert" className="text-body text-negative">
            {error}
          </p>
        )}

        {origin && (
          <div className="flex items-baseline justify-between gap-3">
            <span className="text-secondary text-text-muted">
              {fallback ? 'Pick a passkey when the sheet opens.' : ''}
            </span>
            <span className={`text-small ${insecure ? 'text-warning' : 'text-text-muted'}`}>
              {origin.host} · {origin.protocol.replace(':', '')}
            </span>
          </div>
        )}
      </form>
    </main>
  );
}
