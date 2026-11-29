import Link from 'next/link';

/**
 * Previous / next month.
 *
 * An end of the range is a disabled span rather than a link, because a control
 * that cannot do anything should not be offered — and a chevron that silently
 * does nothing is worse than one that is visibly spent.
 */
export function MonthStepper({
  label,
  previousHref,
  nextHref,
  size = 'md',
}: {
  label: string;
  previousHref: string | null;
  nextHref: string | null;
  /** `md` is the phone's 32px target; `sm` is the laptop's 28px. */
  size?: 'sm' | 'md';
}) {
  const box = size === 'sm' ? 'size-7' : 'size-8';
  const icon = size === 'sm' ? 13 : 14;

  const step = (href: string | null, direction: 'previous' | 'next') => {
    const path = direction === 'previous' ? 'M15 6l-6 6 6 6' : 'M9 6l6 6-6 6';
    const glyph = (
      <svg width={icon} height={icon} viewBox="0 0 24 24" fill="none" aria-hidden>
        <path d={path} stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    );
    return href ? (
      <Link
        href={href}
        scroll={false}
        aria-label={`${direction === 'previous' ? 'Previous' : 'Next'} month`}
        className={`grid ${box} min-h-[44px] min-w-[44px] place-items-center rounded-button text-text-secondary transition-colors hover:text-text`}
      >
        {glyph}
      </Link>
    ) : (
      <span aria-hidden className={`grid ${box} place-items-center text-inactive`}>
        {glyph}
      </span>
    );
  };

  return (
    <div role="group" aria-label="Month" className="inline-flex items-center gap-0.5">
      {step(previousHref, 'previous')}
      <span className="text-body font-medium">{label}</span>
      {step(nextHref, 'next')}
    </div>
  );
}
