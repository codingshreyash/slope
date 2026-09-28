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
};

export default nextConfig;
