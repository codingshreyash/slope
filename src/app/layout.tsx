import type { Metadata, Viewport } from 'next';
import { headers } from 'next/headers';
import { Inter } from 'next/font/google';
import { ServiceWorker } from '@/components/ServiceWorker';
import './globals.css';

const inter = Inter({
  subsets: ['latin'],
  variable: '--font-inter',
  display: 'swap',
});

export const metadata: Metadata = {
  title: 'Slope',
  description: 'Personal financial health — net worth, portfolio, cash flow, subscriptions.',
  applicationName: 'Slope',
  manifest: '/manifest.webmanifest',
  appleWebApp: {
    capable: true,
    title: 'Slope',
    statusBarStyle: 'black-translucent',
  },
  formatDetection: { telephone: false, date: false, address: false, email: false },
  icons: {
    icon: [
      { url: '/icons/icon.svg?v=2', type: 'image/svg+xml' },
      { url: '/icons/icon-192.png?v=2', sizes: '192x192', type: 'image/png' },
      { url: '/icons/icon-512.png?v=2', sizes: '512x512', type: 'image/png' },
    ],
    apple: [{ url: '/icons/apple-touch-icon.png?v=2', sizes: '180x180' }],
  },
  // A financial dashboard has no business in a search index.
  robots: { index: false, follow: false, nocache: true },
};

export const viewport: Viewport = {
  themeColor: '#000000',
  colorScheme: 'dark',
  width: 'device-width',
  initialScale: 1,
  // Required for the safe-area insets to resolve on iPhone.
  viewportFit: 'cover',
  // Zoom stays enabled: disabling it is an accessibility failure, and the
  // layout is built to tolerate it.
  maximumScale: 5,
};

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  // The middleware mints a per-request nonce; reading it here is what lets
  // Next tag its own bootstrap scripts so the CSP can refuse everything else.
  const nonce = (await headers()).get('x-nonce') ?? undefined;

  return (
    <html lang="en" className={inter.variable}>
      <body className="min-h-dvh bg-bg text-text antialiased" nonce={nonce}>
        {children}
        <ServiceWorker />
      </body>
    </html>
  );
}
