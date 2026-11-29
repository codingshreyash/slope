import { ScrubHero, HeroLabel } from './ScrubHero';
import { Delta } from './Delta';
import { RangeTabs, rangePhrase } from './RangeTabs';
import { formatDay } from '@/lib/format';
import type { ChartPoint } from './TrajectoryChart';
import type { RangeKey } from '@/lib/networth/series';

export interface HeroProps {
  /** Net worth in minor units, as a string: bigint does not serialize. */
  netWorthMinor: string;
  currency: string;
  points: ChartPoint[];
  range: RangeKey;
  /** Ranges that render something different from ALL. */
  selectableRanges: RangeKey[];
  /** When a second range becomes offerable, if only one is now. */
  rangesFrom: string | null;
  /** Days between the first and last drawn point. */
  spanDays: number;
  /** Absolute change in minor units, or null when there is nothing to compare. */
  changeAbsolute: string | null;
  changeFraction: number | null;
  /** First date net worth is known, 'YYYY-MM-DD'. */
  trackingSince: string | null;
  /** False when the history is shorter than the range the label names. */
  coversRange: boolean;
  coveredFrom: string | null;
  coveredTo: string | null;
  limitingAccounts: string[];
  /** Where the range selector links. Home and the detail page differ. */
  basePath: string;
  /** Home makes the heading a link to the detail page; the detail page does not. */
  linkToDetail?: boolean;
  today: string;
}

/**
 * The net-worth hero (spec §5).
 *
 * The change is shown only when the period contains two observations. With
 * one there is no change to report, and "0.0%" would be a statement about a
 * yesterday Slope never saw.
 */
export function NetWorthHero(props: HeroProps) {
  const since = props.coveredFrom ? formatDay(props.coveredFrom, props.today) : null;
  // Under about a month, or where history falls short of the range's name,
  // the dates say more than the name does.
  const period =
    props.spanDays < 35 || !props.coversRange ? `since ${since}` : rangePhrase(props.range, since);

  return (
    <ScrubHero
      label={<HeroLabel chevron={props.linkToDetail}>Net worth</HeroLabel>}
      href={props.linkToDetail ? '/net-worth' : undefined}
      valueMinor={props.netWorthMinor}
      currency={props.currency}
      today={props.today}
      points={props.points}
      change={
        props.changeAbsolute !== null ? (
          <>
            <Delta minor={props.changeAbsolute} currency={props.currency} fraction={props.changeFraction} />{' '}
            <span className="text-text-muted">{period}</span>
          </>
        ) : (
          <span className="text-text-muted">No change to show yet</span>
        )
      }
      empty={
        props.limitingAccounts.length > 0
          ? `The line starts once ${listAccounts(props.limitingAccounts)} ${
              props.limitingAccounts.length === 1 ? 'has' : 'have'
            } a second day of history.`
          : 'The line starts after a second day of history.'
      }
      footer={<RangeTabs ranges={props.selectableRanges} current={props.range} basePath={props.basePath} />}
    />
  );
}

/** "A", "A and B", "A, B and C" — naming every account, not an arbitrary one. */
export function listAccounts(names: string[]): string {
  if (names.length === 1) return names[0];
  if (names.length === 2) return `${names[0]} and ${names[1]}`;
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}
