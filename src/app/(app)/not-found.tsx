import Link from 'next/link';

/**
 * A screen that is not there.
 *
 * Deliberately says nothing about what was being looked for. The hand-off
 * prints the missing path in a code block, and a path here can carry an
 * account or transaction id — echoing one would put it on a page, in a
 * screenshot, in a bug report. The mark says the line stops; that is enough.
 */
export default function NotFound() {
  return (
    <div className="pt-[calc(var(--safe-top)+140px)] md:pt-24">
      <svg width="96" height="56" viewBox="0 0 96 56" role="img" aria-label="A line that stops before the end">
        <path
          d="M2 48 C 22 46, 34 36, 48 28 S 66 16, 72 13"
          fill="none"
          stroke="var(--color-accent)"
          strokeWidth="1.75"
          strokeLinecap="round"
        />
        <path
          d="M72 13 L 94 4"
          fill="none"
          stroke="var(--color-outline-dashed)"
          strokeWidth="1.25"
          strokeDasharray="1.5 3.5"
        />
        <circle cx="72" cy="13" r="3" fill="var(--color-bg)" stroke="var(--color-accent)" strokeWidth="1.75" />
      </svg>

      <h1 className="mt-6 text-large font-semibold tracking-[-0.02em]">Nothing at this address</h1>
      <p className="mt-2.5 max-w-sm text-body leading-normal text-text-secondary">
        The link is old or mistyped. Your data is fine.
      </p>

      <div className="mt-9 flex max-w-sm flex-col gap-3.5">
        <Link
          href="/"
          className="inline-flex h-[46px] items-center justify-center rounded-field bg-accent text-body font-medium text-on-accent"
        >
          Go to Home
        </Link>
        <div className="flex gap-5 text-compact font-medium">
          <Link href="/transactions" className="text-accent">
            Transactions
          </Link>
          <Link href="/accounts" className="text-accent">
            Accounts
          </Link>
          <Link href="/settings" className="text-accent">
            Settings
          </Link>
        </div>
      </div>
    </div>
  );
}
