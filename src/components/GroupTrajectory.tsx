'use client';

import { useState } from 'react';
import { TrajectoryChart, type ChartPoint } from './TrajectoryChart';
import { format } from '@/lib/money';

/**
 * A trajectory for one section of net worth.
 *
 * Cash can be reconstructed from transactions and so has months of history,
 * while investments have only what Slope has observed. Charting a section on
 * its own is honest as long as it is labelled as that section — it is the
 * combined net-worth line that has to wait for every account.
 */
export function GroupTrajectory({
  label,
  points,
  currency,
}: {
  label: string;
  points: ChartPoint[];
  currency: string;
}) {
  const [scrubbed, setScrubbed] = useState<ChartPoint | null>(null);
  if (points.length < 2) return null;

  return (
    <div className="border-b border-border px-5 pb-4 pt-1">
      <p className="flex items-baseline justify-between text-label text-text-muted">
        <span>{label} trajectory</span>
        {scrubbed && (
          <span data-money className="text-text-secondary">
            {format({ minor: BigInt(scrubbed.value), currency })} ·{' '}
            {new Date(`${scrubbed.date}T00:00:00Z`).toLocaleDateString('en-US', {
              month: 'short',
              day: 'numeric',
              timeZone: 'UTC',
            })}
          </span>
        )}
      </p>
      <TrajectoryChart points={points} currency={currency} onScrub={setScrubbed} />
    </div>
  );
}
