import { afterEach, describe, expect, it, vi } from 'vitest';
import { rateLimit, resetRateLimits, trackedWindowCount } from '../rate-limit';

afterEach(() => {
  resetRateLimits();
  vi.useRealTimers();
});

describe('rate limiting', () => {
  it('allows up to the limit and then refuses', () => {
    for (let i = 0; i < 3; i++) expect(rateLimit('bucket', 3, 60_000).ok).toBe(true);
    const over = rateLimit('bucket', 3, 60_000);
    expect(over.ok).toBe(false);
    expect(over.retryAfterSeconds).toBeGreaterThan(0);
  });

  it('starts a fresh window once the old one passes', () => {
    vi.useFakeTimers();
    rateLimit('bucket', 1, 1_000);
    expect(rateLimit('bucket', 1, 1_000).ok).toBe(false);
    vi.advanceTimersByTime(1_500);
    expect(rateLimit('bucket', 1, 1_000).ok).toBe(true);
  });

  it('does not accumulate windows forever', () => {
    // The map used to keep every key for the life of the process.
    vi.useFakeTimers();
    for (let i = 0; i < 500; i++) rateLimit(`key:${i}`, 5, 1_000);
    expect(trackedWindowCount()).toBe(500);

    vi.advanceTimersByTime(2_000);
    rateLimit('anything', 5, 1_000);
    expect(trackedWindowCount()).toBe(1);
  });
});
