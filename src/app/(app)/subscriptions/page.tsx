import { desc, eq, inArray } from 'drizzle-orm';
import { BackLink } from '@/components/BackLink';
import { SubscriptionPrices, type SubscriptionRow } from '@/components/SubscriptionPrices';
import { RenewalTimeline, type Renewal } from '@/components/RenewalTimeline';
import { SectionHeader } from '@/components/Row';
import { db } from '@/db';
import { accounts, subscriptionCharges, transactions } from '@/db/schema';
import { listSubscriptions } from '@/lib/subscriptions/service';
import { getCashFlow } from '@/lib/cashflow/service';
import { format } from '@/lib/money';
import { env } from '@/lib/env';
import { addDays, daysBetween, todayInTimeZone } from '@/lib/dates';
import { formatDay } from '@/lib/format';

export const dynamic = 'force-dynamic';

const CADENCE_LABEL: Record<string, string> = {
  weekly: 'Weekly',
  biweekly: 'Every two weeks',
  monthly: 'Monthly',
  quarterly: 'Quarterly',
  annual: 'Yearly',
};

/**
 * Subscriptions.
 *
 * Deliberately quiet. Slope reports a recurring commitment only when the
 * charges arrive on a real schedule at a stable price, in a category that can
 * hold a subscription. Rent, loan payments and a daily coffee habit all
 * repeat; none of them belong here. Listed in the order they will next charge.
 */
export default async function SubscriptionsPage() {
  const today = todayInTimeZone(env().SLOPE_TZ);
  const [subs, cashFlow] = await Promise.all([listSubscriptions(), getCashFlow()]);

  const active = subs
    .filter((s) => s.status === 'active')
    .sort((a, b) => (a.nextExpectedDate ?? '9999').localeCompare(b.nextExpectedDate ?? '9999'));
  const lapsed = subs.filter((s) => s.status !== 'active');

  if (subs.length === 0) {
    return (
      <>
        <header className="pt-[calc(var(--safe-top)+7px)]">
          <BackLink href="/more">More</BackLink>
        </header>
        <h1 className="mt-2 text-large font-semibold tracking-[-0.02em]">Subscriptions</h1>
        <p className="mt-16 text-center text-body text-text">None found yet</p>
        <p className="mx-auto mt-1 max-w-xs text-center text-secondary leading-normal text-text-muted">
          A subscription shows up after three charges on a regular schedule. Rent and bills are
          left out.
        </p>
      </>
    );
  }

  /*
   * The most recent charge for each subscription, so a row opens the thing it
   * describes rather than a search that might match something else.
   */
  const latestCharge = new Map<string, string>();
  if (active.length > 0) {
    const charges = await db
      .select({ subscriptionId: subscriptionCharges.subscriptionId, transactionId: subscriptionCharges.transactionId, date: transactions.date })
      .from(subscriptionCharges)
      .innerJoin(transactions, eq(transactions.id, subscriptionCharges.transactionId))
      .where(inArray(subscriptionCharges.subscriptionId, active.map((s) => s.id)))
      .orderBy(desc(transactions.date));
    for (const charge of charges) {
      if (!latestCharge.has(charge.subscriptionId)) latestCharge.set(charge.subscriptionId, charge.transactionId);
    }
  }

  const accountOf = new Map<string, string>();
  if (active.length > 0) {
    const charged = await db
      .select({
        subscriptionId: subscriptionCharges.subscriptionId,
        name: accounts.name,
        mask: accounts.mask,
        date: transactions.date,
      })
      .from(subscriptionCharges)
      .innerJoin(transactions, eq(transactions.id, subscriptionCharges.transactionId))
      .innerJoin(accounts, eq(accounts.id, transactions.accountId))
      .where(inArray(subscriptionCharges.subscriptionId, active.map((s) => s.id)))
      .orderBy(desc(transactions.date));
    for (const row of charged) {
      if (!accountOf.has(row.subscriptionId)) {
        accountOf.set(row.subscriptionId, row.mask ? `${row.name} ···${row.mask}` : row.name);
      }
    }
  }

  const rows: SubscriptionRow[] = active.map((s) => {
    const repriced = s.previousAmount !== null && s.priceChangedAt !== null;
    const until = s.nextExpectedDate ? daysBetween(today, s.nextExpectedDate) : null;

    return {
      id: s.id,
      merchant: s.merchant,
      cadence: CADENCE_LABEL[s.cadence] ?? s.cadence,
      expectedAmount: s.expectedAmount.toString(),
      monthly: s.monthly.toString(),
      currency: s.currency,
      nextExpectedDate: s.nextExpectedDate,
      renewsOn: s.nextExpectedDate ? formatDay(s.nextExpectedDate, today) : null,
      renewsIn:
        until !== null && until >= 0 && until <= 7
          ? until === 0
            ? 'today'
            : until === 1
              ? 'tomorrow'
              : `in ${until} days`
          : null,
      account: accountOf.get(s.id) ?? null,
      priceNote:
        repriced && s.previousAmount !== null && s.priceChangedAt
          ? `${s.expectedAmount > s.previousAmount ? 'up' : 'down'} from ${format({ minor: s.previousAmount, currency: s.currency })} on ${formatDay(s.priceChangedAt, today)}`
          : null,
      href: latestCharge.has(s.id)
        ? `/transactions/${latestCharge.get(s.id)}`
        : `/transactions?q=${encodeURIComponent(s.merchant)}`,
    };
  });

  const renewals: Renewal[] = active
    .filter((s): s is typeof s & { nextExpectedDate: string } => s.nextExpectedDate !== null)
    .map((s) => ({
      key: s.id,
      merchant: s.merchant,
      date: s.nextExpectedDate,
      attention: s.previousAmount !== null && s.expectedAmount > s.previousAmount,
    }));

  const currency = subs[0].currency;
  const typical = cashFlow?.baseline.status === 'ok' ? cashFlow.baseline.typical.minor.toString() : null;

  /*
   * The laptop line runs 60 days, so a monthly service appears twice. Each
   * occurrence is projected forward from the next expected date by its own
   * cadence rather than assumed monthly.
   */
  const CADENCE_DAYS: Record<string, number> = {
    weekly: 7,
    biweekly: 14,
    monthly: 30,
    quarterly: 91,
    annual: 365,
  };
  const renewals60: Renewal[] = renewals.flatMap((r) => {
    const sub = active.find((s) => s.id === r.key);
    const step = sub ? (CADENCE_DAYS[sub.cadence] ?? 0) : 0;
    if (step === 0) return [r];
    const out: Renewal[] = [];
    for (let n = 0; ; n += 1) {
      const date = addDays(r.date, step * n);
      if (daysBetween(today, date) > 60) break;
      out.push({ ...r, key: `${r.key}-${n}`, date });
      if (n > 12) break;
    }
    return out;
  });

  /*
   * Every occurrence on the 60-day line, not every service: a monthly plan
   * charges twice in that window, and counting it once understates what is
   * about to leave the account.
   */
  const dueIn60 = renewals60.reduce((acc, r) => {
    const sub = active.find((s) => r.key.startsWith(s.id));
    return acc + (sub?.expectedAmount ?? 0n);
  }, 0n);

  const repriced = active.find((s) => s.previousAmount !== null && s.priceChangedAt);
  const repricedNote = repriced ? (
    <>
      <span className="text-warning">{repriced.merchant}</span> charged{' '}
      {format({ minor: repriced.expectedAmount, currency: repriced.currency })} on{' '}
      {formatDay(repriced.priceChangedAt as string, today)} after a run of months at{' '}
      {format({ minor: repriced.previousAmount as bigint, currency: repriced.currency })} — a{' '}
      {Math.round(
        (Number(repriced.expectedAmount - (repriced.previousAmount as bigint)) /
          Number(repriced.previousAmount as bigint)) *
          100,
      )}
      % change. Price changes appear here and under Notifications.
    </>
  ) : null;

  const dueIn = (horizon: number) =>
    active
      .filter((s) => s.nextExpectedDate && daysBetween(today, s.nextExpectedDate) <= horizon)
      .reduce((acc, s) => acc + s.expectedAmount, 0n);

  return (
    <>
      <SubscriptionPrices
        rows={rows}
        typicalMonth={typical}
        leading={<BackLink href="/more">More</BackLink>}
        phoneTimeline={
          renewals.length > 0 && (
            <section className="mt-7">
              <SectionHeader
                aside={
                  <span data-money className="text-secondary">
                    {format({ minor: dueIn(30), currency })}
                  </span>
                }
              >
                Next 30 days
              </SectionHeader>
              <RenewalTimeline today={today} horizon={30} renewals={renewals} />
            </section>
          )
        }
        laptopTimeline={
          renewals.length > 0 ? (
            <RenewalTimeline today={today} horizon={60} renewals={renewals60} showMonthMarks />
          ) : null
        }
        laptopTimelineCaption={
          <span className="text-secondary text-text-secondary">
            <span data-money>{format({ minor: dueIn60, currency })}</span> across {renewals60.length}{' '}
            charge{renewals60.length === 1 ? '' : 's'}
          </span>
        }
        explanation={
          <>
            <p className="mt-2.5 text-compact leading-relaxed text-text-secondary">
              Slope watches for charges that repeat on a schedule with a steady amount. It does not
              query the services, so a plan you cancelled shows until a renewal is missed. Rent and
              bills are kept out.
            </p>
            <p className="mt-3.5 text-compact leading-relaxed text-text-secondary">
              <span className="text-text">Detected</span> means inferred. Open a charge to confirm
              it as a subscription, or mark it as not one.
            </p>
            {repricedNote && (
              <p className="mt-3.5 text-compact leading-relaxed text-text-secondary">{repricedNote}</p>
            )}
          </>
        }
      />

      {lapsed.length > 0 && (
        <section className="mt-7">
          <SectionHeader className="mb-2">No longer charging</SectionHeader>
          <div className="[&>:last-child]:border-b [&>:last-child]:border-hairline">
            {lapsed.map((s) => (
              <div key={s.id} className="flex items-baseline justify-between gap-3 border-t border-hairline py-3">
                <span className="flex min-w-0 flex-col gap-0.5">
                  <span className="truncate text-body text-text-secondary">{s.merchant}</span>
                  <span className="text-secondary text-text-muted">
                    Last charged {formatDay(s.lastCharge, today)}
                  </span>
                </span>
                <span data-money className="shrink-0 text-body text-text-secondary">
                  {format({ minor: s.expectedAmount, currency: s.currency })}
                </span>
              </div>
            ))}
          </div>
        </section>
      )}

      <p className="mt-3 text-small leading-normal text-text-muted">
        Slope infers these from charges that repeat on a schedule at a steady amount; it does not
        query the services, so a plan you cancelled shows until a renewal is missed. Rent and bills
        are kept out. Open a charge to mark it as not a subscription.
      </p>
    </>
  );
}
