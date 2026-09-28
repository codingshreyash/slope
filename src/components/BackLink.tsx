import Link from 'next/link';

/**
 * Back to the parent screen. A 44px target in the corner a thumb reaches,
 * rather than a line of small text.
 */
export function BackLink({ href, children }: { href: string; children: React.ReactNode }) {
  // On desktop the sidebar lists More's screens directly, so "back to More"
  // would lead to a screen the layout has already replaced.
  const phoneOnly = href === '/more' ? 'md:hidden' : '';
  return (
    <Link
      href={href}
      className={`${phoneOnly} -ml-2 mb-3 inline-flex h-11 items-center gap-0.5 rounded-lg pl-1 pr-3 text-body text-brand active:opacity-60`}
    >
      <svg width="20" height="20" viewBox="0 0 20 20" fill="none" aria-hidden>
        <path d="M12.5 4.5 7 10l5.5 5.5" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
      {children}
    </Link>
  );
}
