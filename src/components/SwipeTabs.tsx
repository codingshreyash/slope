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
 * Four things have a prior claim on a horizontal drag and must win it:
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
 * ## Why it moves the way it does
 *
 * The next tab is a separate server-rendered route, so it cannot sit ready
 * off-screen the way a carousel's neighbour does. Everything here is about
 * hiding that seam rather than pretending it is not there.
 *
 * Having it *arrive* in time is the tab bar's job, not this component's: the
 * bar prefetches all four tabs in full, which is what keeps a committed swipe
 * from being followed by a wait. This file had its own `router.prefetch` for
 * that and it did nothing — a default prefetch of a dynamic route stops at
 * the loading boundary, and the client router then treats what it stored as
 * stale on arrival. Measured, every tab change still cost a full round-trip.
 *
 * A committed swipe **keeps going**. It used to snap the page back to centre
 * and then navigate, so the finger pulled the screen one way, the screen
 * sprang back, and some milliseconds later the content changed — three
 * separate motions for one intent, which is what made it feel clunky. Now the
 * page continues out the way it was heading, and the arriving tab slides in
 * from the other side. One motion, in the direction asked for.
 *
 * Movement also starts from zero at the moment the gesture is claimed, not
 * from the twelve pixels already travelled getting there. Offsetting by the
 * raw distance made the page jump a finger-width the instant it began to
 * follow.
 */

const EDGE_GUARD_PX = 28;
/** How far before a drag is a swipe rather than an indecisive touch. */
const CLAIM_PX = 12;
const COMMIT_PX = 64;
const COMMIT_VELOCITY = 0.45; // px per ms
/**
 * How far a flick must travel before speed alone can commit it.
 *
 * Velocity is there so a quick flick need not drag the full distance. Without
 * a floor it also lets a fast twitch of a few pixels change tabs, which is
 * the sort of thing that feels like the app is reacting to the wrong gesture.
 */
const FLICK_MIN_PX = 24;

/** Springing back from an abandoned drag. */
const RETURN_MS = 190;
/** Carrying a committed swipe off-screen. Shorter: the decision is made. */
const EXIT_MS = 170;
/** The arriving tab settling in. */
const ENTER_MS = 200;

const EASE_OUT = 'cubic-bezier(0.22, 0.61, 0.36, 1)';

export function SwipeTabs({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const surface = useRef<HTMLDivElement>(null);
  /**
   * Which way the last committed swipe went, read once by the arriving tab.
   *
   * Module-scoped state would leak between renders; a ref survives the
   * navigation because this component lives in the layout and is not
   * remounted when only the page below it changes.
   */
  const arriveFrom = useRef<1 | -1 | 0>(0);

  const index = TAB_HREFS.indexOf(pathname);
  const isTab = index !== -1;

  /*
   * The other half of a committed swipe: the tab that arrives slides in from
   * the side the finger was heading towards, continuing the same motion.
   * Keyed on pathname, so it runs exactly when the content has changed.
   *
   * The resting position has to be correct with no animation running at all.
   * An earlier version held the slide-in start with `fill: 'backwards'` and
   * the slide-out end with `fill: 'forwards'`, which reads fine while frames
   * are arriving and strands the page a full screen-width off-centre when
   * they are not — the app simply looks empty. Motion here is decoration
   * layered over a layout that is already right: clear the inline offset
   * first, then animate from where it used to be.
   */
  useEffect(() => {
    const node = surface.current;
    const from = arriveFrom.current;
    arriveFrom.current = 0;
    if (!node) return;

    /*
     * Nothing from the outgoing tab survives into this one: a half-finished
     * exit still attached when the next tab mounts would animate the wrong
     * content, and the inline offset belongs to a gesture that is over.
     */
    // getAnimations is absent in jsdom, and in any browser old enough to
    // lack it there is nothing to cancel anyway.
    if (typeof node.getAnimations === 'function') {
      for (const animation of node.getAnimations()) animation.cancel();
    }
    node.style.transform = '';
    node.style.opacity = '';

    if (from === 0 || prefersReducedMotion()) return;
    if (typeof node.animate !== 'function') return;

    // No fill: the element's own style is the resting state, and this only
    // describes how it got there.
    const animation = node.animate(
      [
        { transform: `translate3d(${from * 100}%, 0, 0)`, opacity: 0.6 },
        { transform: 'translate3d(0, 0, 0)', opacity: 1 },
      ],
      { duration: ENTER_MS, easing: EASE_OUT },
    );

    /*
     * A backstop, because an animation that never runs is worse than no
     * animation at all.
     *
     * While an animation is inside its active interval it applies its first
     * keyframe, and it only leaves that keyframe as frames arrive. Where they
     * do not — a tab backgrounded mid-navigation, a device throttling itself
     * — the page is pinned a full screen-width off-centre and the app looks
     * empty. Well past its own duration the animation has either done its job
     * or is not going to, and either way the resting position is the one that
     * matters.
     */
    const backstop = window.setTimeout(() => {
      if (animation.playState !== 'finished') animation.cancel();
    }, ENTER_MS * 4);

    return () => {
      // Whatever interrupts this, the page is left where it belongs.
      window.clearTimeout(backstop);
      animation.cancel();
      node.style.transform = '';
      node.style.opacity = '';
    };
  }, [pathname]);

  useEffect(() => {
    const node = surface.current;
    if (!node || !isTab) return;

    const reduceMotion = prefersReducedMotion();

    let startX = 0;
    let startY = 0;
    let startAt = 0;
    let claimed = false;
    let abandoned = false;
    /** Distance already travelled when the gesture was claimed. */
    let claimedAt = 0;

    const setOffset = (dx: number) => {
      node.style.transform = dx === 0 ? '' : `translate3d(${dx}px,0,0)`;
    };

    /** Let go without changing tab: ease back to centre. */
    const springBack = () => {
      node.style.transition = `transform ${RETURN_MS}ms ${EASE_OUT}`;
      setOffset(0);
      window.setTimeout(() => {
        if (surface.current) surface.current.style.transition = '';
      }, RETURN_MS + 20);
    };

    /** Carry the page out the way it was going, then navigate. */
    const commit = (direction: 1 | -1, href: string) => {
      arriveFrom.current = direction === 1 ? -1 : 1;

      if (reduceMotion || typeof node.animate !== 'function') {
        router.push(href);
        return;
      }

      /*
       * The exit does not fill either. If it held its end state and the
       * navigation never landed, the page would stay off-screen for good;
       * without fill the worst case is an un-animated tab change, which is
       * what this used to be anyway.
       */
      const current = node.style.transform || 'translate3d(0, 0, 0)';
      node.animate(
        [
          { transform: current, opacity: 1 },
          { transform: `translate3d(${direction * 100}%, 0, 0)`, opacity: 0.6 },
        ],
        { duration: EXIT_MS, easing: EASE_OUT },
      );
      // The drag offset goes now rather than when the next tab mounts, so the
      // outgoing content is not left sitting at the finger's last position
      // underneath the animation.
      node.style.transform = '';

      /*
       * Navigate immediately rather than after the exit finishes. The route is
       * prefetched, so the new content usually arrives mid-animation and the
       * arrival takes over; waiting would add the exit's duration to every tab
       * change for no visible gain.
       */
      router.push(href);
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
      claimedAt = 0;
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
      node.style.opacity = '';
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
        // Start following from here, so the page does not jump the distance
        // already travelled deciding this was a swipe.
        claimedAt = dx;
      }

      // Once claimed, the browser must not also scroll.
      if (event.cancelable) event.preventDefault();
      if (reduceMotion) return;

      const travelled = dx - claimedAt;
      // Resist at the ends: there is nothing there to move to.
      const atEnd =
        (travelled > 0 && index === 0) || (travelled < 0 && index === TAB_HREFS.length - 1);
      setOffset(atEnd ? travelled * 0.18 : travelled);
    };

    const onEnd = (event: TouchEvent) => {
      if (!claimed || abandoned) {
        if (claimed) springBack();
        return;
      }
      const touch = event.changedTouches[0];
      const travelled = touch.clientX - startX - claimedAt;
      const elapsed = Math.max(event.timeStamp - startAt, 1);
      const velocity = Math.abs(travelled) / elapsed;

      const far =
        Math.abs(travelled) > COMMIT_PX ||
        (velocity > COMMIT_VELOCITY && Math.abs(travelled) > FLICK_MIN_PX);
      const direction: 1 | -1 = travelled < 0 ? -1 : 1;
      const href = TAB_HREFS[index + (direction === -1 ? 1 : -1)];

      if (far && href) commit(direction, href);
      else springBack();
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
      node.style.opacity = '';
    };
  }, [router, index, isTab]);

  // `will-change` keeps the layer promoted so the first frame of a drag is not
  // spent compositing; without it the gesture starts a frame late.
  return (
    <div ref={surface} style={{ willChange: 'transform' }}>
      {children}
    </div>
  );
}
