/**
 * A single stacked bar: what something is made of, in one 6px line.
 *
 * The default ramp runs down the accent's lightness and then stops being
 * purple. "Everything else" is not a category and a fifth tint would say it
 * was one, so the tail is grey — the same reason the category list below one
 * of these stops showing a swatch after the third row.
 */
const RAMP = [
  'var(--color-accent)',
  'var(--color-accent-60)',
  'var(--color-accent-35)',
  'var(--color-inactive)',
];

/** The portfolio's allocation stack, which the hand-off steps differently. */
export const ALLOCATION_RAMP = [
  'var(--color-accent)',
  'var(--color-accent-55)',
  'var(--color-accent-30)',
  'var(--color-inactive)',
];

export interface CompositionSegment {
  key: string;
  label: string;
  /** Any positive number; segments are drawn in proportion to their sum. */
  weight: number;
  /** Overrides the ramp, for a segment whose colour carries meaning. */
  color?: string;
}

export function CompositionBar({
  segments,
  height = 6,
  className = '',
}: {
  segments: CompositionSegment[];
  height?: number;
  className?: string;
}) {
  const shown = segments.filter((s) => s.weight > 0);
  if (shown.length === 0) return null;

  const total = shown.reduce((sum, s) => sum + s.weight, 0);
  const describe = shown
    .map((s) => `${s.label} ${((s.weight / total) * 100).toFixed(1)} percent`)
    .join(', ');

  return (
    <div
      role="img"
      aria-label={describe}
      className={`flex gap-0.5 overflow-hidden rounded-composition ${className}`}
      style={{ height }}
    >
      {shown.map((segment, i) => (
        <span
          key={segment.key}
          style={{ flex: segment.weight, background: segment.color ?? RAMP[Math.min(i, RAMP.length - 1)] }}
        />
      ))}
    </div>
  );
}

/** The swatch beside a row that names one of the bar's segments. */
export function Swatch({ index, color }: { index?: number; color?: string }) {
  return (
    <span
      aria-hidden
      className="size-2 shrink-0 rounded-bar"
      style={{ background: color ?? RAMP[Math.min(index ?? 0, RAMP.length - 1)] }}
    />
  );
}

export { RAMP as COMPOSITION_RAMP };
