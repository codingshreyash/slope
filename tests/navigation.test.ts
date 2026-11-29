import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const bottomNav = readFileSync('src/components/BottomNav.tsx', 'utf8');
const sideNav = readFileSync('src/components/SideNav.tsx', 'utf8');
const config = readFileSync('next.config.ts', 'utf8');
const swipeTabs = readFileSync('src/components/SwipeTabs.tsx', 'utf8');

/**
 * Structural, in the manner of tests/styles.test.ts.
 *
 * What these protect is a measurement, not a behaviour jsdom can see: a tab
 * change used to cost a server round-trip every single time, including to a
 * tab left seconds earlier, because the prefetch was a partial one and the
 * client router discarded it on arrival. Both halves of the fix are a single
 * word each and either could be dropped in a refactor without anything
 * failing — the app would simply go back to feeling slow.
 */
describe('tab changes do not wait on the server', () => {
  it('prefetches each tab in full from the phone tab bar', () => {
    // Bare `prefetch` is `prefetch={true}`: the finished payload, not the
    // shell. Without it a dynamic route is only prefetched to its loading
    // boundary, which is the part that was never the slow bit.
    expect(bottomNav).toMatch(/<Link[^>]*\bprefetch\b/s);
  });

  it('prefetches the primary tabs from the desktop sidebar too', () => {
    expect(sideNav).toMatch(/<Link[^>]*\bprefetch\b/s);
  });

  it('keeps a prefetched or just-visited screen usable rather than stale on arrival', () => {
    // Next's default is zero seconds for a dynamic route, which means the
    // prefetch is fetched, stored, and thrown away unread.
    const staleTimes = /staleTimes:\s*\{([^}]*)\}/.exec(config)?.[1] ?? '';
    expect(staleTimes).toMatch(/dynamic:\s*([1-9]\d*)/);
    expect(staleTimes).toMatch(/static:\s*([1-9]\d*)/);
  });

  it('leaves prefetching to the tab bars, so there is one place it happens', () => {
    // Comments stripped first: SwipeTabs explains in prose why its own
    // `router.prefetch` was removed, and that sentence is not a call.
    const code = swipeTabs.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
    expect(code).not.toMatch(/router\.prefetch/);
  });
});
