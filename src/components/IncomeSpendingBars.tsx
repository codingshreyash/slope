'use client';

import { useEffect, useRef, useState } from 'react';
import { format, type Money } from '@/lib/money';

export interface MonthBar {
  month: string; // 'YYYY-MM'
  income: string; // minor units
  spending: string;
  net: string;
  complete: boolean;
}

/**
 * Income against spending, one pair of bars a month.
 *
 * Both bars share a scale, so their heights are comparable to each other and
 * across months — the whole point is seeing the gap, and two independently
 * scaled bars would show a gap that is not there.
 *
 * No axis, grid or legend (spec §20). Month names are the one label kept:
 * without them the bars cannot be located in time, which is different from
 * decoration. They are written in full — "Sep", not "S", because June, July
 * and January share an initial and a chart nobody can read is not minimal, it
 * is broken. Exact figures appear on selection rather than crowding the chart,
 * the same bargain the net-worth scrubber makes.
 *
 * Six months are in view at once, whatever the history holds. Six is the
 * span the rest of Cash Flow already reasons in — it is what "typical month"
 * is the median of — and it is about as much as a phone can show before the
 * bars stop being comparable by eye. Older months are not discarded, only
 * scrolled to; the row opens on the present.
 *
 * A month Slope holds only part of is drawn faded and never silently compared:
 * a June that starts on the 8th is a short month, not a frugal one.
 */
export function IncomeSpendingBars({
  months,
  currency,
}: {
  months: MonthBar[];
  currency: string;
}) {
  const [selected, setSelected] = useState<number | null>(null);
  const scroller = useRef<HTMLDivElement>(null);

  // Open on the present. Scrolling starts at the oldest month otherwise, which
  // is the least interesting end of a two-year row.
  useEffect(() => {
    const node = scroller.current;
    if (node) node.scrollLeft = node.scrollWidth;
  }, [months.length]);

  /*
   * Sorted here rather than trusted from the caller. The cash-flow view hands
   * history back newest-first, which drew the bars running backwards through
   * time — a chart that reads right to left is not a chart, and nothing about
   * it looks wrong until you read the labels.
   */
  const ordered = [...months].sort((a, b) => a.month.localeCompare(b.month));

  if (ordered.length < 2) return null;

  const peak = ordered.reduce((max, m) => {
    const local = BigInt(m.income) > BigInt(m.spending) ? BigInt(m.income) : BigInt(m.spending);
    return local > max ? local : max;
  }, 1n);

  // The newest month is the one being lived in, so it is the default.
  const shown = ordered[selected ?? ordered.length - 1];
  const money = (minor: string): Money => ({ minor: BigInt(minor), currency });
  const net = BigInt(shown.net);

  const height = (minor: string) => {
    const value = BigInt(minor);
    if (value <= 0n) return 0;
    // Percent of the tallest bar, with a floor so a small month is still seen.
    return Math.max(Number((value * 100n) / peak), 1.5);
  };

  return (
    <section>
      {/*
        Until a month is tapped, the caption names the chart rather than
        repeating this month's figures, which the screen already leads with.
      */}
      <p className="flex min-h-5 flex-wrap items-baseline gap-x-2 text-[13px]">
        {selected === null ? (
          <span className="font-medium text-text-secondary">By month</span>
        ) : (
          <>
            <span className="font-medium text-text-secondary">{monthLabel(shown.month)}</span>
            <span data-money className="text-text-muted">
              {format(money(shown.income), { compactCents: true })} in · {format(money(shown.spending), { compactCents: true })} spent ·{' '}
              <span className={net < 0n ? 'text-negative' : 'text-text-secondary'}>
                {format({ minor: net, currency }, { compactCents: true, signed: true })}
              </span>
              {!shown.complete && ' so far'}
            </span>
          </>
        )}
      </p>

      <div
        ref={scroller}
        className="-mx-1 mt-5 flex snap-x gap-1.5 overflow-x-auto px-1 pb-1"
      >
        {ordered.map((m, i) => {
          const active = (selected ?? ordered.length - 1) === i;
          /*
           * One opacity, chosen once. Emitting both `opacity-40` and
           * `opacity-70` left the cascade to pick, so partial months did not
           * reliably look partial.
           */
          const opacity = !m.complete ? 'opacity-40' : active ? 'opacity-100' : 'opacity-70';
          return (
            <button
              key={m.month}
              type="button"
              onClick={() => setSelected(selected === i ? null : i)}
              aria-label={`${monthLabel(m.month)}: income ${format(money(m.income))}, spent ${format(money(m.spending))}`}
              aria-pressed={active}
              className="group flex h-28 shrink-0 grow-0 basis-[calc((100%-5*0.375rem)/6)] snap-end flex-col justify-end gap-1.5"
            >
              <span className="flex h-full items-end justify-center gap-[3px]">
                <span
                  style={{ height: `${height(m.income)}%` }}
                  className={`w-full max-w-3 rounded-[2px] bg-brand transition-opacity ${opacity}`}
                />
                <span
                  style={{ height: `${height(m.spending)}%` }}
                  className={`w-full max-w-3 rounded-[2px] bg-text-muted transition-opacity ${opacity}`}
                />
              </span>
              <span
                className={`text-center text-[0.6875rem] leading-none tracking-tight ${
                  active ? 'text-text-secondary' : 'text-text-muted'
                }`}
              >
                {monthShort(m.month)}
              </span>
            </button>
          );
        })}
      </div>

      <p className="mt-3 flex items-center gap-4 text-[13px] text-text-muted">
        <span className="flex items-center gap-1.5">
          <span className="h-2 w-2 rounded-[2px] bg-brand" aria-hidden />
          Income
        </span>
        <span className="flex items-center gap-1.5">
          <span className="h-2 w-2 rounded-[2px] bg-text-muted" aria-hidden />
          Spent
        </span>
      </p>
    </section>
  );
}

/** 'YYYY-MM' formatted in UTC — these are calendar labels, not instants. */
function monthLabel(month: string): string {
  return new Date(`${month}-01T00:00:00Z`).toLocaleDateString('en-US', {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

function monthShort(month: string): string {
  return new Date(`${month}-01T00:00:00Z`).toLocaleDateString('en-US', {
    month: 'short',
    timeZone: 'UTC',
  });
}
