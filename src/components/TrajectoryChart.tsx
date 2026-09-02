'use client';

import { useCallback, useMemo, useRef, useState } from 'react';
import { format } from '@/lib/money';

export interface ChartPoint {
  date: string;
  /** Minor units, as a string because bigint does not survive serialization. */
  value: string;
}

const WIDTH = 320;
const HEIGHT = 96;
const PAD_Y = 6;

/**
 * The trajectory line (spec §21).
 *
 * No axes, no grid, no legend, no tick labels — the chart is subordinate to
 * the number above it. Touching it reveals the date and value at that point,
 * which is the only labelling it needs.
 *
 * Drawn in a fixed viewBox and scaled by CSS, so the geometry is resolution
 * independent and there is no resize observer to get wrong.
 */
export function TrajectoryChart({
  points,
  currency,
  onScrub,
}: {
  points: ChartPoint[];
  currency: string;
  onScrub?: (point: ChartPoint | null) => void;
}) {
  const svgRef = useRef<SVGSVGElement>(null);
  const [activeIndex, setActiveIndex] = useState<number | null>(null);

  const geometry = useMemo(() => {
    const values = points.map((p) => BigInt(p.value));
    const min = values.reduce((a, b) => (b < a ? b : a), values[0] ?? 0n);
    const max = values.reduce((a, b) => (b > a ? b : a), values[0] ?? 0n);

    // A flat line sits in the middle rather than collapsing to an edge, and a
    // zero-height range must not divide by zero.
    const span = max - min;
    const toY = (value: bigint) => {
      if (span === 0n) return HEIGHT / 2;
      const t = Number(value - min) / Number(span);
      return HEIGHT - PAD_Y - t * (HEIGHT - PAD_Y * 2);
    };
    const toX = (index: number) =>
      points.length === 1 ? WIDTH / 2 : (index / (points.length - 1)) * WIDTH;

    return {
      coords: points.map((p, i) => ({ x: toX(i), y: toY(BigInt(p.value)) })),
      toX,
    };
  }, [points]);

  const path = useMemo(() => {
    if (geometry.coords.length === 0) return '';
    return geometry.coords
      .map((c, i) => `${i === 0 ? 'M' : 'L'}${c.x.toFixed(2)},${c.y.toFixed(2)}`)
      .join(' ');
  }, [geometry]);

  const handlePointer = useCallback(
    (clientX: number) => {
      const svg = svgRef.current;
      if (!svg || points.length === 0) return;

      const rect = svg.getBoundingClientRect();
      const ratio = Math.min(Math.max((clientX - rect.left) / rect.width, 0), 1);
      const index = Math.round(ratio * (points.length - 1));

      setActiveIndex(index);
      onScrub?.(points[index] ?? null);
    },
    [points, onScrub],
  );

  const clear = useCallback(() => {
    setActiveIndex(null);
    onScrub?.(null);
  }, [onScrub]);

  if (points.length === 0) return null;

  const active = activeIndex === null ? null : geometry.coords[activeIndex];

  return (
    <svg
      ref={svgRef}
      viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
      preserveAspectRatio="none"
      className="h-24 w-full touch-none select-none"
      role="img"
      aria-label={`Net worth trajectory, ${points.length} points, ending at ${format({
        minor: BigInt(points[points.length - 1].value),
        currency,
      })}`}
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
        if (e.buttons > 0 || e.pointerType === 'touch') handlePointer(e.clientX);
      }}
      onPointerUp={clear}
      onPointerCancel={clear}
      onPointerLeave={clear}
    >
      {points.length === 1 ? (
        <circle
          cx={geometry.coords[0].x}
          cy={geometry.coords[0].y}
          r="3.5"
          fill="var(--color-brand)"
        />
      ) : (
        <path
          d={path}
          fill="none"
          stroke="var(--color-brand)"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          vectorEffect="non-scaling-stroke"
        />
      )}

      {active && (
        <g>
          <line
            x1={active.x}
            y1={0}
            x2={active.x}
            y2={HEIGHT}
            stroke="var(--color-border)"
            strokeWidth="1"
            vectorEffect="non-scaling-stroke"
          />
          <circle cx={active.x} cy={active.y} r="3.5" fill="var(--color-brand)" />
        </g>
      )}
    </svg>
  );
}
