'use client';

import { useId, useState } from 'react';
import { format } from '@/lib/money';
import { formatMonthYear } from '@/lib/format';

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
 * Completed months are drawn at 60% so the month in progress is obviously the
 * one still moving, and the part of this month that has not happened yet sits
 * above the spending bar as a hatch rather than as solid ink.
 *
 * Month names are the one label kept: without them the bars cannot be located
 * in time, which is different from decoration. They are written in full —
 * "Sep", not "S", because June, July and January share an initial and a chart
 * nobody can read is not minimal, it is broken.
 *
 * A month Slope holds only part of is never silently compared: a June that
 * starts on the 8th is a short month, not a frugal one, so an incomplete past
 * month is drawn hollow and left out of the typical line above.
 */
export function MonthBars({
  months,
  currency,
  typical,
  projectedRemainder,
  currentMonth,
  count = 6,
  width = 350,
  height = 130,
  barWidth = 12,
}: {
  months: MonthBar[];
  currency: string;
  /** Typical month-end spending in minor units, or null when unearned. */
  typical: string | null;
  /** Still to come this month, in minor units. */
  projectedRemainder: string | null;
  currentMonth: string;
  count?: number;
  width?: number;
  height?: number;
  barWidth?: number;
}) {
  const [selected, setSelected] = useState<string | null>(null);
  const gradId = useId();
  const inGradId = `${gradId}-in`;
  const outGradId = `${gradId}-out`;

  /*
   * Sorted here rather than trusted from the caller. The cash-flow view hands
   * history back newest-first, which drew the bars running backwards through
   * time — a chart that reads right to left is not a chart, and nothing about
   * it looks wrong until you read the labels.
   */
  const shown = [...months].sort((a, b) => a.month.localeCompare(b.month)).slice(-count);
  if (shown.length === 0) return null;

  const BASE_Y = height - 22;
  const TOP_Y = 4;
  const remainder = projectedRemainder ? BigInt(projectedRemainder) : 0n;

  const peak = shown.reduce((max, m) => {
    const projected = m.month === currentMonth ? BigInt(m.spending) + remainder : BigInt(m.spending);
    const local = [BigInt(m.income), projected].reduce((a, b) => (b > a ? b : a));
    return local > max ? local : max;
  }, 1n);

  const scale = (v: bigint) => (Number(v) / Number(peak)) * (BASE_Y - TOP_Y);
  const pitch = width / shown.length;
  const groupWidth = barWidth * 2 + 3;
  const typicalY = typical ? BASE_Y - scale(BigInt(typical)) : null;

  const lastMonth = shown[shown.length - 1];
  const lastTop =
    BASE_Y -
    Math.max(
      scale(BigInt(lastMonth.income)),
      scale(BigInt(lastMonth.spending)) + (lastMonth.month === currentMonth ? scale(remainder) : 0),
    );
  const typicalOnLeft = typicalY !== null && lastTop <= typicalY + 2;

  const activeIndex = selected ? shown.findIndex((m) => m.month === selected) : -1;
  const active = activeIndex >= 0 ? shown[activeIndex] : null;
  const activePct = activeIndex >= 0 ? ((activeIndex * pitch + pitch / 2) / width) * 100 : 50;

  return (
    <figure className="relative m-0">
      <svg
        viewBox={`0 0 ${width} ${height}`}
        preserveAspectRatio="none"
        className="block w-full select-none"
        style={{ height }}
        role="img"
        aria-label={`Income and spending for the last ${shown.length} months, ${formatMonthYear(
          `${shown[0].month}-01`,
        )} to ${formatMonthYear(`${shown[shown.length - 1].month}-01`)}`}
      >
        <defs>
          <linearGradient id={inGradId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--color-positive)" stopOpacity="1" />
            <stop offset="100%" stopColor="var(--color-positive)" stopOpacity="0.6" />
          </linearGradient>
          <linearGradient id={outGradId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--color-text)" stopOpacity="0.95" />
            <stop offset="100%" stopColor="var(--color-text)" stopOpacity="0.5" />
          </linearGradient>
        </defs>
        <line x1="0" y1={BASE_Y} x2={width} y2={BASE_Y} stroke="var(--color-chart-baseline)" vectorEffect="non-scaling-stroke" />
        {typicalY !== null && (
          <line
            x1="0"
            y1={typicalY}
            x2={width}
            y2={typicalY}
            stroke="var(--color-chart-grid-strong)"
            strokeDasharray="1 4"
            vectorEffect="non-scaling-stroke"
          />
        )}

        {shown.map((m, i) => {
          const x = i * pitch + (pitch - groupWidth) / 2;
          const isCurrent = m.month === currentMonth;
          const isSelected = selected === m.month;
          const incomeH = scale(BigInt(m.income));
          const spendH = scale(BigInt(m.spending));
          const projH = isCurrent ? scale(remainder) : 0;
          const groupOpacity = selected
            ? isSelected
              ? 1
              : 0.45
            : isCurrent || !m.complete
              ? 1
              : 0.65;
          return (
            <g key={m.month} opacity={groupOpacity}>
              <rect
                x={x}
                y={BASE_Y - incomeH}
                width={barWidth}
                height={Math.max(incomeH, 1)}
                rx="4"
                fill={`url(#${inGradId})`}
                fillOpacity={m.complete || isCurrent ? 1 : 0.35}
              />
              <rect
                x={x + barWidth + 3}
                y={BASE_Y - spendH}
                width={barWidth}
                height={Math.max(spendH, 1)}
                rx="4"
                fill={`url(#${outGradId})`}
                fillOpacity={m.complete || isCurrent ? 1 : 0.35}
              />
              {projH > 0 && (
                <rect
                  x={x + barWidth + 3}
                  y={BASE_Y - spendH - projH}
                  width={barWidth}
                  height={projH}
                  rx="4"
                  fill="rgba(245,245,247,0.22)"
                />
              )}
              {/* A full-height hit area, so a short bar is still tappable. */}
              <rect
                x={i * pitch}
                y={0}
                width={pitch}
                height={height}
                fill="transparent"
                className="cursor-pointer"
                onPointerEnter={() => setSelected(m.month)}
                onPointerLeave={() => setSelected(null)}
                onPointerCancel={() => setSelected(null)}
                onClick={() => setSelected((s) => (s === m.month ? null : m.month))}
              />
            </g>
          );
        })}

        <g fontSize="11" fill="var(--color-text-muted)" textAnchor="middle">
          {shown.map((m, i) => (
            <text
              key={m.month}
              x={i * pitch + pitch / 2}
              y={height - 5}
              fill={
                selected === m.month || m.month === currentMonth
                  ? 'var(--color-text)'
                  : undefined
              }
            >
              {monthLabel(m.month)}
            </text>
          ))}
        </g>
      </svg>

      {typicalY !== null && typical !== null && (
        <span
          aria-hidden
          className={`pointer-events-none absolute rounded bg-bg/90 px-1.5 text-[10px] text-text-muted ${
            typicalOnLeft ? 'left-0' : 'right-0'
          }`}
          style={{ top: typicalY >= 16 ? typicalY - 15 : typicalY + 3 }}
        >
          typical {format({ minor: BigInt(typical), currency }, { compactCents: true })}
        </span>
      )}

      {/*
        Exact figures on hover rather than crowding the chart, the same bargain
        the trajectory line makes with its tooltip.
      */}
      {active && (() => {
        const net = BigInt(active.net);
        return (
          <span
            className="pointer-events-none absolute top-0 z-10 -translate-x-1/2 whitespace-nowrap rounded-chip border border-hairline bg-control px-2 py-1 text-meta text-text"
            style={{ left: `${Math.min(Math.max(activePct, 22), 78)}%` }}
          >
            <span className="text-text-secondary">{formatMonthYear(`${active.month}-01`)}</span>{' '}
            <span data-money className="text-positive">
              {format({ minor: BigInt(active.income), currency }, { compactCents: true })}
            </span>{' '}
            in ·{' '}
            <span data-money>{format({ minor: BigInt(active.spending), currency }, { compactCents: true })}</span> out ·{' '}
            <span data-money className={net >= 0n ? 'text-positive' : 'text-negative'}>
              {format({ minor: net, currency }, { compactCents: true, signed: true })}
            </span>
            {!active.complete && active.month !== currentMonth && (
              <span className="text-text-muted"> · partial</span>
            )}
          </span>
        );
      })()}
    </figure>
  );
}

function monthLabel(month: string): string {
  return new Date(`${month}-01T00:00:00Z`).toLocaleDateString('en-US', { month: 'short', timeZone: 'UTC' });
}
