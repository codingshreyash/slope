import { format, type FormatOptions } from '@/lib/money';

/**
 * Renders a stored minor-unit amount.
 *
 * A missing amount renders as an em dash, never as $0.00 — the institution not
 * reporting a balance and the balance being zero are different facts, and
 * conflating them is exactly the kind of quiet lie Slope is built to avoid.
 */
export function Amount({
  minor,
  currency,
  className,
  ...options
}: {
  minor: bigint | null;
  currency: string | null;
  className?: string;
} & FormatOptions) {
  if (minor === null || !currency) {
    return (
      <span className={className} title="Not reported">
        —
      </span>
    );
  }
  return (
    <span data-money className={className}>
      {format({ minor, currency }, options)}
    </span>
  );
}
