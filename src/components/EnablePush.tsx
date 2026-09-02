'use client';

import { useEffect, useState } from 'react';

/**
 * Ask for notification permission and register this device.
 *
 * Shown only when push is actually configured and possible. On iOS the
 * Notification API exists only once the PWA has been added to the home screen,
 * so the button explains that rather than failing silently when tapped in
 * Safari.
 */
export function EnablePush({ publicKey }: { publicKey: string | null }) {
  const [state, setState] = useState<'idle' | 'busy' | 'on' | 'unsupported' | 'denied'>('idle');
  const [message, setMessage] = useState<string | null>(null);

  /*
   * One asynchronous pass that reads the browser's actual state and settles on
   * a single answer. Capability, permission and an existing subscription are
   * three separate questions, and checking them in sequence avoids a render
   * that shows "enable" to someone who already has it on.
   */
  useEffect(() => {
    if (!publicKey) return;
    let cancelled = false;

    void (async () => {
      if (typeof Notification === 'undefined' || !('serviceWorker' in navigator)) {
        if (!cancelled) setState('unsupported');
        return;
      }
      if (Notification.permission === 'denied') {
        if (!cancelled) setState('denied');
        return;
      }
      try {
        const registration = await navigator.serviceWorker.ready;
        const existing = await registration.pushManager.getSubscription();
        if (!cancelled && existing) setState('on');
      } catch {
        // No registration yet; the button will create one.
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [publicKey]);

  if (!publicKey) {
    return (
      <p className="text-label leading-relaxed text-text-muted">
        Push is not configured on this deployment. Run <code>pnpm push:keys</code> and add the
        pair to <code>.env.local</code>.
      </p>
    );
  }

  async function enable() {
    setState('busy');
    setMessage(null);
    try {
      const permission = await Notification.requestPermission();
      if (permission !== 'granted') {
        setState('denied');
        return;
      }

      const registration = await navigator.serviceWorker.ready;
      const subscription = await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(publicKey as string),
      });

      const response = await fetch('/api/push/subscribe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(subscription.toJSON()),
      });
      if (!response.ok) throw new Error('Slope could not store this device.');

      setState('on');
    } catch (error) {
      setState('idle');
      setMessage(error instanceof Error ? error.message : 'Could not enable notifications.');
    }
  }

  if (state === 'unsupported') {
    return (
      <p className="text-label leading-relaxed text-text-muted">
        This browser cannot receive push notifications. On iPhone, add Slope to your home screen
        first — Safari only offers them to an installed app.
      </p>
    );
  }

  if (state === 'on') {
    return <p className="text-label text-positive">This device will receive notifications.</p>;
  }

  return (
    <div>
      <button
        type="button"
        onClick={enable}
        disabled={state === 'busy'}
        className="rounded-lg bg-brand px-4 py-2.5 text-body font-medium text-on-brand active:opacity-80 disabled:opacity-50"
      >
        {state === 'busy' ? 'Enabling…' : 'Enable on this device'}
      </button>
      {state === 'denied' && (
        <p className="mt-2 text-label leading-relaxed text-text-muted">
          Notifications are blocked for this site. Allow them in your browser settings, then try
          again.
        </p>
      )}
      {message && <p className="mt-2 text-label text-negative">{message}</p>}
    </div>
  );
}

/**
 * The subscribe call wants raw bytes, not the base64url the server holds.
 *
 * Built on an explicit ArrayBuffer because `applicationServerKey` requires
 * one — a Uint8Array whose buffer might be shared is not accepted.
 */
function urlBase64ToUint8Array(base64: string): Uint8Array<ArrayBuffer> {
  const padded = (base64 + '='.repeat((4 - (base64.length % 4)) % 4))
    .replace(/-/g, '+')
    .replace(/_/g, '/');
  const raw = atob(padded);
  const bytes = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
  return bytes;
}
