/*
 * Slope service worker.
 *
 * Deliberately small. Its only job is to make the app shell load instantly on
 * a cold tap of the home-screen icon.
 *
 * What is cached: immutable build assets under /_next/static and the icons.
 * Nothing else. Not HTML, not RSC payloads, not /api — those carry balances,
 * transactions and account names, and a cache is a copy of them sitting on
 * disk outside the authentication check (spec §19).
 *
 * There is no offline page. Slope with stale financial data would be worse
 * than Slope that plainly cannot reach the server.
 */

const CACHE = 'slope-shell-v1';

const CACHEABLE = [/^\/_next\/static\//, /^\/icons\//, /^\/manifest\.webmanifest$/];

self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const names = await caches.keys();
      await Promise.all(names.filter((n) => n !== CACHE).map((n) => caches.delete(n)));
      await self.clients.claim();
    })(),
  );
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // Anything that could carry financial data goes straight to the network and
  // is never written to the cache.
  if (!CACHEABLE.some((pattern) => pattern.test(url.pathname))) return;

  event.respondWith(
    (async () => {
      const cache = await caches.open(CACHE);
      const hit = await cache.match(request);
      if (hit) return hit;

      const response = await fetch(request);
      if (response.ok && response.type === 'basic') {
        cache.put(request, response.clone());
      }
      return response;
    })(),
  );
});
