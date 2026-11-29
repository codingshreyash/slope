'use client';

import { useEffect } from 'react';

/**
 * Registers the app-shell service worker.
 *
 * Production only. In development the worker's cache-first strategy pins
 * `/_next/static` chunks that Turbopack rewrites on every edit, so an already
 * registered worker is actively unregistered here — otherwise a stale
 * stylesheet survives a hard reload and the app appears not to respond to code
 * changes at all.
 */
export function ServiceWorker() {
  useEffect(() => {
    if (!('serviceWorker' in navigator)) return;

    if (process.env.NODE_ENV !== 'production') {
      void navigator.serviceWorker.getRegistrations().then(async (registrations) => {
        for (const registration of registrations) await registration.unregister();
        const names = await caches.keys();
        await Promise.all(names.filter((n) => n.startsWith('slope-')).map((n) => caches.delete(n)));
      });
      return;
    }

    const register = () => {
      navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => {
        // Non-fatal: the app works without it.
      });
    };

    if (document.readyState === 'complete') register();
    else window.addEventListener('load', register, { once: true });
  }, []);

  return null;
}
