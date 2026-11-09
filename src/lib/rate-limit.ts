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

/**
 * Drop windows that have expired.
 *
 * The map never shed entries: a key stayed for the life of the process whether
 * or not it was ever used again. The key space is a small fixed set of bucket
 * names today, so this was bounded in practice — it becomes a leak the moment
 * a key carries anything per-request, which is a change nobody would think to
 * audit for memory.
 *
 * Swept on write rather than on a timer: there is no work to do when nothing
 * is being rate limited, and a timer would keep a serverless instance alive.
 */
function evictExpired(now: number): void {
  for (const [key, window] of windows) {
    if (window.resetAt <= now) windows.delete(key);
  }
}

export interface RateLimitResult {
  readonly ok: boolean;
  readonly remaining: number;
  readonly retryAfterSeconds: number;
}

export function rateLimit(key: string, limit: number, windowMs: number): RateLimitResult {
  const now = Date.now();
  evictExpired(now);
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

/** Test hook: how many windows are being tracked. */
export function trackedWindowCount(): number {
  return windows.size;
}
