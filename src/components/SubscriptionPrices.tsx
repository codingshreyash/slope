'use client';

import Link from 'next/link';
import { useState } from 'react';
import { format } from '@/lib/money';

export interface SubscriptionRow {
  id: string;
  merchant: string;
  cadence: string;
  /** Minor units, as strings: bigint does not survive serialization. */
  expectedAmount: string;
  monthly: string;
  currency: string;
  nextExpectedDate: string | null;
  /** "Nov 14", for the laptop's Renews column. */
  renewsOn: string | null;
  /** "in 5 days", only while that is worth saying. */
  renewsIn: string | null;
  /** "up from $15.49 on Sep 7", when the price has moved. */
  priceNote: string | null;
  /** Where the charge is, so a row can be opened. */
  href: string;
  /** "Sapphire Preferred ···9931". */
  account: string | null;
}

/**
 * The subscription total and list, switchable between monthly and yearly.
 *
 * Client-side because the switch is pure arithmetic on figures already on the
 * page — a yearly price is a monthly one times twelve. Sending it to the
 * server would be a round trip to multiply.
 *
 * Yearly multiplies the NORMALISED monthly figure, not the charge: a service
 * billed quarterly shows what a year of it costs, not four times one bill.
 *
 * Both layouts live here rather than in two components, because both are
 * driven by the same switch; splitting them would mean lifting the state into
 * the page and making the whole page a client component to hold it.
 */
export function SubscriptionPrices({
  rows,
  typicalMonth,
  leading,
  phoneTimeline,
  laptopTimeline,
  laptopTimelineCaption,
  explanation,
}: {
  rows: SubscriptionRow[];
  /** Typical month-end spending in minor units, for the share line. */
  typicalMonth: string | null;
  /** Sits left of the period tabs — the back link on a phone. */
  leading?: React.ReactNode;
  phoneTimeline?: React.ReactNode;
  laptopTimeline?: React.ReactNode;
  laptopTimelineCaption?: React.ReactNode;
  explanation?: React.ReactNode;
}) {
  const [yearly, setYearly] = useState(false);
  if (rows.length === 0) return null;

  const currency = rows[0].currency;
  const monthlyTotal = rows.reduce((acc, r) => acc + BigInt(r.monthly), 0n);
  const total = yearly ? monthlyTotal * 12n : monthlyTotal;
  const other = yearly
    ? `${format({ minor: monthlyTotal, currency })} a month`
    : `${format({ minor: monthlyTotal * 12n, currency })} a year`;

  const share =
    typicalMonth && BigInt(typicalMonth) > 0n
      ? `${((Number(monthlyTotal) / Number(BigInt(typicalMonth))) * 100).toFixed(1)}% of a typical month`
      : null;

  const priceOf = (row: SubscriptionRow) =>
    yearly
      ? format({ minor: BigInt(row.monthly) * 12n, currency: row.currency })
      : format({ minor: BigInt(row.expectedAmount), currency: row.currency });

  const tab = (on: boolean) =>
    `flex h-7 items-center rounded-control px-2.5 text-secondary font-medium transition-colors ${
      on ? 'bg-control text-text' : 'text-text-muted hover:text-text-secondary'
    }`;

  const tabs = (
    <div role="tablist" aria-label="Period" className="flex shrink-0 gap-0.5">
      <button type="button" role="tab" aria-selected={!yearly} onClick={() => setYearly(false)} className={tab(!yearly)}>
        Monthly
      </button>
      <button type="button" role="tab" aria-selected={yearly} onClick={() => setYearly(true)} className={tab(yearly)}>
        Yearly
      </button>
    </div>
  );

  const unit = yearly ? '/yr' : '/mo';
  const subtitle = (
    <>
      {rows.length} recurring charge{rows.length === 1 ? '' : 's'} · {other}
      {share && ` · ${share}`}
    </>
  );

  return (
    <>
      {/* ---------------------------------------------------------------- phone */}
      <div className="md:hidden">
        <div className="flex items-center justify-between gap-4 pt-[calc(var(--safe-top)+7px)]">
          {leading}
          <span className="ml-auto">{tabs}</span>
        </div>

        <section className="pt-[22px]">
          <span className="text-body text-text-secondary">Subscriptions</span>
          <h1 data-money className="mt-1 text-hero font-semibold tracking-[-0.03em]">
            {format({ minor: total, currency })}
            <span className="text-[20px] font-normal tracking-normal text-text-secondary">{unit}</span>
          </h1>
          <p className="mt-1.5 text-body text-text-secondary">{subtitle}</p>
        </section>

        {phoneTimeline}

        <section className="mt-6">
          <div className="grid grid-cols-[1fr_auto] pb-2 text-secondary text-text-secondary">
            <span>Detected from recurring charges</span>
            <span>Price</span>
          </div>
          <div className="[&>:last-child]:border-b [&>:last-child]:border-hairline">
            {rows.map((row) => (
              <Link
                key={row.id}
                href={row.href}
                className="flex items-baseline justify-between gap-3 border-t border-hairline py-3 text-text"
              >
                <span className="flex min-w-0 flex-col gap-0.5">
                  <span className="truncate text-body">{row.merchant}</span>
                  <span className="text-secondary text-text-muted">
                    {row.cadence}
                    {row.renewsOn && (
                      <>
                        {' · renews '}
                        <span className={row.renewsIn ? 'text-text' : undefined}>{row.renewsOn}</span>
                        {row.renewsIn ? `, ${row.renewsIn}` : ''}
                      </>
                    )}
                    {row.priceNote && <span className="text-warning"> · {row.priceNote}</span>}
                  </span>
                </span>
                <span data-money className="shrink-0 text-body">
                  {priceOf(row)}
                </span>
              </Link>
            ))}
          </div>
        </section>
      </div>

      {/* --------------------------------------------------------------- laptop */}
      <div className="hidden md:block">
        <header className="flex flex-wrap items-end justify-between gap-6">
          <div>
            <span className="text-secondary text-text-muted">
              Subscriptions · detected from recurring charges
            </span>
            <div className="mt-2 flex items-baseline gap-4">
              <span data-money className="text-hero-lg font-semibold leading-none tracking-[-0.03em]">
                {format({ minor: total, currency })}
                <span className="text-[20px] font-normal tracking-normal text-text-secondary">{unit}</span>
              </span>
              <span className="text-body text-text-secondary">{subtitle}</span>
            </div>
          </div>
          {tabs}
        </header>

        {laptopTimeline && (
          <section className="mt-8">
            <div className="flex items-baseline justify-between">
              <h2 className="text-body font-semibold">Next 60 days</h2>
              {laptopTimelineCaption}
            </div>
            {laptopTimeline}
          </section>
        )}

        <div className="mt-9 grid grid-cols-[1.5fr_1fr] border-t border-hairline pt-6">
          <section className="min-w-0 pr-10">
            <div className="grid grid-cols-[1.4fr_1fr_1fr_110px] gap-3 pb-2 text-small text-text-muted">
              <span>Service</span>
              <span>Renews</span>
              <span>Status</span>
              <span className="text-right">Price</span>
            </div>
            <div className="[&>:last-child]:border-b [&>:last-child]:border-hairline">
              {rows.map((row) => (
                <Link
                  key={row.id}
                  href={row.href}
                  className="grid grid-cols-[1.4fr_1fr_1fr_110px] gap-3 border-t border-hairline py-3 text-compact text-text"
                >
                  <span className="flex min-w-0 flex-col gap-0.5">
                    <span className="truncate">{row.merchant}</span>
                    <span className="truncate text-small text-text-muted">
                      {row.cadence}
                      {row.account ? ` · ${row.account}` : ''}
                    </span>
                  </span>
                  <span>
                    {row.renewsOn && <span className={row.renewsIn ? 'font-medium' : undefined}>{row.renewsOn}</span>}
                    {row.renewsIn && <span className="text-text-muted"> · {row.renewsIn}</span>}
                  </span>
                  <span className={row.priceNote ? 'text-warning' : 'text-text-secondary'}>
                    {row.priceNote ? capitalise(row.priceNote) : 'Detected'}
                  </span>
                  <span data-money className="text-right">
                    {priceOf(row)}
                  </span>
                </Link>
              ))}
            </div>
            <div className="grid grid-cols-[1.4fr_1fr_1fr_110px] gap-3 py-3 text-compact">
              <span className="text-text-secondary">Total</span>
              <span />
              <span />
              <span data-money className="text-right font-medium">
                {format({ minor: total, currency })}
              </span>
            </div>
          </section>

          <section className="min-w-0 border-l border-hairline pl-10">
            <h2 className="text-body font-semibold">How this list is built</h2>
            {explanation}
          </section>
        </div>
      </div>
    </>
  );
}

function capitalise(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}
