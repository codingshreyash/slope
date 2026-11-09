import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  /*
   * Next's dev-mode indicator renders a floating badge in the bottom-left
   * corner — directly on top of Slope's own bottom navigation, obscuring the
   * Home tab. Turning it off makes development look like production, which is
   * the only way to judge whether the app actually looks right.
   */
  devIndicators: false,
  // Next 16 otherwise writes AGENTS.md and CLAUDE.md into the repo root on
  // every dev start, over whatever agent notes are already there.
  agentRules: false,

  experimental: {
    /*
     * Let a prefetched tab actually be used.
     *
     * Every screen is `force-dynamic`, and Next's client router gives a
     * dynamic payload a staleness of zero by default — so the adjacent-tab
     * prefetch was fetched, stored, and then thrown away unread. Measured on
     * a 120ms link: a swipe to a tab prefetched seconds earlier, or returned
     * to seconds after leaving it, still cost a full server round-trip and
     * ~350ms of nothing.
     *
     * `static` is the window for a link that asks for a full prefetch, which
     * the tab bars do; thirty is the lowest Next accepts. `dynamic` covers
     * everything else, a tab returned to among it.
     *
     * Thirty seconds is chosen against what the figures can actually do in
     * that time, which is nothing on their own. They change when a sync
     * writes, and every path that writes — the Sync button, the auto-refresh
     * on open, every server action — ends in `router.refresh()` or
     * `revalidatePath`, both of which drop this cache. So the window only
     * ever holds numbers that nothing has changed, and Home still prints the
     * real age of the data underneath them.
     */
    staleTimes: { dynamic: 30, static: 30 },
  },
};

export default nextConfig;
