'use client';

import { useState } from 'react';

/** Ends this session. The passkey is untouched; signing back in uses it. */
export function SignOutButton() {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  async function signOut() {
    setBusy(true);
    setFailed(false);
    try {
      const response = await fetch('/api/auth/logout', { method: 'POST' });
      if (!response.ok) throw new Error();
      // A full navigation, not a router push, so no screen held in the
      // client router cache outlives the session.
      // eslint-disable-next-line @next/next/no-location-assign-relative-destination
      window.location.assign('/unlock');
    } catch {
      setBusy(false);
      setFailed(true);
    }
  }

  return (
    <button
      type="button"
      onClick={signOut}
      disabled={busy}
      className="flex min-h-14 w-full items-center px-4 text-left text-body text-negative transition-colors active:bg-card-active disabled:opacity-50"
    >
      {busy ? 'Signing out…' : failed ? 'Could not sign out. Try again' : 'Sign out'}
    </button>
  );
}
