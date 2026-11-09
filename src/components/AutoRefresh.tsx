'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';

/**
 * Bring the figures up to date on open, without being asked.
 *
 * Home already says how old the data is. What it could not do was anything
 * about it: the only way to turn a month-old figure into a current one was to
 * find Sync, so Sync got pressed on every visit. That is a tell that the app
 * was leaving its own housekeeping to the reader.
 *
 * Cached institution balances, not live ones — they land in seconds rather
 * than the better part of a minute, and nobody is waiting on this. Tapping
 * Sync still fetches live, because then somebody is waiting for exactly that.
 *
 * Renders nothing in the steady state. The age of the data is Home's line to
 * say, and saying it twice on one screen would be worse than not saying it.
 *
 * Checked on load and again whenever the page becomes visible. iOS commonly
 * restores a backgrounded PWA rather than reloading it, so coming back after
 * hours would otherwise show whatever was there, with the "Updated 4h ago"
 * line as the only hint — which is the situation this exists to remove.
 */

/*
 * One refresh per page load, shared by whoever is mounted to see it.
 *
 * Two attempts at this were wrong. A useRef guard reset on remount — and the
 * refresh ends in router.refresh(), which remounts this — so it looped
 * against the institutions. Moving the guard to module scope stopped the
 * loop but left the spinner up forever: React re-invokes an effect in
 * development, the first instance's cleanup marked the result unwanted, and
 * the second instance had nothing left to wait on.
 *
 * Holding the promise itself fixes both. The request is made at most once,
 * and every instance that mounts afterwards awaits the same one, so whoever
 * is on screen when it lands is the one that clears the spinner.
 */
let inFlight: Promise<boolean> | null = null;

function refreshOnce(): Promise<boolean> {
  /*
   * Cleared when it settles, so a later visibility change can start a new one.
   * Held while in flight, so two triggers cannot both fire a sync — which is
   * the loop this guard was introduced to stop.
   */
  inFlight ??= fetch('/api/plaid/sync', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    // Cached balances: seconds, not the better part of a minute.
    body: JSON.stringify({ live: false }),
  })
    .then((response) => response.ok)
    .catch(() => false)
    .finally(() => {
      inFlight = null;
    });
  return inFlight;
}

export function AutoRefresh({
  lastSyncedAt,
  staleAfterMinutes = 30,
}: {
  /** ISO timestamp of the newest successful sync, or null if never. */
  lastSyncedAt: string | null;
  staleAfterMinutes?: number;
}) {
  const router = useRouter();
  const [state, setState] = useState<'idle' | 'syncing' | 'failed'>('idle');

  useEffect(() => {
    let cancelled = false;

    const refreshIfStale = async () => {
      const syncedMs = lastSyncedAt ? Date.parse(lastSyncedAt) : null;
      const stale = syncedMs === null || Date.now() - syncedMs > staleAfterMinutes * 60_000;
      if (!stale) return;

      setState('syncing');
      const ok = await refreshOnce();
      if (cancelled) return;
      setState(ok ? 'idle' : 'failed');
      if (ok) router.refresh();
    };

    void refreshIfStale();

    const onVisible = () => {
      if (document.visibilityState === 'visible') void refreshIfStale();
    };
    document.addEventListener('visibilitychange', onVisible);

    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [lastSyncedAt, staleAfterMinutes, router]);

  if (state === 'idle') return null;

  /*
   * A refresh that fails silently is indistinguishable from one that never
   * ran, and the reader would go on trusting a stale figure. Home's "Updated
   * …" line still shows the real age underneath this.
   */
  return (
    <p
      aria-live="polite"
      className={`mb-3 px-1 text-label ${state === 'failed' ? 'text-negative' : 'text-text-muted'}`}
    >
      {state === 'syncing' ? 'Updating…' : 'Could not refresh. These figures are older.'}
    </p>
  );
}
