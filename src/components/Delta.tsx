import { format } from '@/lib/money';
import { formatPercent } from '@/lib/format';

/**
 * A signed change: "+$32,785 (+17.5%)".
 *
 * Coloured because direction is the information here. The sign is repeated in
 * the bracket: one leading minus reads as though it governs only the amount,
 * leaving "−$994 (0.6%)" to suggest the percentage went the other way.
 */
export function Delta({
  minor,
  currency,
  fraction,
  className = '',
  neutral = false,
}: {
  /** Minor units, as a string or bigint. */
  minor: string | bigint;
  currency: string;
  fraction?: number | null;
  className?: string;
  /** Render in the secondary text colour, for a change that is not a verdict. */
  neutral?: boolean;
}) {
  const value = typeof minor === 'bigint' ? minor : BigInt(minor);
  const tone = neutral || value === 0n ? 'text-text-secondary' : value > 0n ? 'text-positive' : 'text-negative';
  return (
    <span data-money className={`${tone} ${className}`}>
      {format({ minor: value, currency }, { signed: true, compactCents: true })}
      {fraction !== null && fraction !== undefined && ` (${formatPercent(fraction, { signed: true })})`}
    </span>
  );
}
