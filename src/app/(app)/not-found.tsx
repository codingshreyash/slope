import Link from 'next/link';

/**
 * A screen that is not there.
 *
 * `loading.tsx` and `error.tsx` both existed; a mistyped path fell through to
 * the framework's own page, which does not look like Slope and offers no way
 * back. Deliberately says nothing about what was being looked for — a path can
 * carry an account id, and echoing it would put one on a page.
 */
export default function NotFound() {
  return (
    <div className="flex min-h-[60dvh] flex-col items-center justify-center text-center">
      <p className="text-body text-text">This screen does not exist</p>
      <p className="mt-1 max-w-xs text-[13px] leading-relaxed text-text-muted">
        The link may be out of date, or the page may have moved.
      </p>
      <Link
        href="/"
        className="mt-6 inline-flex h-10 items-center rounded-full bg-card px-5 text-body font-medium text-text active:bg-card-active"
      >
        Go to Home
      </Link>
    </div>
  );
}
