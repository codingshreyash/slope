/**
 * Whether this viewer has asked for less motion.
 *
 * There were two mechanisms for one preference: globals.css collapsed every
 * animation and transition under the media query, and SwipeTabs asked
 * matchMedia separately. Anything animated by JavaScript rather than CSS —
 * the swipe, the chart scrub — was each author's problem to remember, and the
 * chart never did.
 *
 * Safe before hydration and in a test environment without matchMedia: returns
 * false, which is the behaviour everyone already has.
 */
export function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}
