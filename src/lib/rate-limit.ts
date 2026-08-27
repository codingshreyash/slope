/**
 * Minimal fixed-window rate limiter.
 *
 * In-process, so it bounds abuse against a single instance only. That is the
 * right size for a single-user deployment and it costs no dependency and no
 * database round trip. Phase 9 revisits this if Slope ever runs more than one
 * instance, where a shared store would be required to be meaningful.
 */

type Window = { count: number; resetAt: number };

const windows = new Map<string, Window>();

export interface RateLimitResult {
  readonly ok: boolean;
  readonly remaining: number;
  readonly retryAfterSeconds: number;
}

export function rateLimit(key: string, limit: number, windowMs: number): RateLimitResult {
  const now = Date.now();
  const existing = windows.get(key);

  if (!existing || existing.resetAt <= now) {
    windows.set(key, { count: 1, resetAt: now + windowMs });
    return { ok: true, remaining: limit - 1, retryAfterSeconds: 0 };
  }

  existing.count += 1;
  const ok = existing.count <= limit;
  return {
    ok,
    remaining: Math.max(0, limit - existing.count),
    retryAfterSeconds: ok ? 0 : Math.ceil((existing.resetAt - now) / 1000),
  };
}

/** Test hook. Not used at runtime. */
export function resetRateLimits(): void {
  windows.clear();
}
