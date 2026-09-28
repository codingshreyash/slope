'use client';

import { useState } from 'react';
import Link from 'next/link';
import { TrajectoryChart, type ChartPoint } from './TrajectoryChart';
import { Delta } from './Delta';
import { RangeTabs, rangePhrase } from './RangeTabs';
import { format } from '@/lib/money';
import { formatDay } from '@/lib/format';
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
 * Not a card: it is the page's subject, and a box around it would make it one
 * widget among several. Scrubbing the chart replaces the headline with the
 * value on that day — the chart has no axes, so this is how a past value is
 * read.
 *
 * The change is shown only when the period contains two observations. With
 * one there is no change to report, and "0.0%" would be a statement about a
 * yesterday Slope never saw.
 */
export function NetWorthHero(props: HeroProps) {
  const [scrubbed, setScrubbed] = useState<ChartPoint | null>(null);

  const shown = scrubbed ? scrubbed.value : props.netWorthMinor;
  const since = props.coveredFrom ? formatDay(props.coveredFrom, props.today) : null;

  // Under about a month, or where history falls short of the range's name,
  // the dates say more than the name does.
  const period =
    props.spanDays < 35 || !props.coversRange
      ? `since ${since}`
      : rangePhrase(props.range, since);

  const label = (
    <span className="inline-flex items-center gap-1 text-[13px] font-medium text-text-secondary">
      Net worth
      {props.linkToDetail && (
        <svg width="14" height="14" viewBox="0 0 20 20" fill="none" aria-hidden className="text-text-muted">
          <path d="M8 5l5 5-5 5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      )}
    </span>
  );

  const figure = (
    <p data-money className="mt-1 text-hero font-semibold tracking-tight text-text">
      {format({ minor: BigInt(shown), currency: props.currency }, { compactCents: true })}
    </p>
  );

  return (
    <section aria-label="Net worth">
      {props.linkToDetail ? (
        <Link href="/net-worth" className="block rounded-lg active:opacity-70">
          {label}
          {figure}
        </Link>
      ) : (
        <>
          {label}
          {figure}
        </>
      )}

      <p className="mt-1.5 h-5 text-[13px]">
        {scrubbed ? (
          <span className="text-text-secondary">{formatDay(scrubbed.date, props.today)}</span>
        ) : props.changeAbsolute !== null ? (
          <>
            <Delta minor={props.changeAbsolute} currency={props.currency} fraction={props.changeFraction} />{' '}
            <span className="text-text-muted">{period}</span>
          </>
        ) : (
          <span className="text-text-muted">No change to show yet</span>
        )}
      </p>

      <div className="mt-5">
        {props.points.length >= 2 ? (
          <TrajectoryChart points={props.points} currency={props.currency} onScrub={setScrubbed} />
        ) : (
          /*
            Short on purpose: this state lasts weeks after connecting an
            investment account, so it sits in the hero without shouting. The
            full explanation is on the Net Worth screen.
          */
          <p className="flex h-28 items-center justify-center rounded-lg border border-dashed border-border px-6 text-center text-[13px] leading-relaxed text-text-muted">
            {props.limitingAccounts.length > 0
              ? `The line starts once ${listAccounts(props.limitingAccounts)} ${
                  props.limitingAccounts.length === 1 ? 'has' : 'have'
                } a second day of history.`
              : 'The line starts after a second day of history.'}
          </p>
        )}
      </div>

      <div className="mt-3">
        <RangeTabs ranges={props.selectableRanges} current={props.range} basePath={props.basePath} />
      </div>
    </section>
  );
}

/** "A", "A and B", "A, B and C" — naming every account, not an arbitrary one. */
export function listAccounts(names: string[]): string {
  if (names.length === 1) return names[0];
  if (names.length === 2) return `${names[0]} and ${names[1]}`;
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}
