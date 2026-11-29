import { format, type Money } from '@/lib/money';

/**
 * Money in and money out this month, as two bars on one scale.
 *
 * The projected remainder — what the month would still add if it finishes
 * like a typical one — is drawn as a hatch on the end of the Out bar, so it
 * reads as "not yet spent" rather than as a recorded figure.
 *
 * Both bars are scaled to the largest thing being drawn, which is income or
 * projected spending, whichever is bigger. The hand-off scales them to income
 * alone, which makes the hatch run to the end of the track whatever the
 * projection is: on the designer's own figures that draws $502 of hatch under
 * a label reading $1,165. A bar whose length contradicts its caption is the
 * wrong-number failure this app exists to avoid, so the scale is the honest
 * one and the hatch is as long as the money it stands for.
 */
export function InOutBars({
  income,
  spending,
  projectedRemainder,
  size = 'md',
  className = '',
}: {
  income: Money;
  /** Positive minor units: what has gone out so far. */
  spending: Money;
  /** Positive minor units still expected this month, or null if unprojectable. */
  projectedRemainder: Money | null;
  size?: 'sm' | 'md';
  className?: string;
}) {
  const remainder = projectedRemainder && projectedRemainder.minor > 0n ? projectedRemainder.minor : 0n;
  const scale = [income.minor, spending.minor + remainder].reduce((a, b) => (b > a ? b : a), 1n);
  const pct = (v: bigint) => `${(Number(v) / Number(scale)) * 100}%`;

  const bar = size === 'sm' ? 'h-1.5' : 'h-2';
  const label = size === 'sm' ? 'w-7 text-small' : 'w-11 text-secondary';
  const figure = size === 'sm' ? 'w-14 text-secondary' : 'w-16 text-body font-medium';

  return (
    <div className={`flex flex-col ${size === 'sm' ? 'gap-2' : 'gap-2.5'} ${className}`}>
      <div className="flex items-center gap-3">
        <span className={`${label} shrink-0 text-text-secondary`}>In</span>
        <span className={`relative ${bar} flex-1`}>
          <span className="absolute inset-y-0 left-0 rounded-bar bg-positive" style={{ width: pct(income.minor) }} />
        </span>
        <span className={`${figure} shrink-0 text-right text-positive`} data-money>
          {format(income, { compactCents: true })}
        </span>
      </div>

      <div className="flex items-center gap-3">
        <span className={`${label} shrink-0 text-text-secondary`}>Out</span>
        <span className={`relative ${bar} flex-1`}>
          <span className="absolute inset-y-0 left-0 rounded-bar bg-text" style={{ width: pct(spending.minor) }} />
          {remainder > 0n && (
            <span
              className="hatched absolute inset-y-0 rounded-r-bar"
              style={{ left: pct(spending.minor), width: pct(remainder) }}
            />
          )}
        </span>
        <span className={`${figure} shrink-0 text-right`} data-money>
          {format(spending, { compactCents: true })}
        </span>
      </div>
    </div>
  );
}
