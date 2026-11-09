import { afterEach, describe, expect, it, vi } from 'vitest';
import { prefersReducedMotion } from '../motion';

afterEach(() => vi.unstubAllGlobals());

describe('reduced motion', () => {
  it('is false where the preference cannot be asked for', () => {
    // Server render, and any environment without matchMedia.
    expect(prefersReducedMotion()).toBe(false);
  });

  it('follows the media query when one is available', () => {
    vi.stubGlobal('window', { matchMedia: () => ({ matches: true }) });
    expect(prefersReducedMotion()).toBe(true);
    vi.stubGlobal('window', { matchMedia: () => ({ matches: false }) });
    expect(prefersReducedMotion()).toBe(false);
  });
});
