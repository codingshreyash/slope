import Link from 'next/link';

/**
 * Back to the parent screen, named rather than just an arrow — "Transactions"
 * says where the chevron goes, which matters on a screen reachable from more
 * than one place.
 */
export function BackLink({ href, children }: { href: string; children: React.ReactNode }) {
  // On a laptop the sidebar lists More's screens directly, so "back to More"
  // would lead to a screen the layout has already replaced.
  const phoneOnly = href === '/more' ? 'md:hidden' : '';
  return (
    <Link
      href={href}
      className={`${phoneOnly} -ml-1.5 inline-flex min-h-[44px] min-w-[44px] items-center gap-0.5 pr-2 text-body font-medium text-accent active:opacity-60`}
    >
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden>
        <path d="M15 6l-6 6 6 6" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
      {children}
    </Link>
  );
}
