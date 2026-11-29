'use client';

import { useCallback, useMemo, useRef, useState } from 'react';
import { format, formatAxis } from '@/lib/money';
import { formatDay } from '@/lib/format';

export interface SeriesPoint {
  date: string;
  /** Minor units, as a string: bigint does not survive serialization. */
  value: string;
}

/*
 * The hand-off draws every line chart in the same 342×150 box with the
 * baseline at 134 and the ceiling at 6, so those are constants rather than
 * props — a chart drawn to slightly different proportions from the one on the
 * next screen is exactly the tell that a design was approximated.
 */
const VB_W = 342;
const VB_H = 150;
const BASE_Y = 134;
const TOP_Y = 6;

const DAY_MS = 86_400_000;
const dayIndex = (date: string) => Math.round(Date.parse(`${date}T00:00:00Z`) / DAY_MS);

/**
 * The trajectory line.
 *
 * No axes, no grid, no legend — the chart is subordinate to the number above
 * it. What it does carry is everything needed to read a value without one:
 * the y extremes at the right edge, month ticks at their true date positions,
 * and a tooltip on hover or keyboard.
 *
 * Time is the x axis, not the point index. Plotted by index, three days the
 * daily job missed vanished: the line ran straight across them and the rest of
 * the chart stretched to fill the space. Here a run of missing days becomes a
 * dotted bridge labelled with how many — Slope says it does not know, rather
 * than drawing a number it never saw.
 *
 * There is no fill under the line. A filled area reads as a quantity and
 * invites the eye to compare areas between periods, which means nothing here;
 * the line alone is the trajectory, which is the whole subject.
 */
export function LineChart({
  points,
  contributions,
  currency,
  today,
  height = 150,
  density = 'compact',
  extremes = false,
  midline = false,
  label,
  className = '',
}: {
  points: SeriesPoint[];
  /**
   * "What you put in": a stepped, dashed line under the value line, so the
   * gap between them reads as market gain rather than deposits.
   */
  contributions?: SeriesPoint[];
  currency: string;
  today: string;
  /** Rendered height in px. 150 on a phone, 260 on a laptop. */
  height?: number;
  /** `compact` labels alternate months; `full` labels every one. */
  density?: 'compact' | 'full';
  /** Label the highest and lowest values at the right edge. */
  extremes?: boolean;
  /** A laptop chart also carries a midpoint rule and label. */
  midline?: boolean;
  label: string;
  className?: string;
}) {
  const svgRef = useRef<SVGSVGElement>(null);
  const [active, setActive] = useState<number | null>(null);

  const geo = useMemo(() => {
    const values = points.map((p) => BigInt(p.value));
    const contribValues = (contributions ?? []).map((p) => BigInt(p.value));
    const all = [...values, ...contribValues];
    if (all.length === 0) return null;

    let min = all[0];
    let max = all[0];
    for (const v of all) {
      if (v < min) min = v;
      if (v > max) max = v;
    }
    const span = max - min;

    const toY = (v: bigint) =>
      span === 0n ? (BASE_Y + TOP_Y) / 2 : BASE_Y - (Number(v - min) / Number(span)) * (BASE_Y - TOP_Y);

    const first = dayIndex(points[0].date);
    const last = dayIndex(points[points.length - 1].date);
    const days = Math.max(last - first, 1);
    const toX = (date: string) => (points.length === 1 ? VB_W / 2 : ((dayIndex(date) - first) / days) * VB_W);

    const coords = points.map((p) => ({ x: toX(p.date), y: toY(BigInt(p.value)) }));

    /*
     * One path per unbroken run, and a separate dotted bridge for each gap.
     * Joining them into a single path would draw a straight line through days
     * Slope has no figure for, which is the one thing this is here to avoid.
     */
    const segments: string[] = [];
    const bridges: { d: string }[] = [];
    let run: string[] = [];
    points.forEach((p, i) => {
      const here = coords[i];
      const gap = i > 0 && dayIndex(p.date) - dayIndex(points[i - 1].date) > 1;
      if (gap) {
        if (run.length > 1) segments.push(run.join(' '));
        const prev = coords[i - 1];
        bridges.push({
          d: `M${prev.x.toFixed(1)} ${prev.y.toFixed(1)} L${here.x.toFixed(1)} ${here.y.toFixed(1)}`,
        });
        run = [`M${here.x.toFixed(1)} ${here.y.toFixed(1)}`];
      } else {
        run.push(`${i === 0 ? 'M' : 'L'}${here.x.toFixed(1)} ${here.y.toFixed(1)}`);
      }
    });
    if (run.length > 1) segments.push(run.join(' '));

    // The contribution line steps: it changes only on the day money went in.
    let stepped = '';
    if (contributions && contributions.length > 0) {
      stepped = `M${toX(contributions[0].date).toFixed(1)} ${toY(BigInt(contributions[0].value)).toFixed(1)}`;
      for (let i = 1; i < contributions.length; i++) {
        const x = toX(contributions[i].date);
        const y = toY(BigInt(contributions[i].value));
        stepped += ` H${x.toFixed(1)} V${y.toFixed(1)}`;
      }
      stepped += ` H${VB_W}`;
    }

    // Month ticks at true date positions, never at even spacing.
    const ticks: { x: number; label: string }[] = [];
    const start = new Date(`${points[0].date}T00:00:00Z`);
    const cursor = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 1));
    const endMs = Date.parse(`${points[points.length - 1].date}T00:00:00Z`);
    while (cursor.getTime() <= endMs) {
      const iso = cursor.toISOString().slice(0, 10);
      ticks.push({
        x: toX(iso),
        label: cursor.toLocaleDateString('en-US', { month: 'short', timeZone: 'UTC' }),
      });
      cursor.setUTCMonth(cursor.getUTCMonth() + 1);
    }

    const contributionEnd =
      contributions && contributions.length > 0
        ? { y: toY(BigInt(contributions[contributions.length - 1].value)), value: BigInt(contributions[contributions.length - 1].value) }
        : null;

    return { coords, segments, bridges, stepped, ticks, min, max, toY, contributionEnd };
  }, [points, contributions]);

  const read = useCallback(
    (clientX: number) => {
      const svg = svgRef.current;
      if (!svg || !geo) return;
      const rect = svg.getBoundingClientRect();
      const x = Math.min(Math.max((clientX - rect.left) / rect.width, 0), 1) * VB_W;
      let best = 0;
      let bestDistance = Infinity;
      geo.coords.forEach((c, i) => {
        const d = Math.abs(c.x - x);
        if (d < bestDistance) {
          bestDistance = d;
          best = i;
        }
      });
      setActive(best);
    },
    [geo],
  );

  const step = useCallback(
    (to: number) => setActive(Math.min(Math.max(to, 0), points.length - 1)),
    [points.length],
  );

  if (!geo || points.length < 2) return null;

  const toTop = (y: number) => (y / VB_H) * height;
  const pct = (x: number) => (x / VB_W) * 100;

  const last = geo.coords[geo.coords.length - 1];
  const cursor = active === null ? null : geo.coords[active];

  /*
   * Every other month on a phone: six labels across 350px collide. Which
   * every-other matters — the first tick is usually within days of the start
   * date and gets dropped for colliding with it, so taking the odd months can
   * leave two labels where the even ones leave three. Pick the alternation
   * that survives, rather than assuming index 0.
   */
  const visible = (t: { x: number }) => pct(t.x) > 8 && pct(t.x) < 92;
  const tickEvery = density === 'full' ? 1 : geo.ticks.length > 4 ? 2 : 1;
  const offset =
    tickEvery === 1
      ? 0
      : [0, 1]
          .map((o) => ({ o, n: geo.ticks.filter((t, i) => i % 2 === o && visible(t)).length }))
          .sort((a, b) => b.n - a.n)[0].o;

  return (
    <figure className={`relative m-0 ${className}`} data-owns-horizontal-drag>
      <svg
        ref={svgRef}
        viewBox={`0 0 ${VB_W} ${VB_H}`}
        preserveAspectRatio="none"
        style={{ height }}
        className="block w-full cursor-crosshair touch-pan-y select-none"
        role="img"
        tabIndex={0}
        aria-label={`${label}, ${formatDay(points[0].date, today)} to ${formatDay(
          points[points.length - 1].date,
          today,
        )}, ${format({ minor: BigInt(points[0].value), currency })} to ${format({
          minor: BigInt(points[points.length - 1].value),
          currency,
        })}. Arrow keys read a day.`}
        onKeyDown={(e) => {
          const from = active ?? points.length - 1;
          if (e.key === 'ArrowLeft') step(from - 1);
          else if (e.key === 'ArrowRight') step(from + 1);
          else if (e.key === 'Home') step(0);
          else if (e.key === 'End') step(points.length - 1);
          else if (e.key === 'Escape') return setActive(null);
          else return;
          e.preventDefault();
        }}
        onBlur={() => setActive(null)}
        onPointerDown={(e) => {
          try {
            e.currentTarget.setPointerCapture(e.pointerId);
          } catch {
            /* capture is an enhancement, not a requirement */
          }
          read(e.clientX);
        }}
        onPointerMove={(e) => {
          if (e.pointerType === 'mouse' || e.buttons > 0) read(e.clientX);
        }}
        onPointerUp={(e) => {
          if (e.pointerType !== 'mouse') setActive(null);
        }}
        onPointerLeave={() => setActive(null)}
      >
        <line x1="0" y1={BASE_Y} x2={VB_W} y2={BASE_Y} stroke="var(--color-chart-baseline)" vectorEffect="non-scaling-stroke" />
        {midline && (
          <line
            x1="0"
            y1={(BASE_Y + TOP_Y) / 2}
            x2={VB_W}
            y2={(BASE_Y + TOP_Y) / 2}
            stroke="var(--color-chart-grid)"
            vectorEffect="non-scaling-stroke"
          />
        )}
        <line
          x1="0"
          y1={TOP_Y}
          x2={VB_W}
          y2={TOP_Y}
          stroke="var(--color-chart-grid)"
          strokeDasharray={midline ? undefined : '1 4'}
          vectorEffect="non-scaling-stroke"
        />

        {geo.stepped && (
          <path
            d={geo.stepped}
            fill="none"
            stroke="var(--color-chart-contribution)"
            strokeWidth="1.25"
            strokeDasharray="2 3"
            vectorEffect="non-scaling-stroke"
          />
        )}

        {geo.bridges.map((b) => (
          <path
            key={b.d}
            d={b.d}
            fill="none"
            stroke="var(--color-chart-gap)"
            strokeWidth="1.25"
            strokeDasharray="1.5 3.5"
            vectorEffect="non-scaling-stroke"
          />
        ))}

        {geo.segments.map((d) => (
          <path
            key={d}
            d={d}
            fill="none"
            stroke="var(--color-accent)"
            strokeWidth="1.75"
            strokeLinejoin="round"
            strokeLinecap="round"
            vectorEffect="non-scaling-stroke"
          />
        ))}

        {cursor && (
          <line
            x1={cursor.x}
            y1="0"
            x2={cursor.x}
            y2={BASE_Y}
            stroke="var(--color-chart-cursor)"
            vectorEffect="non-scaling-stroke"
          />
        )}
      </svg>

      {/*
        Dots and labels are HTML, not SVG. The drawing stretches to its
        container, so a circle drawn inside it becomes an ellipse on a wide
        screen and a 1px label becomes illegible.
      */}
      <span
        aria-hidden
        className="pointer-events-none absolute size-[5px] -translate-x-1/2 -translate-y-1/2 rounded-full bg-accent"
        style={{ left: '100%', top: toTop(last.y) }}
      />
      {cursor && (
        <>
          <span
            aria-hidden
            className="pointer-events-none absolute size-[7px] -translate-x-1/2 -translate-y-1/2 rounded-full border-[1.75px] border-accent bg-bg"
            style={{ left: `${pct(cursor.x)}%`, top: toTop(cursor.y) }}
          />
          <span
            aria-hidden
            className="pointer-events-none absolute -top-1 -translate-x-1/2 whitespace-nowrap rounded-chip bg-control px-[7px] py-[3px] text-meta text-text"
            style={{ left: `${Math.min(Math.max(pct(cursor.x), 14), 86)}%` }}
          >
            <span className="text-text-secondary">{formatDay(points[active!].date, today)}</span>{' '}
            <span data-money>{format({ minor: BigInt(points[active!].value), currency }, { compactCents: true })}</span>
          </span>
        </>
      )}

      {/*
        The contribution line is the only thing on the chart that needs saying
        in words: without it the dashed line is just a second trend, and the
        gap between the two — which is the entire point — reads as noise.
      */}
      {geo.contributionEnd && (() => {
        const y = toTop(geo.contributionEnd.y);
        const defaultTop = y - 14;
        const topExtremeBottom = 16;
        const bottomExtremeTop = toTop(BASE_Y) - 12;
        let top = Math.max(0, defaultTop);
        if (extremes) {
          if (defaultTop < topExtremeBottom) {
            top = Math.min(y + 4, bottomExtremeTop - 14);
          } else if (defaultTop + 13 > bottomExtremeTop) {
            top = Math.max(topExtremeBottom, bottomExtremeTop - 14);
          } else if (midline) {
            const midTop = toTop((BASE_Y + TOP_Y) / 2) - 7;
            if (Math.abs(defaultTop - midTop) < 14) {
              top = y + 4 + 13 <= bottomExtremeTop ? y + 4 : midTop - 14;
            }
          }
        }
        return (
          <span
            aria-hidden
            className="pointer-events-none absolute right-0 rounded bg-bg/85 px-1 text-[10px] text-text-muted"
            data-money
            style={{ top }}
          >
            put in {formatAxis({ minor: geo.contributionEnd.value, currency })}
          </span>
        );
      })()}

      {extremes && (
        <>
          <span aria-hidden className="pointer-events-none absolute right-0 top-0 rounded bg-bg/85 px-1 text-[10px] text-text-muted" data-money>
            {formatAxis({ minor: geo.max, currency })}
          </span>
          {midline && (
            <span
              aria-hidden
              className="pointer-events-none absolute right-0 rounded bg-bg/85 px-1 text-[10px] text-text-disabled"
              data-money
              style={{ top: toTop((BASE_Y + TOP_Y) / 2) - 7 }}
            >
              {formatAxis({ minor: (geo.min + geo.max) / 2n, currency })}
            </span>
          )}
          <span
            aria-hidden
            className="absolute right-0 text-[10px] text-text-muted"
            data-money
            style={{ top: toTop(BASE_Y) - 12 }}
          >
            {formatAxis({ minor: geo.min, currency })}
          </span>
        </>
      )}

      <figcaption className="relative mt-1.5 h-4 text-meta text-text-muted">
        <span className="absolute left-0">{formatDay(points[0].date, today)}</span>
        {geo.ticks.map((t, i) =>
          i % tickEvery === offset && visible(t) ? (
            <span key={t.x} className="absolute -translate-x-1/2" style={{ left: `${pct(t.x)}%` }}>
              {t.label}
            </span>
          ) : null,
        )}
        <span className="absolute right-0 text-text-secondary">
          {formatDay(points[points.length - 1].date, today)}
        </span>
      </figcaption>
    </figure>
  );
}
