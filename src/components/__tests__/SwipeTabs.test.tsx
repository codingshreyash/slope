// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import { routerMock } from '../../../tests/stubs/next-navigation';

let pathname = '/';
vi.mock('next/navigation', () => ({
  useRouter: () => routerMock,
  usePathname: () => pathname,
  useSearchParams: () => new URLSearchParams(),
}));

const { SwipeTabs } = await import('../SwipeTabs');

beforeEach(() => {
  pathname = '/';
  routerMock.push.mockReset();
  routerMock.prefetch.mockReset();
});
afterEach(cleanup);

function surfaceOf(container: HTMLElement): HTMLElement {
  return container.firstElementChild as HTMLElement;
}

/** jsdom has no Touch constructor; these are the fields the code reads. */
function touchEvent(type: string, x: number, y: number, target: EventTarget) {
  const touch = { clientX: x, clientY: y, identifier: 1, target } as unknown as Touch;
  const event = new Event(type, { bubbles: true, cancelable: true }) as TouchEvent & {
    touches: Touch[];
    changedTouches: Touch[];
  };
  Object.defineProperty(event, 'touches', {
    value: type === 'touchend' ? [] : [touch],
  });
  Object.defineProperty(event, 'changedTouches', { value: [touch] });
  return event;
}

function drag(el: HTMLElement, dx: number, { startX = 200, startY = 300, steps = 6 } = {}) {
  el.dispatchEvent(touchEvent('touchstart', startX, startY, el));
  for (let i = 1; i <= steps; i++) {
    el.dispatchEvent(touchEvent('touchmove', startX + (dx * i) / steps, startY, el));
  }
  el.dispatchEvent(touchEvent('touchend', startX + dx, startY, el));
}

const offsetOf = (el: HTMLElement) => {
  const match = /translate3d\((-?[\d.]+)px/.exec(el.style.transform);
  return match ? Math.round(Number(match[1])) : 0;
};

/**
 * The gesture used to read as three separate motions for one intent: the
 * finger pulled the page, the page sprang back to centre, and some
 * milliseconds later the content changed. These cover the two things that
 * made it feel that way.
 */
describe('SwipeTabs', () => {
  it('prefetches the neighbouring tabs so a commit is not followed by a wait', () => {
    render(<SwipeTabs>content</SwipeTabs>);
    expect(routerMock.prefetch).toHaveBeenCalledWith('/cash-flow');
  });

  it('does not jump by the distance spent deciding it was a swipe', () => {
    // Claimed at 12px; the page must start following from zero, not leap.
    const { container } = render(<SwipeTabs>content</SwipeTabs>);
    const surface = surfaceOf(container);

    surface.dispatchEvent(touchEvent('touchstart', 200, 300, surface));
    surface.dispatchEvent(touchEvent('touchmove', 185, 300, surface)); // −15: claims
    const afterClaim = offsetOf(surface);

    expect(Math.abs(afterClaim)).toBeLessThanOrEqual(3);
  });

  it('follows the finger once claimed', () => {
    const { container } = render(<SwipeTabs>content</SwipeTabs>);
    const surface = surfaceOf(container);

    surface.dispatchEvent(touchEvent('touchstart', 200, 300, surface));
    surface.dispatchEvent(touchEvent('touchmove', 185, 300, surface));
    surface.dispatchEvent(touchEvent('touchmove', 100, 300, surface));

    // −100 travelled, less the 15 spent claiming.
    expect(offsetOf(surface)).toBe(-85);
  });

  it('moves to the next tab on a committed swipe', () => {
    const { container } = render(<SwipeTabs>content</SwipeTabs>);
    drag(surfaceOf(container), -180);
    expect(routerMock.push).toHaveBeenCalledWith('/cash-flow');
  });

  it('moves to the previous tab the other way', () => {
    pathname = '/portfolio';
    const { container } = render(<SwipeTabs>content</SwipeTabs>);
    drag(surfaceOf(container), 180);
    expect(routerMock.push).toHaveBeenCalledWith('/cash-flow');
  });

  it('leaves the page where it belongs when a drag is abandoned', () => {
    const { container } = render(<SwipeTabs>content</SwipeTabs>);
    const surface = surfaceOf(container);
    drag(surface, -20); // under the commit distance
    expect(routerMock.push).not.toHaveBeenCalled();
    expect(offsetOf(surface)).toBe(0);
  });

  it('ignores a drag that starts in the iOS back-gesture zone', () => {
    const { container } = render(<SwipeTabs>content</SwipeTabs>);
    drag(surfaceOf(container), -180, { startX: 10 });
    expect(routerMock.push).not.toHaveBeenCalled();
  });

  it('ignores a mostly vertical drag', () => {
    const { container } = render(<SwipeTabs>content</SwipeTabs>);
    const surface = surfaceOf(container);
    surface.dispatchEvent(touchEvent('touchstart', 200, 300, surface));
    surface.dispatchEvent(touchEvent('touchmove', 190, 400, surface));
    surface.dispatchEvent(touchEvent('touchmove', 180, 500, surface));
    surface.dispatchEvent(touchEvent('touchend', 180, 500, surface));
    expect(routerMock.push).not.toHaveBeenCalled();
  });

  it('does nothing on a route that is not a tab', () => {
    pathname = '/transactions/abc';
    const { container } = render(<SwipeTabs>content</SwipeTabs>);
    drag(surfaceOf(container), -180);
    expect(routerMock.push).not.toHaveBeenCalled();
  });

  it('does not run off the ends', () => {
    pathname = '/more';
    const { container } = render(<SwipeTabs>content</SwipeTabs>);
    drag(surfaceOf(container), -180); // further right than the last tab
    expect(routerMock.push).not.toHaveBeenCalled();
  });
});
