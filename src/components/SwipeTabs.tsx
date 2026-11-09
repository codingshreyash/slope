'use client';

import { useEffect, useRef } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { TAB_HREFS } from './BottomNav';
import { prefersReducedMotion } from '@/lib/motion';

/**
 * Swipe left and right between the four primary tabs.
 *
 * Only the tabs themselves. A drill-down like a category or a transaction is
 * reached from one of them and left by going back, so a sideways flick there
 * would throw away the reader's place rather than move them along a row.
 *
 * Three things have a prior claim on a horizontal drag and must win it:
 *
 *   - Vertical scrolling. The gesture is not claimed until it is clearly
 *     sideways, and once the finger has committed to scrolling it is never
 *     reclaimed.
 *   - The iOS back gesture, which starts at the left edge. Anything beginning
 *     there is left alone.
 *   - A horizontally scrollable element. The design brief puts wide tables and
 *     charts in their own scrolling containers, and stealing a drag that began
 *     inside one would make them unusable.
 *   - Anything marked `data-owns-horizontal-drag`: a chart scrubbed with a
 *     sideways drag does not scroll, so it has to say so. Without the mark,
 *     reading a value off the Home chart switched to the Cash Flow tab.
 *
 * Because the next tab is a separate server-rendered route, it cannot be held
 * ready off-screen the way a carousel would. The page follows the finger and
 * the navigation happens on release, which reads as direct without pretending
 * to a fidelity that is not there.
 */

const EDGE_GUARD_PX = 28;
const CLAIM_PX = 12;
const COMMIT_PX = 64;
const COMMIT_VELOCITY = 0.45; // px per ms

export function SwipeTabs({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const surface = useRef<HTMLDivElement>(null);

  const index = TAB_HREFS.indexOf(pathname);
  const isTab = index !== -1;

  // Adjacent tabs are fetched up front so a committed swipe is not followed by
  // a wait; the gesture promises immediacy the network otherwise breaks.
  useEffect(() => {
    if (!isTab) return;
    for (const offset of [-1, 1]) {
      const href = TAB_HREFS[index + offset];
      if (href) router.prefetch(href);
    }
  }, [router, index, isTab]);

  useEffect(() => {
    const node = surface.current;
    if (!node || !isTab) return;

    const reduceMotion = prefersReducedMotion();

    let startX = 0;
    let startY = 0;
    let startAt = 0;
    let claimed = false;
    let abandoned = false;

    const setOffset = (dx: number) => {
      node.style.transform = dx === 0 ? '' : `translate3d(${dx}px,0,0)`;
    };

    const release = (animate: boolean) => {
      node.style.transition = animate ? 'transform 180ms cubic-bezier(0.22,0.61,0.36,1)' : '';
      setOffset(0);
      if (animate) {
        window.setTimeout(() => {
          if (surface.current) surface.current.style.transition = '';
        }, 200);
      }
    };

    /** True when the drag began inside something that scrolls sideways itself. */
    const insideHorizontalScroller = (target: EventTarget | null): boolean => {
      let el = target instanceof Element ? target : null;
      while (el && el !== node) {
        if (el instanceof HTMLElement && el.dataset.ownsHorizontalDrag !== undefined) return true;
        if (el.scrollWidth > el.clientWidth + 1) {
          const overflow = getComputedStyle(el).overflowX;
          if (overflow === 'auto' || overflow === 'scroll') return true;
        }
        el = el.parentElement;
      }
      return false;
    };

    const onStart = (event: TouchEvent) => {
      claimed = false;
      abandoned = false;
      if (event.touches.length !== 1) {
        abandoned = true;
        return;
      }
      const touch = event.touches[0];
      if (touch.clientX <= EDGE_GUARD_PX) {
        abandoned = true; // Leave the system back gesture alone.
        return;
      }
      if (insideHorizontalScroller(event.target)) {
        abandoned = true;
        return;
      }
      startX = touch.clientX;
      startY = touch.clientY;
      startAt = event.timeStamp;
      node.style.transition = '';
    };

    const onMove = (event: TouchEvent) => {
      if (abandoned || event.touches.length !== 1) return;
      const touch = event.touches[0];
      const dx = touch.clientX - startX;
      const dy = touch.clientY - startY;

      if (!claimed) {
        if (Math.abs(dy) > Math.abs(dx)) {
          abandoned = true; // Committed to scrolling; never taken back.
          return;
        }
        if (Math.abs(dx) < CLAIM_PX || Math.abs(dx) < Math.abs(dy) * 1.2) return;
        claimed = true;
      }

      // Once claimed, the browser must not also scroll.
      if (event.cancelable) event.preventDefault();
      if (reduceMotion) return;

      // Resist at the ends: there is nothing there to move to.
      const atEnd = (dx > 0 && index === 0) || (dx < 0 && index === TAB_HREFS.length - 1);
      setOffset(atEnd ? dx * 0.18 : dx);
    };

    const onEnd = (event: TouchEvent) => {
      if (!claimed || abandoned) {
        release(false);
        return;
      }
      const touch = event.changedTouches[0];
      const dx = touch.clientX - startX;
      const elapsed = Math.max(event.timeStamp - startAt, 1);
      const velocity = Math.abs(dx) / elapsed;

      const far = Math.abs(dx) > COMMIT_PX || velocity > COMMIT_VELOCITY;
      const target = TAB_HREFS[index + (dx < 0 ? 1 : -1)];

      if (far && target) {
        release(false);
        router.push(target);
      } else {
        release(true);
      }
    };

    node.addEventListener('touchstart', onStart, { passive: true });
    node.addEventListener('touchmove', onMove, { passive: false });
    node.addEventListener('touchend', onEnd, { passive: true });
    node.addEventListener('touchcancel', onEnd, { passive: true });

    return () => {
      node.removeEventListener('touchstart', onStart);
      node.removeEventListener('touchmove', onMove);
      node.removeEventListener('touchend', onEnd);
      node.removeEventListener('touchcancel', onEnd);
      node.style.transform = '';
      node.style.transition = '';
    };
  }, [router, index, isTab]);

  return <div ref={surface}>{children}</div>;
}
