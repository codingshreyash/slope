import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  /*
   * Next's dev-mode indicator renders a floating badge in the bottom-left
   * corner — directly on top of Slope's own bottom navigation, obscuring the
   * Home tab. Turning it off makes development look like production, which is
   * the only way to judge whether the app actually looks right.
   */
  devIndicators: false,
};

export default nextConfig;
