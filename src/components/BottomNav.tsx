'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';

/**
 * Primary navigation (spec §4). Four destinations, each a user question rather
 * than a database table. Net Worth is reached by tapping the Home hero, and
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
      className="fixed inset-x-0 bottom-0 z-50 border-t border-border bg-surface/85 backdrop-blur-xl safe-bottom safe-x md:hidden"
    >
      <ul className="mx-auto flex max-w-lg items-stretch">
        {ITEMS.map(({ href, label, icon: Icon }) => {
          const active = isActive(href, pathname);
          return (
            <li key={href} className="flex-1">
              <Link
                href={href}
                /*
                 * The whole tab, not just its shell.
                 *
                 * Every screen is `force-dynamic`, and Next's default prefetch
                 * for a dynamic route fetches only as far as the loading
                 * boundary — so a swipe or a tap still waited on the server
                 * for the figures. `prefetch` asks for the finished payload,
                 * which is the only version of this that makes a tab change
                 * instant. The four tabs are a fixed, tiny set and the bar is
                 * always on screen, so this is four requests on open, not a
                 * speculative crawl.
                 */
                prefetch
                aria-current={active ? 'page' : undefined}
                className={`flex h-14 flex-col items-center justify-center gap-1 transition-colors ${
                  active ? 'text-text' : 'text-text-muted active:text-text-secondary'
                }`}
              >
                <Icon active={active} />
                <span className="text-label font-medium tracking-wide">{label}</span>
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

type IconProps = { active: boolean };

function base(active: boolean) {
  return {
    width: 20,
    height: 20,
    viewBox: '0 0 20 20',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: active ? 1.9 : 1.6,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
    'aria-hidden': true,
  };
}

/**
 * Home is the Slope mark itself — the same monotonic rising line as the app
 * icon, drawn at nav weight. A house icon would say "home screen"; the mark
 * says "Slope", which is what the tab actually is.
 */
export function HomeIcon({ active }: IconProps) {
  return (
    <svg {...base(active)} strokeWidth={active ? 2.2 : 1.9}>
      <path d="M3.4 15.4C7.3 15.1 10.4 12.6 15 5.2" />
    </svg>
  );
}

export function FlowIcon({ active }: IconProps) {
  return (
    <svg {...base(active)}>
      <path d="M3 6.5h10.5M11 4l2.6 2.5L11 9" />
      <path d="M17 13.5H6.5M9 11l-2.6 2.5L9 16" />
    </svg>
  );
}

export function PortfolioIcon({ active }: IconProps) {
  return (
    <svg {...base(active)}>
      <path d="M3 14.5 7.6 9.4l3.1 2.8L17 5.5" />
      <path d="M13.2 5.5H17v3.7" />
    </svg>
  );
}

function MoreIcon({ active }: IconProps) {
  return (
    <svg {...base(active)}>
      <circle cx="4.5" cy="10" r="1.15" fill="currentColor" stroke="none" />
      <circle cx="10" cy="10" r="1.15" fill="currentColor" stroke="none" />
      <circle cx="15.5" cy="10" r="1.15" fill="currentColor" stroke="none" />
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
