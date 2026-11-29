import Link from 'next/link';

/**
 * The list language of the redesign: a row is a hairline and two columns.
 *
 * There is no card. A list used to sit on a raised `--color-card` panel with
 * rounded corners, which made every list on a screen compete with every other
 * for the eye; now the only raised surfaces left are Home's "Needs you" queue
 * and a warning block, and everything else is separated by a 1px line.
 *
 * No chevron, either. A chevron on a data row claims the row is a door when
 * the figure on it is the point — chevrons survive only on the genuinely
 * navigational rows in More and Settings, via `chevron`.
 */

/** Vertical padding, which the hand-off varies by list density. */
const PAD = {
  sm: 'py-[11px]', // ledger and detail lists
  md: 'py-3', // 12px — account and holding lists
  lg: 'py-3.5', // 14px — Home's summary rows, More/Settings navigation
} as const;

export function Row({
  href,
  title,
  detail,
  value,
  valueDetail,
  leading,
  chevron = false,
  pad = 'md',
  align = 'baseline',
  valueClassName = '',
  className = '',
}: {
  href?: string;
  title: React.ReactNode;
  detail?: React.ReactNode;
  value?: React.ReactNode;
  valueDetail?: React.ReactNode;
  leading?: React.ReactNode;
  /** Navigation rows only. Never on a row whose point is its figure. */
  chevron?: boolean;
  pad?: keyof typeof PAD;
  align?: 'baseline' | 'start' | 'center';
  valueClassName?: string;
  className?: string;
}) {
  const alignment =
    align === 'baseline' ? 'items-baseline' : align === 'center' ? 'items-center' : 'items-start';

  const body = (
    <>
      {leading}
      <span className="flex min-w-0 flex-col gap-0.5">
        <span className="truncate text-body text-text">{title}</span>
        {detail && <span className="text-secondary text-text-muted">{detail}</span>}
      </span>
      {(value || valueDetail) && (
        <span className={`flex shrink-0 flex-col items-end gap-0.5 text-right ${valueClassName}`}>
          {value && <span className="text-body">{value}</span>}
          {valueDetail && <span className="text-secondary text-text-muted">{valueDetail}</span>}
        </span>
      )}
      {chevron && (
        <svg
          width="14"
          height="14"
          viewBox="0 0 24 24"
          fill="none"
          aria-hidden
          className="shrink-0 self-center text-text-disabled"
        >
          <path d="M9 6l6 6-6 6" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      )}
    </>
  );

  const shared = `flex justify-between gap-3 border-t border-hairline ${PAD[pad]} ${alignment} ${className}`;

  return href ? (
    <Link href={href} className={`${shared} text-text transition-opacity active:opacity-70`}>
      {body}
    </Link>
  ) : (
    <div className={shared}>{body}</div>
  );
}

/**
 * A run of rows. Each row draws its own top hairline; the group closes the
 * last one, so a list reads as bounded rather than trailing off.
 */
export function RowGroup({ children, className = '' }: { children: React.ReactNode; className?: string }) {
  return <div className={`[&>:last-child]:border-b [&>:last-child]:border-hairline ${className}`}>{children}</div>;
}

/**
 * The heading above a run of rows: 13px, medium, secondary, sentence case,
 * with an optional figure or link hard right.
 */
export function SectionHeader({
  children,
  aside,
  className = '',
  as: Tag = 'h2',
}: {
  children: React.ReactNode;
  aside?: React.ReactNode;
  className?: string;
  as?: 'h2' | 'h3';
}) {
  return (
    <div className={`flex items-baseline justify-between gap-3 ${className}`}>
      <Tag className="text-secondary font-medium text-text-secondary">{children}</Tag>
      {aside}
    </div>
  );
}
