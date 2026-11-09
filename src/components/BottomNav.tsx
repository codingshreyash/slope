'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';

/**
 * Primary navigation. Four destinations, each a user question rather than a
 * database table. Net Worth is reached by tapping the Home hero, and
 * Subscriptions / Transactions / Accounts / Settings live under More.
 */
export const ITEMS = [
  { href: '/', label: 'Home', icon: HomeIcon },
  { href: '/cash-flow', label: 'Cash Flow', icon: FlowIcon },
  { href: '/portfolio', label: 'Portfolio', icon: PortfolioIcon },
  { href: '/more', label: 'More', icon: MoreIcon },
] as const;

/** Tab order, which is also the order a swipe moves through them. */
export const TAB_HREFS: string[] = ITEMS.map((item) => item.href);

export function BottomNav() {
  const pathname = usePathname();

  return (
    <nav
      aria-label="Primary"
      data-tabbar
      /*
       * 84px with 26px of bottom padding is the hand-off's bar; the safe-area
       * inset takes over where it is larger, so the labels clear the home
       * indicator on a device that actually has one.
       */
      className="safe-x fixed inset-x-0 bottom-0 z-50 flex min-h-[84px] justify-around border-t border-edge bg-black/[0.88] px-2.5 pt-2.5 backdrop-blur-[20px] pb-[max(1.625rem,env(safe-area-inset-bottom))] md:hidden"
    >
      {ITEMS.map(({ href, label, icon: Icon }) => {
        const active = isActive(href, pathname);
        return (
          <Link
            key={href}
            href={href}
            /*
             * The whole tab, not just its shell. Every screen is
             * `force-dynamic`, and Next's default prefetch for a dynamic route
             * fetches only as far as the loading boundary — so a swipe or a
             * tap still waited on the server for the figures. The four tabs
             * are a fixed, tiny set and the bar is always on screen, so this
             * is four requests on open, not a speculative crawl.
             */
            prefetch
            aria-current={active ? 'page' : undefined}
            className={`flex w-[72px] flex-col items-center gap-1 text-[10px] font-medium transition-colors ${
              active ? 'text-text' : 'text-text-muted'
            }`}
          >
            <Icon active={active} />
            {label}
          </Link>
        );
      })}
    </nav>
  );
}

type IconProps = { active: boolean };

function base(active: boolean) {
  return {
    width: 24,
    height: 24,
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: active ? 2 : 1.8,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
    'aria-hidden': true,
  };
}

/**
 * Home is the Slope mark itself — the same rising line as the app icon, drawn
 * at nav weight. A house icon would say "home screen"; the mark says "Slope",
 * which is what the tab actually is.
 */
export function HomeIcon({ active }: IconProps) {
  return (
    <svg {...base(active)}>
      <path d="M4 18c5 0 9-3 16-12" />
    </svg>
  );
}

export function FlowIcon({ active }: IconProps) {
  return (
    <svg {...base(active)}>
      <path d="M5 8h13m-3.5-3.5L18 8l-3.5 3.5M19 16H6m3.5-3.5L6 16l3.5 3.5" />
    </svg>
  );
}

export function PortfolioIcon({ active }: IconProps) {
  return (
    <svg {...base(active)}>
      <path d="M4 17l5-6 4 3 7-8M15 6h5v5" />
    </svg>
  );
}

function MoreIcon() {
  return (
    <svg width="24" height="24" viewBox="0 0 24 24" fill="currentColor" aria-hidden>
      <circle cx="5" cy="12" r="1.8" />
      <circle cx="12" cy="12" r="1.8" />
      <circle cx="19" cy="12" r="1.8" />
    </svg>
  );
}

/**
 * Which primary tab a path belongs to. More's screens (and their children)
 * belong to More, and Net Worth opens from Home, so each lights its parent tab
 * rather than leaving the bar with nothing selected.
 */
const MORE_CHILDREN = ['/more', '/subscriptions', '/transactions', '/accounts', '/settings', '/notifications', '/import'];
export function isActive(href: string, pathname: string): boolean {
  if (href === '/') return pathname === '/' || pathname.startsWith('/net-worth');
  if (href === '/more') return MORE_CHILDREN.some((p) => pathname === p || pathname.startsWith(`${p}/`));
  return pathname === href || pathname.startsWith(`${href}/`);
}
