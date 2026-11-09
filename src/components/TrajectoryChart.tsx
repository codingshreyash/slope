'use client';

import { useCallback, useMemo, useRef, useState } from 'react';
import { format } from '@/lib/money';
import { prefersReducedMotion } from '@/lib/motion';

export interface ChartPoint {
  date: string;
  /** Minor units, as a string because bigint does not survive serialization. */
  value: string;
}

const WIDTH = 320;
const PAD_Y = 8;
/** A fill needs somewhere to land, and the line should not sit on the floor. */
const PAD_BOTTOM = 10;

const DAY_MS = 86_400_000;
const dayIndex = (date: string) => Math.round(Date.parse(`${date}T00:00:00Z`) / DAY_MS);

/**
 * The trajectory line (spec §21).
 *
 * No axes, no grid, no legend, no tick labels — the chart is subordinate to
 * the number above it. Touching it reveals the date and value at that point,
 * which is the only labelling it needs.
 *
 * Time is the x axis, not the point index. Plotted by index, three days the
 * daily job missed vanished: the line ran straight across them and the rest
 * of the chart was stretched to fill the space. Here a missing day is a break
 * in the line, because Slope does not know what happened in it.
 *
 * The faint horizontal rule is the period's opening value, so whether the line
 * finished above or below where it started reads without any axis.
 *
 * A filled area under the line carries the shape at a glance; the line alone
 * reads as a thin squiggle on a phone, and the fill is what makes a rise look
 * like one from across the room.
 *
 * It is reachable from the keyboard. With no axis and no tick label, pointer
 * scrubbing was the only way to read any value at all, so without this the
 * chart conveyed nothing whatsoever to someone not using a mouse — not even
 * its endpoints. Arrow keys step a day, Home and End jump to the ends, Escape
 * lets go.
 */
export function TrajectoryChart({
  points,
  currency,
  onScrub,
  height = 112,
  label = 'Net worth',
}: {
  points: ChartPoint[];
  currency: string;
  onScrub?: (point: ChartPoint | null) => void;
  /** Drawing units. The rendered height is set in CSS and scales the drawing. */
  height?: number;
  label?: string;
}) {
  const svgRef = useRef<SVGSVGElement>(null);
  const [activeIndex, setActiveIndex] = useState<number | null>(null);
  const HEIGHT = height;

  const geometry = useMemo(() => {
    const values = points.map((p) => BigInt(p.value));
    const min = values.reduce((a, b) => (b < a ? b : a), values[0] ?? 0n);
    const max = values.reduce((a, b) => (b > a ? b : a), values[0] ?? 0n);

    // A flat line sits in the middle rather than collapsing to an edge, and a
    // zero-height range must not divide by zero.
    const span = max - min;
    const floor = HEIGHT - PAD_BOTTOM;
    const toY = (value: bigint) => {
      if (span === 0n) return HEIGHT / 2;
      const t = Number(value - min) / Number(span);
      return floor - t * (floor - PAD_Y);
    };

    const first = points.length > 0 ? dayIndex(points[0].date) : 0;
    const last = points.length > 0 ? dayIndex(points[points.length - 1].date) : 0;
    const days = Math.max(last - first, 1);
    const toX = (date: string) =>
      points.length === 1 ? WIDTH / 2 : ((dayIndex(date) - first) / days) * WIDTH;

    const coords = points.map((p) => ({ x: toX(p.date), y: toY(BigInt(p.value)) }));

    // Start a new segment wherever a day is missing.
    let d = '';
    points.forEach((p, i) => {
      const gap = i > 0 && dayIndex(p.date) - dayIndex(points[i - 1].date) > 1;
      d += `${i === 0 || gap ? 'M' : 'L'}${coords[i].x.toFixed(2)},${coords[i].y.toFixed(2)} `;
    });

    /*
     * The fill closes each unbroken run down to the floor, not the whole
     * series. Closing across a gap would shade days Slope has no figure for,
     * which is the one thing the broken line exists to avoid.
     */
    let area = '';
    let runStart: { x: number; y: number } | null = null;
    points.forEach((p, i) => {
      const gap = i > 0 && dayIndex(p.date) - dayIndex(points[i - 1].date) > 1;
      const here = coords[i];
      if (i === 0 || gap) {
        if (runStart && i > 0) {
          const prev = coords[i - 1];
          area += `L${prev.x.toFixed(2)},${floor.toFixed(2)} L${runStart.x.toFixed(2)},${floor.toFixed(2)} Z `;
        }
        runStart = here;
        area += `M${here.x.toFixed(2)},${here.y.toFixed(2)} `;
      } else {
        area += `L${here.x.toFixed(2)},${here.y.toFixed(2)} `;
      }
    });
    if (runStart && coords.length > 1) {
      const lastPoint = coords[coords.length - 1];
      area += `L${lastPoint.x.toFixed(2)},${floor.toFixed(2)} L${(runStart as { x: number }).x.toFixed(2)},${floor.toFixed(2)} Z`;
    }

    return {
      coords,
      path: d.trim(),
      area: area.trim(),
      baseline: coords[0]?.y ?? HEIGHT / 2,
    };
  }, [points, HEIGHT]);

  const handlePointer = useCallback(
    (clientX: number) => {
      const svg = svgRef.current;
      if (!svg || points.length === 0) return;

      const rect = svg.getBoundingClientRect();
      const x = Math.min(Math.max((clientX - rect.left) / rect.width, 0), 1) * WIDTH;

      // Nearest drawn point in time, so a scrub across a gap lands on a real day.
      let index = 0;
      let best = Infinity;
      for (let i = 0; i < geometry.coords.length; i++) {
        const distance = Math.abs(geometry.coords[i].x - x);
        if (distance < best) {
          best = distance;
          index = i;
        }
      }

      setActiveIndex(index);
      onScrub?.(points[index] ?? null);
    },
    [points, geometry, onScrub],
  );

  const clear = useCallback(() => {
    setActiveIndex(null);
    onScrub?.(null);
  }, [onScrub]);

  /** Move the read-out to a specific day, clamped to the series. */
  const inspect = useCallback(
    (index: number) => {
      const clamped = Math.min(Math.max(index, 0), points.length - 1);
      setActiveIndex(clamped);
      onScrub?.(points[clamped] ?? null);
    },
    [points, onScrub],
  );

  const onKeyDown = useCallback(
    (event: React.KeyboardEvent<SVGSVGElement>) => {
      // Reading starts at the latest day, which is what the headline shows.
      const from = activeIndex ?? points.length - 1;
      switch (event.key) {
        case 'ArrowLeft':
          inspect(from - 1);
          break;
        case 'ArrowRight':
          inspect(from + 1);
          break;
        case 'Home':
          inspect(0);
          break;
        case 'End':
          inspect(points.length - 1);
          break;
        case 'Escape':
          clear();
          return;
        default:
          return;
      }
      // Arrows would otherwise scroll the page out from under the chart.
      event.preventDefault();
    },
    [activeIndex, points.length, inspect, clear],
  );

  if (points.length === 0) return null;

  const active = activeIndex === null ? null : geometry.coords[activeIndex];
  const end = geometry.coords[geometry.coords.length - 1];

  /*
   * The read-out dot slides as the scrub moves. Honoured here rather than
   * left to the stylesheet because the position is set inline, and the global
   * reduced-motion rule only reaches CSS transitions it can see.
   */
  const dot = (c: { x: number; y: number }, emphasis: boolean) => (
    <span
      aria-hidden
      className={`pointer-events-none absolute rounded-full bg-brand ${
        emphasis ? 'size-2.5 ring-2 ring-bg' : 'size-1.5'
      } ${prefersReducedMotion() ? '' : 'transition-[left,top] duration-75'}`}
      style={{
        left: `${(c.x / WIDTH) * 100}%`,
        top: `${(c.y / HEIGHT) * 100}%`,
        transform: 'translate(-50%, -50%)',
      }}
    />
  );

  return (
    <div className="relative" data-owns-horizontal-drag>
    <svg
      ref={svgRef}
      viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
      preserveAspectRatio="none"
      className="block h-28 w-full md:h-44 cursor-crosshair touch-pan-y select-none overflow-visible"
      role="img"
      tabIndex={0}
      aria-label={`${label}, ${points.length} days, from ${format({
        minor: BigInt(points[0].value),
        currency,
      })} on ${points[0].date} to ${format({
        minor: BigInt(points[points.length - 1].value),
        currency,
      })} on ${points[points.length - 1].date}. Use arrow keys to read a day.`}
      onKeyDown={onKeyDown}
      onBlur={clear}
      onPointerDown={(e) => {
        /*
         * Pointer capture keeps the scrub alive when the finger slides off the
         * chart, but it throws for a pointer id the browser does not recognise.
         * An exception here would abort the handler and silently kill the
         * scrub, so capture is best-effort and never load-bearing.
         */
        try {
          e.currentTarget.setPointerCapture(e.pointerId);
        } catch {
          /* capture is an enhancement, not a requirement */
        }
        handlePointer(e.clientX);
      }}
      onPointerMove={(e) => {
        // Mouse hover inspects on desktop; touch inspects while pressed.
        if (e.pointerType === 'mouse' || e.buttons > 0) handlePointer(e.clientX);
      }}
      onPointerUp={(e) => {
        if (e.pointerType !== 'mouse') clear();
      }}
      onPointerCancel={clear}
      onPointerLeave={clear}
    >
      {points.length > 1 && (
        <>
          <defs>
            <linearGradient id="trajectory-fill" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="var(--color-brand)" stopOpacity="0.28" />
              <stop offset="100%" stopColor="var(--color-brand)" stopOpacity="0" />
            </linearGradient>
          </defs>
          <path d={geometry.area} fill="url(#trajectory-fill)" stroke="none" />
        </>
      )}

      {points.length > 1 && (
        <line
          x1={0}
          x2={WIDTH}
          y1={geometry.baseline}
          y2={geometry.baseline}
          stroke="var(--color-border)"
          strokeWidth="1"
          strokeDasharray="2 4"
          vectorEffect="non-scaling-stroke"
        />
      )}

      {points.length > 1 && (
        <path
          d={geometry.path}
          fill="none"
          stroke="var(--color-brand)"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          vectorEffect="non-scaling-stroke"
        />
      )}

      {active && (
        <line
          x1={active.x}
          y1={0}
          x2={active.x}
          y2={HEIGHT}
          stroke="var(--color-text-muted)"
          strokeWidth="1"
          vectorEffect="non-scaling-stroke"
        />
      )}
    </svg>
    {/*
      Dots are HTML, not SVG: the drawing stretches to its container, and a
      circle stretched with it becomes an ellipse on a wide screen.
    */}
    {active ? dot(active, true) : dot(end, points.length === 1)}
    </div>
  );
}
