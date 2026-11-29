import Link from 'next/link';

/**
 * A tappable row: title and detail on the left, a figure on the right.
 *
 * The one list primitive, so every screen's rows share height, spacing and
 * press feedback. At least 56px tall — a thumb target, not a mouse target.
 */
export function ListRow({
  href,
  title,
  detail,
  value,
  valueDetail,
  leading,
  chevron = true,
  wrap = false,
}: {
  href?: string;
  title: React.ReactNode;
  detail?: React.ReactNode;
  value?: React.ReactNode;
  valueDetail?: React.ReactNode;
  leading?: React.ReactNode;
  chevron?: boolean;
  /** Let the detail run to a second line instead of truncating. */
  wrap?: boolean;
}) {
  const body = (
    <>
      {leading}
      <span className="min-w-0 flex-1">
        <span className="block truncate text-body text-text">{title}</span>
        {detail && (
          <span className={`mt-0.5 block text-[13px] text-text-muted ${wrap ? 'leading-snug' : 'truncate'}`}>
            {detail}
          </span>
        )}
      </span>
      {(value || valueDetail) && (
        <span className="shrink-0 text-right">
          {value && <span className="block text-body text-text tnum">{value}</span>}
          {valueDetail && <span className="mt-0.5 block text-[13px] text-text-muted tnum">{valueDetail}</span>}
        </span>
      )}
      {href && chevron && (
        <svg width="16" height="16" viewBox="0 0 20 20" fill="none" aria-hidden className="-mr-1 shrink-0 text-text-muted">
          <path d="M8 5l5 5-5 5" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      )}
    </>
  );

  const className = 'flex min-h-14 items-center gap-3 px-4 py-2.5';
  return href ? (
    <Link href={href} className={`${className} transition-colors active:bg-card-active hover:bg-card-active/60`}>
      {body}
    </Link>
  ) : (
    <div className={className}>{body}</div>
  );
}

/** A group of rows on one surface, separated by hairlines. */
export function ListGroup({ children, title, action }: { children: React.ReactNode; title?: string; action?: React.ReactNode }) {
  return (
    <section>
      {(title || action) && (
        <header className="mb-2 flex items-baseline justify-between px-1">
          {title && <h2 className="text-[13px] font-medium text-text-secondary">{title}</h2>}
          {action}
        </header>
      )}
      <div className="divide-y divide-border overflow-hidden rounded-xl bg-card">{children}</div>
    </section>
  );
}
