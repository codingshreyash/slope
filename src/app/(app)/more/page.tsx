import Link from 'next/link';
import { ScreenHeading } from '@/components/Placeholder';

/** Spec §4: everything that isn't a primary question lives here. */
const SECTIONS = [
  { href: '/accounts', label: 'Accounts', hint: 'Linked institutions and balances', ready: true },
  { href: '/transactions', label: 'Transactions', hint: 'Recent activity', ready: true },
  { href: '/subscriptions', label: 'Subscriptions', hint: 'Recurring services and price changes', ready: true },
  { href: '/settings/rules', label: 'Rules', hint: 'Automatic categorization', ready: true },
  { href: '/import', label: 'Import', hint: 'Add history from a CSV statement', ready: true },
  { href: '/notifications', label: 'Notifications', hint: 'What Slope will tell you', ready: true },
  { href: '/settings', label: 'Settings', hint: 'Passkeys and deployment', ready: false },
] as const;

export default function MorePage() {
  return (
    <>
      <ScreenHeading>More</ScreenHeading>
      <ul className="overflow-hidden rounded-xl border border-border bg-card">
        {SECTIONS.map((s, i) => (
          <li key={s.href} className={i > 0 ? 'border-t border-border' : undefined}>
            <Link
              href={s.href}
              className="flex items-center justify-between px-5 py-4 transition-colors active:bg-card-active"
            >
              <span>
                <span className={`block text-body ${s.ready ? 'text-text' : 'text-text-muted'}`}>
                  {s.label}
                </span>
                <span className="mt-0.5 block text-label text-text-muted">{s.hint}</span>
              </span>
              <svg
                width="16"
                height="16"
                viewBox="0 0 16 16"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
                strokeLinejoin="round"
                className="text-text-muted"
                aria-hidden
              >
                <path d="m6 3.5 5 4.5-5 4.5" />
              </svg>
            </Link>
          </li>
        ))}
      </ul>
      <p className="mt-4 px-1 text-label text-text-muted">
        Settings opens in a later phase.
      </p>
    </>
  );
}
