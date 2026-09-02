import { NextResponse, type NextRequest } from 'next/server';

/**
 * Security headers, including a nonce-based Content Security Policy.
 *
 * A nonce rather than `'unsafe-inline'`: Next emits inline bootstrap scripts,
 * and allowing inline script wholesale would make the policy decorative — the
 * thing CSP exists to stop is exactly an injected inline script.
 *
 * Plaid Link is the one third party. It loads its script from cdn.plaid.com
 * and runs the institution flow inside an iframe on plaid.com, so both are
 * named explicitly rather than the policy being loosened globally.
 */
export function middleware(request: NextRequest) {
  /*
   * Web Crypto and btoa rather than Buffer: middleware runs on the Edge
   * runtime, where Node globals are polyfilled at best. Sticking to platform
   * APIs means this cannot fail only in production.
   */
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  const nonce = btoa(String.fromCharCode(...bytes));
  const isDev = process.env.NODE_ENV !== 'production';

  const csp = [
    "default-src 'self'",
    /*
     * `strict-dynamic` lets the nonced bootstrap load Next's own chunks
     * without naming each one. Development additionally needs `unsafe-eval`
     * for the HMR runtime; production does not, and does not get it.
     */
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic' https://cdn.plaid.com${
      isDev ? " 'unsafe-eval'" : ''
    }`,
    // Next injects inline <style> for critical CSS; there is no nonce hook for
    // it, and an injected stylesheet is a far smaller prize than script.
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: https://cdn.plaid.com",
    "font-src 'self' data:",
    // Plaid Link calls its own API from the page; nothing else is permitted.
    `connect-src 'self' https://*.plaid.com${isDev ? ' ws: wss:' : ''}`,
    "frame-src https://*.plaid.com",
    "worker-src 'self'",
    "manifest-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    // Slope shows account balances; it must never be embedded by anyone.
    "frame-ancestors 'none'",
    'upgrade-insecure-requests',
  ].join('; ');

  const headers = new Headers(request.headers);
  headers.set('x-nonce', nonce);

  const response = NextResponse.next({ request: { headers } });

  response.headers.set('Content-Security-Policy', csp);
  response.headers.set('X-Content-Type-Options', 'nosniff');
  response.headers.set('X-Frame-Options', 'DENY');
  // Never leak which Slope screen someone came from to a third party.
  response.headers.set('Referrer-Policy', 'no-referrer');
  response.headers.set(
    'Permissions-Policy',
    'camera=(), microphone=(), geolocation=(), interest-cohort=(), payment=()',
  );
  // Financial pages must not sit in a shared cache.
  response.headers.set('Cache-Control', 'no-store, must-revalidate');

  if (!isDev) {
    response.headers.set(
      'Strict-Transport-Security',
      'max-age=63072000; includeSubDomains; preload',
    );
  }

  return response;
}

export const config = {
  /*
   * Everything except immutable build assets and the icons, which carry no
   * data and are served from the same origin under the same policy anyway.
   */
  matcher: ['/((?!_next/static|_next/image|icons/|favicon.ico).*)'],
};
