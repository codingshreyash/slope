import Link from 'next/link';
import type { RangeKey } from '@/lib/networth/series';

/**
 * Time-range selector. Links rather than client state, so the range survives
 * a reload and the back button, and the server renders the right window.
 *
 * Rendered only when there is a choice: a single button that cannot change
 * anything is noise.
 */
export function RangeTabs({
  ranges,
  current,
  basePath,
}: {
  ranges: readonly RangeKey[];
  current: RangeKey;
  basePath: string;
}) {
  if (ranges.length <= 1) return null;
  return (
    <nav className="flex gap-1" aria-label="Time range">
      {ranges.map((key) => (
        <Link
          key={key}
          href={`${basePath}?range=${key}`}
          scroll={false}
          replace
          aria-current={key === current ? 'page' : undefined}
          className={`flex h-9 flex-1 items-center justify-center rounded-lg text-[13px] font-medium transition-colors ${
            key === current
              ? 'bg-card-active text-text'
              : 'text-text-muted hover:text-text-secondary active:bg-card'
          }`}
        >
          {key}
        </Link>
      ))}
    </nav>
  );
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
