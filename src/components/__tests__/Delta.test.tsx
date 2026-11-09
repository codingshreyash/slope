// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import { Delta } from '../Delta';

afterEach(cleanup);

/**
 * The first component test, and the proof that `.tsx` files are collected at
 * all — the include pattern was `.ts` only, so a test like this could be
 * written, committed, and silently never run.
 */
describe('Delta', () => {
  it('signs a rise with a plus', () => {
    const { container } = render(<Delta minor="9147" currency="USD" />);
    expect(container.textContent).toContain('+');
  });

  it('signs a fall with a real minus, not a hyphen', () => {
    // money.ts uses U+2212 so a column of signed figures stays aligned.
    const { container } = render(<Delta minor="-9147" currency="USD" />);
    expect(container.textContent).toContain('−');
    expect(container.textContent).not.toContain('-');
  });

  it('shows a percentage only when one is given', () => {
    const without = render(<Delta minor="9147" currency="USD" />);
    expect(without.container.textContent).not.toContain('%');
    cleanup();
    const withFraction = render(<Delta minor="9147" currency="USD" fraction={0.055} />);
    expect(withFraction.container.textContent).toContain('5.5%');
  });

  it('carries direction in colour as well as sign', () => {
    const up = render(<Delta minor="100" currency="USD" />);
    expect(up.container.querySelector('.text-positive')).not.toBeNull();
    cleanup();
    const down = render(<Delta minor="-100" currency="USD" />);
    expect(down.container.querySelector('.text-negative')).not.toBeNull();
  });

  it('treats no change as neither good nor bad', () => {
    const { container } = render(<Delta minor="0" currency="USD" />);
    expect(container.querySelector('.text-text-secondary')).not.toBeNull();
  });
});
