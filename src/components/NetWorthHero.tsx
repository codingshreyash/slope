'use client';

import { useState } from 'react';
import Link from 'next/link';
import { TrajectoryChart, type ChartPoint } from './TrajectoryChart';
import { format } from '@/lib/money';
import type { RangeKey } from '@/lib/networth/series';

/** "Sep 1" — enough to show a two-day window is not a year. */
function shortDate(date: string | null): string {
  if (!date) return '';
  return new Date(`${date}T00:00:00Z`).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  });
}

export interface HeroProps {
  netWorth: string;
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
  trackingSince: string | null;
  /** False when the history is shorter than the range the label names. */
  coversRange: boolean;
  coveredFrom: string | null;
  coveredTo: string | null;
  limitingAccounts: string[];
  /** Where the range selector links. Home and the detail page differ. */
  basePath: string;
  /** Home wraps the number in a link to the detail page; the detail page does not. */
  linkToDetail?: boolean;
}

/**
 * The net-worth hero (spec §5).
 *
 * Scrubbing the chart replaces the headline number with the value at that
 * point — the chart has no axes or labels, so this is how a past value is
 * read.
 *
 * The change is shown only when the period actually contains two observations.
 * With one, there is no change to report, and printing "0.00%" would be a
 * statement about a yesterday Slope never saw.
 */
export function NetWorthHero(props: HeroProps) {
  const [scrubbed, setScrubbed] = useState<ChartPoint | null>(null);

  const displayed = scrubbed
    ? format({ minor: BigInt(scrubbed.value), currency: props.currency })
    : props.netWorth;

  const changed = props.changeAbsolute !== null;
  const rising = changed && BigInt(props.changeAbsolute as string) >= 0n;

  const heading = (
    <p data-money className="mt-2 text-hero font-semibold tracking-tight text-text">
      {displayed}
    </p>
  );

  return (
    <section className="rounded-xl border border-border bg-card px-5 py-6">
      <h2 className="text-label uppercase tracking-wider text-text-muted">Net worth</h2>

      {props.linkToDetail && !scrubbed ? (
        <Link href="/net-worth" className="block">
          {heading}
        </Link>
      ) : (
        heading
      )}

      {scrubbed ? (
        <p className="mt-2 text-label text-text-muted">{formatDate(scrubbed.date)}</p>
      ) : changed ? (
        <p className="mt-2 text-label">
          {/*
            Direction is information here, so it is coloured — unlike the net
            worth figure itself, which stays white (spec §20).
          */}
          <span className={rising ? 'text-positive' : 'text-negative'} data-money>
            {rising ? '+' : '−'}
            {format({
              minor:
                BigInt(props.changeAbsolute as string) < 0n
                  ? -BigInt(props.changeAbsolute as string)
                  : BigInt(props.changeAbsolute as string),
              currency: props.currency,
            })}
            {/*
              The sign is repeated inside the bracket. One leading minus in
              front of the amount reads as though it governs only the amount,
              leaving "−$994.56 (0.6%)" to suggest the percentage went the
              other way.
            */}
            {props.changeFraction !== null &&
              ` (${rising ? '+' : '−'}${(Math.abs(props.changeFraction) * 100).toFixed(1)}%)`}
          </span>{' '}
          <span className="text-text-muted">
            {/*
              Under about a month, the dates say more than the range's name.
              "all time" over three days is technically true and tells the
              reader nothing about what they are looking at.
            */}
            {props.spanDays < 35 || !props.coversRange
              ? `${shortDate(props.coveredFrom)}–${shortDate(props.coveredTo)}`
              : props.range === 'ALL'
                ? 'all time'
                : props.range}
          </span>
        </p>
      ) : (
        <p className="mt-2 text-label text-text-muted">No change to show yet</p>
      )}

      <div className="mt-4">
        {props.points.length >= 2 ? (
          <TrajectoryChart
            points={props.points}
            currency={props.currency}
            onScrub={setScrubbed}
          />
        ) : (
          /*
            Kept short: this state persists for weeks after connecting an
            investment account, so it has to sit in a hero without shouting.
            The full explanation lives on the Net Worth screen.
          */
          <p className="flex h-24 items-center rounded-lg border border-dashed border-border px-4 text-label leading-relaxed text-text-muted">
            {props.limitingAccounts.length > 0
              ? `Not enough history yet — ${listAccounts(props.limitingAccounts)} ${
                  props.limitingAccounts.length === 1 ? 'has' : 'have'
                } no history before ${props.trackingSince ?? 'now'}.`
              : 'Not enough history to draw a line yet.'}
          </p>
        )}
      </div>

      {props.selectableRanges.length > 1 && (
      <nav className="mt-4 flex gap-1" aria-label="Time range">
        {props.selectableRanges.map((key) => (
          <Link
            key={key}
            href={`${props.basePath}?range=${key}`}
            aria-current={key === props.range ? 'page' : undefined}
            className={`flex-1 rounded-md px-2 py-1.5 text-center text-label font-medium transition-colors ${
              key === props.range
                ? 'bg-card-active text-text'
                : 'text-text-muted active:text-text-secondary'
            }`}
          >
            {key}
          </Link>
        ))}
      </nav>
      )}

      {props.trackingSince && (
        <p className="mt-3 text-label text-text-muted">
          Tracking since {props.trackingSince}
          {props.rangesFrom && ` · time ranges from ${props.rangesFrom}`}
        </p>
      )}
    </section>
  );
}

/** "A", "A and B", "A, B and C" — naming every account, not an arbitrary one. */
function listAccounts(names: string[]): string {
  if (names.length === 1) return names[0];
  if (names.length === 2) return `${names[0]} and ${names[1]}`;
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

function formatDate(date: string): string {
  return new Date(`${date}T00:00:00Z`).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC',
  });
}
