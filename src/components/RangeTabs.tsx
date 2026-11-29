import Link from 'next/link';
import type { RangeKey } from '@/lib/networth/series';

/**
 * Time-range selector. Links rather than client state, so the range survives
 * a reload and the back button, and the server renders the right window.
 *
 * Rendered only when there is a choice: a single button that cannot change
 * anything is noise.
 *
 * Tabs size to their labels rather than splitting the width. Stretched to
 * full width they read as five equal destinations; at their natural size they
 * read as what they are, a small control sitting under a chart.
 */
export function RangeTabs({
  ranges,
  current,
  basePath,
  className = '',
}: {
  ranges: readonly RangeKey[];
  current: RangeKey;
  basePath: string;
  className?: string;
}) {
  if (ranges.length <= 1) return null;
  return (
    <div
      role="tablist"
      aria-label="Range"
      className={`inline-flex items-center gap-0.5 rounded-pill border border-hairline-soft bg-surface p-0.5 ${className}`}
    >
      {ranges.map((key) => {
        const selected = key === current;
        return (
          <Link
            key={key}
            href={`${basePath}?range=${key}`}
            scroll={false}
            replace
            role="tab"
            aria-selected={selected}
            className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center px-0.5"
          >
            <span
              className={`flex h-7 items-center rounded-pill px-3 text-secondary font-medium transition-colors ${
                selected ? 'bg-control text-text' : 'text-text-muted hover:text-text-secondary'
              }`}
            >
              {rangeLabel(key)}
            </span>
          </Link>
        );
      })}
    </div>
  );
}

/**
 * The key as a label. Sentence case everywhere, so "ALL" is written "All";
 * YTD stays capitalised because it is an initialism, not a shout.
 */
export function rangeLabel(range: RangeKey): string {
  return range === 'ALL' ? 'All' : range;
}

/** What a range means in words, for the line under a headline number. */
export function rangePhrase(range: RangeKey, since: string | null): string {
  switch (range) {
    case '1M':
      return 'past month';
    case '3M':
      return 'past 3 months';
    case '6M':
      return 'past 6 months';
    case 'YTD':
      return 'this year';
    case '1Y':
      return 'past year';
    default:
      return since ? `since ${since}` : 'all time';
  }
}
