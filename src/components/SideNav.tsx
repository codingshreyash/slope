'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { SlopeMark } from './SlopeMark';
import { FlowIcon, HomeIcon, PortfolioIcon, isActive } from './BottomNav';

/**
 * Desktop navigation. A phone's tab bar pinned to the bottom of a wide window
 * is a long reach for a pointer and wastes the width, so from tablet width up
 * the destinations sit in a column on the left. There is room to list More's
 * screens directly, which saves a click on every visit.
 */
const PRIMARY = [
  { href: '/', label: 'Home', icon: HomeIcon },
  { href: '/cash-flow', label: 'Cash Flow', icon: FlowIcon },
  { href: '/portfolio', label: 'Portfolio', icon: PortfolioIcon },
] as const;

const SECONDARY = [
  { href: '/subscriptions', label: 'Subscriptions' },
  { href: '/transactions', label: 'Transactions' },
  { href: '/accounts', label: 'Accounts' },
  { href: '/settings', label: 'Settings' },
] as const;

export function SideNav() {
  const pathname = usePathname();
  const here = (href: string) =>
    href === '/' ? isActive('/', pathname) : pathname === href || pathname.startsWith(`${href}/`);

  const item = (active: boolean) =>
    `flex h-9 items-center gap-3 rounded-lg px-3 text-[14px] transition-colors ${
      active ? 'bg-card text-text' : 'text-text-secondary hover:bg-card/60 hover:text-text'
    }`;

  return (
    <nav
      aria-label="Primary"
      className="fixed inset-y-0 left-0 z-40 hidden w-56 flex-col border-r border-border bg-bg px-3 pb-6 pt-7 md:flex"
    >
      <Link href="/" className="mb-8 flex items-center gap-2.5 px-3">
        <SlopeMark className="size-6" />
        <span className="text-[15px] font-semibold tracking-tight text-text">Slope</span>
      </Link>

      <ul className="space-y-0.5">
        {PRIMARY.map(({ href, label, icon: Icon }) => {
          const active = here(href);
          return (
            <li key={href}>
              {/* Full payload, for the same reason as the phone's tab bar. */}
              <Link href={href} prefetch aria-current={active ? 'page' : undefined} className={item(active)}>
                <span className={active ? 'text-text' : 'text-text-muted'}>
                  <Icon active={active} />
                </span>
                {label}
              </Link>
            </li>
          );
        })}
      </ul>

      <ul className="mt-6 space-y-0.5 border-t border-border pt-6">
        {SECONDARY.map(({ href, label }) => {
          const active = here(href);
          return (
            <li key={href}>
              <Link href={href} aria-current={active ? 'page' : undefined} className={item(active)}>
                {label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
