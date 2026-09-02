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
    <section className="rounded-xl border border-border bg-card px-5 py-5">
      <div className="flex items-baseline justify-between">
        <h2 className="text-label uppercase tracking-wider text-text-muted">Income vs spending</h2>
        <span className="text-label text-text-muted">{monthLabel(shown.month)}</span>
      </div>

      <div className="mt-3 grid grid-cols-3 gap-x-3">
        <Figure label="Income" value={format(money(shown.income))} tone="text-text" />
        <Figure label="Spent" value={format(money(shown.spending))} tone="text-text" />
        <Figure
          label="Net"
          value={`${net < 0n ? '−' : '+'}${format({ minor: net < 0n ? -net : net, currency })}`}
          tone={net < 0n ? 'text-negative' : 'text-positive'}
        />
      </div>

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
              onClick={() => setSelected(i)}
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

      <p className="mt-4 flex items-center gap-4 text-label text-text-muted">
        <span className="flex items-center gap-1.5">
          <span className="h-2 w-2 rounded-[2px] bg-brand" aria-hidden />
          Income
        </span>
        <span className="flex items-center gap-1.5">
          <span className="h-2 w-2 rounded-[2px] bg-text-muted" aria-hidden />
          Spent
        </span>
        {ordered.some((m) => !m.complete) && <span>Faded months are partial.</span>}
        {ordered.length > 6 && <span>Scroll back for {ordered.length - 6} more.</span>}
      </p>
    </section>
  );
}

function Figure({ label, value, tone }: { label: string; value: string; tone: string }) {
  return (
    <div>
      <p className="text-label text-text-muted">{label}</p>
      <p data-money className={`mt-0.5 text-body tabular-nums ${tone}`}>
        {value}
      </p>
    </div>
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
