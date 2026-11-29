import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const css = readFileSync('src/app/globals.css', 'utf8');

/**
 * Structural, in the manner of tests/security.test.ts: a stylesheet cannot be
 * asserted from jsdom, and these are properties the app must not quietly lose.
 */
describe('keyboard focus stays visible', () => {
  it('defines a focus-visible ring', () => {
    expect(css).toMatch(/:focus-visible\s*\{[^}]*outline:/);
  });

  it('uses focus-visible rather than focus, so a mouse press leaves no ring', () => {
    const plainFocus = css.match(/(?<!-)\bbutton:focus\s*\{|(?<!-)\ba:focus\s*\{/g);
    expect(plainFocus).toBeNull();
  });

  it('pairs suppressing the tap highlight with a focus ring', () => {
    // Removing the browser's own affordance is only acceptable alongside a
    // replacement; for a while it was not.
    if (css.includes('-webkit-tap-highlight-color: transparent')) {
      expect(css).toContain(':focus-visible');
    }
  });

  it('draws the ring in a token, never a raw hex', () => {
    const ring = /:focus-visible\s*\{[^}]*\}/.exec(css)?.[0] ?? '';
    expect(ring).toContain('var(--color-');
    expect(ring).not.toMatch(/#[0-9a-f]{3,8}/i);
  });
});
