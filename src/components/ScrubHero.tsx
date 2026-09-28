'use client';

import { useState } from 'react';
import Link from 'next/link';
import { TrajectoryChart, type ChartPoint } from './TrajectoryChart';
import { format } from '@/lib/money';
import { formatDay } from '@/lib/format';

/**
 * A headline figure with the chart that explains it.
 *
 * Scrubbing replaces the figure with the value on that day and the line under
 * it with the date — the chart has no axes, so this is how a past value is
 * read. Letting go restores the present.
 *
 * Not a card. The headline is the screen's subject; a box would make it one
 * widget among several.
 */
export function ScrubHero({
  label,
  valueMinor,
  currency,
  today,
  change,
  points,
  empty,
  footer,
  href,
}: {
  /** The heading, already a link where it should be one. */
  label: React.ReactNode;
  valueMinor: string;
  currency: string;
  today: string;
  /** The line under the figure when nothing is being scrubbed. */
  change: React.ReactNode;
  points: ChartPoint[];
  /** Shown in place of the chart when there are fewer than two points. */
  empty: React.ReactNode;
  /** Range selector, usually. */
  footer?: React.ReactNode;
  /** Makes the heading and figure one tap target to a detail screen. */
  href?: string;
}) {
  const [scrubbed, setScrubbed] = useState<ChartPoint | null>(null);
  const shown = scrubbed ? scrubbed.value : valueMinor;
  const figure = (
    <p data-money className="mt-1 text-hero font-semibold tracking-tight text-text">
      {format({ minor: BigInt(shown), currency }, { compactCents: true })}
    </p>
  );

  return (
    <section>
      {href ? (
        <Link href={href} className="block rounded-lg transition-opacity active:opacity-70">
          {label}
          {figure}
        </Link>
      ) : (
        <>
          {label}
          {figure}
        </>
      )}
      <p className="mt-1.5 min-h-5 text-[13px]">
        {scrubbed ? <span className="text-text-secondary">{formatDay(scrubbed.date, today)}</span> : change}
      </p>

      <div className="mt-5">
        {points.length >= 2 ? (
          <TrajectoryChart points={points} currency={currency} onScrub={setScrubbed} />
        ) : (
          <p className="flex h-28 items-center justify-center rounded-lg border border-dashed border-border px-6 text-center text-[13px] leading-relaxed text-text-muted">
            {empty}
          </p>
        )}
      </div>

      {footer && <div className="mt-3">{footer}</div>}
    </section>
  );
}

/** The small heading above a hero figure, optionally with a chevron. */
export function HeroLabel({ children, chevron = false }: { children: React.ReactNode; chevron?: boolean }) {
  return (
    <span className="inline-flex items-center gap-1 text-[13px] font-medium text-text-secondary">
      {children}
      {chevron && (
        <svg width="14" height="14" viewBox="0 0 20 20" fill="none" aria-hidden className="text-text-muted">
          <path d="M8 5l5 5-5 5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      )}
    </span>
  );
}
