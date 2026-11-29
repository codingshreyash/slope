'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { isActive } from './BottomNav';

/**
 * Laptop navigation. A phone's tab bar pinned to the bottom of a wide window
 * is a long reach for a pointer and wastes the width, so from tablet width up
 * the destinations sit in a 220px column on the left. There is room to list
 * More's screens directly, which saves a click on every visit.
 *
 * No icons here, unlike the tab bar. At this size the words are the fastest
 * thing to read, and an icon beside each one is decoration that has to be
 * learned.
 */
const PRIMARY = [
  { href: '/', label: 'Home' },
  { href: '/cash-flow', label: 'Cash Flow' },
  { href: '/portfolio', label: 'Portfolio' },
  { href: '/net-worth', label: 'Net worth' },
] as const;

export function SideNav({
  name,
  syncedAgo,
  needsReview,
  securityNeedsAttention,
}: {
  name: string | null;
  /** "7m ago", or null when nothing has ever synced. */
  syncedAgo: string | null;
  /** Transactions waiting on a decision; 0 renders no badge. */
  needsReview: number;
  /** Lights a dot beside Settings. Currently: no passkey on this deployment. */
  securityNeedsAttention: boolean;
}) {
  const pathname = usePathname();
  const here = (href: string) =>
    href === '/' ? pathname === '/' : pathname === href || pathname.startsWith(`${href}/`);

  const row = (active: boolean) =>
    `flex h-[34px] items-center justify-between rounded-button px-2 text-compact transition-colors ${
      active ? 'bg-surface font-medium text-text' : 'text-text-secondary hover:text-text'
    }`;

  return (
    <nav
      aria-label="Primary"
      className="fixed inset-y-0 left-0 z-40 hidden w-[220px] flex-col gap-0.5 border-r border-edge bg-sidebar px-5 py-7 md:flex"
    >
      <Link href="/" className="flex items-center gap-2.5 px-2 pb-7 text-body font-semibold text-text">
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden>
          <path
            d="M4 18c5 0 9-3 16-12"
            stroke="var(--color-accent)"
            strokeWidth="2.4"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
        Slope
      </Link>

      {PRIMARY.map(({ href, label }) => {
        // Home stays lit for Net worth only when Net worth is not itself listed.
        const active = href === '/' ? isActive('/', pathname) && !pathname.startsWith('/net-worth') : here(href);
        return (
          <Link key={href} href={href} prefetch aria-current={active ? 'page' : undefined} className={row(active)}>
            {label}
          </Link>
        );
      })}

      <span aria-hidden className="mx-2 my-3.5 h-px bg-edge" />

      <Link
        href="/transactions"
        aria-current={here('/transactions') ? 'page' : undefined}
        className={row(here('/transactions'))}
      >
        Transactions
        {needsReview > 0 && <span className="text-small text-warning">{needsReview}</span>}
      </Link>
      <Link
        href="/subscriptions"
        aria-current={here('/subscriptions') ? 'page' : undefined}
        className={row(here('/subscriptions'))}
      >
        Subscriptions
      </Link>
      <Link href="/accounts" aria-current={here('/accounts') ? 'page' : undefined} className={row(here('/accounts'))}>
        Accounts
      </Link>
      <Link href="/settings" aria-current={here('/settings') ? 'page' : undefined} className={row(here('/settings'))}>
        Settings
        {securityNeedsAttention && (
          <span aria-label="Needs attention" role="img" className="size-1.5 rounded-full bg-warning" />
        )}
      </Link>

      <span className="flex-1" />

      <p className="px-2 text-small leading-normal text-text-muted">
        {name && (
          <>
            {name}
            <br />
          </>
        )}
        {syncedAgo ? `Synced ${syncedAgo}` : 'Not synced yet'}
      </p>
    </nav>
  );
}
