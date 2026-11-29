import { formatDay } from '@/lib/format';
import type { FinancialDate } from '@/lib/dates';

export interface Renewal {
  key: string;
  merchant: string;
  date: FinancialDate;
  /** Something about this one needs attention — a price that moved. */
  attention?: boolean;
}

const DAY_MS = 86_400_000;
const days = (from: string, to: string) =>
  Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS);

/**
 * What is about to charge, on a line from today to the horizon.
 *
 * Positions are true date positions, like every other time axis here, so two
 * renewals three days apart sit three days apart. Labels are dropped where
 * they would collide rather than overprinted — the dot still marks the day,
 * and the list below names every one of them.
 */
export function RenewalTimeline({
  today,
  horizon,
  renewals,
  showMonthMarks = false,
}: {
  today: FinancialDate;
  /** How many days forward the line covers. */
  horizon: number;
  renewals: Renewal[];
  /** Laptop only: a rule at each month boundary in the window. */
  showMonthMarks?: boolean;
}) {
  const within = renewals
    .filter((r) => days(today, r.date) >= 0 && days(today, r.date) <= horizon)
    .sort((a, b) => a.date.localeCompare(b.date));
  if (within.length === 0) return null;

  const at = (date: string) => (days(today, date) / horizon) * 100;

  // Month boundaries inside the window, for the laptop's vertical rules.
  const marks: { key: string; pct: number; label: string }[] = [];
  if (showMonthMarks) {
    const start = new Date(`${today}T00:00:00Z`);
    const cursor = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 1));
    while (days(today, cursor.toISOString().slice(0, 10)) <= horizon) {
      const iso = cursor.toISOString().slice(0, 10);
      marks.push({ key: iso, pct: at(iso), label: formatDay(iso, iso) });
      cursor.setUTCMonth(cursor.getUTCMonth() + 1);
    }
  }

  /*
   * A label is dropped when the previous one is within 11% of the line, which
   * at these widths is where two names begin to touch. The spec draws every
   * one because its example data happens not to collide.
   */
  const labelled = within.reduce<{ key: string; merchant: string; date: FinancialDate; attention?: boolean; pct: number; show: boolean }[]>(
    (acc, r) => {
      const pct = at(r.date);
      const previous = acc.filter((p) => p.show).at(-1);
      acc.push({ ...r, pct, show: pct - (previous?.pct ?? -100) > 11 });
      return acc;
    },
    [],
  );

  const height = showMonthMarks ? 64 : 40;

  return (
    <div
      role="img"
      aria-label={`Upcoming renewals: ${within.map((r) => `${r.merchant} ${formatDay(r.date, today)}`).join(', ')}`}
      className="relative mt-2.5"
      style={{ height }}
    >
      <span aria-hidden className="absolute inset-x-0 top-[7px] h-px bg-chart-baseline" />

      {marks.map((mark) => (
        <span key={mark.key}>
          <span aria-hidden className="absolute top-0 w-px bg-chart-grid-strong" style={{ left: `${mark.pct}%`, bottom: 20 }} />
          <span
            aria-hidden
            className="absolute -translate-x-1/2 text-meta text-text-disabled"
            style={{ left: `${mark.pct}%`, top: 30 }}
          >
            {mark.label}
          </span>
        </span>
      ))}

      <span aria-hidden className="absolute left-0 top-1 size-[7px] rounded-full bg-text" />
      <span aria-hidden className="absolute left-0 text-meta text-text-secondary" style={{ top: showMonthMarks ? 30 : 20 }}>
        Today
      </span>

      {labelled.map((r) => (
        <span key={r.key}>
          <span
            aria-hidden
            className={`absolute top-1 -ml-[3px] size-[7px] rounded-full ${r.attention ? 'bg-warning' : 'bg-accent'}`}
            style={{ left: `${Math.min(r.pct, 100)}%`, marginLeft: r.pct >= 99 ? -7 : -3 }}
          />
          {r.show && (
            <span
              aria-hidden
              className={`absolute -translate-x-1/2 whitespace-nowrap text-meta ${
                r.attention ? 'text-warning' : 'text-text-muted'
              }`}
              style={{ left: `${Math.min(Math.max(r.pct, 6), 94)}%`, top: showMonthMarks ? 46 : 20 }}
            >
              {showMonthMarks ? `${r.merchant} ${Number(r.date.slice(8))}` : formatDay(r.date, today)}
            </span>
          )}
        </span>
      ))}
    </div>
  );
}
