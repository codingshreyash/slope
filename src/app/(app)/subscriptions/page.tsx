import { BackLink } from '@/components/BackLink';
import { HeroLabel } from '@/components/ScrubHero';
import { ListGroup, ListRow } from '@/components/ListRow';
import { listSubscriptions } from '@/lib/subscriptions/service';
import { format } from '@/lib/money';
import { env } from '@/lib/env';
import { todayInTimeZone } from '@/lib/dates';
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
 * Subscriptions (spec §11).
 *
 * Deliberately quiet. Slope reports a recurring commitment only when the
 * charges arrive on a real schedule at a stable price, in a category that can
 * hold a subscription. Rent, loan payments and a daily coffee habit all repeat;
 * none of them belong here. Listed in the order they will next charge.
 */
export default async function SubscriptionsPage() {
  const today = todayInTimeZone(env().SLOPE_TZ);
  const subs = await listSubscriptions();
  const active = subs
    .filter((s) => s.status === 'active')
    .sort((a, b) => (a.nextExpectedDate ?? '9999').localeCompare(b.nextExpectedDate ?? '9999'));
  const lapsed = subs.filter((s) => s.status !== 'active');

  if (subs.length === 0) {
    return (
      <>
        <BackLink href="/more">More</BackLink>
        <h1 className="text-metric font-semibold tracking-tight text-text">Subscriptions</h1>
        <p className="mt-16 text-center text-body text-text">None found yet</p>
        <p className="mx-auto mt-1 max-w-xs text-center text-[13px] leading-relaxed text-text-muted">
          A subscription shows up after three charges on a regular schedule. Rent and bills are
          left out.
        </p>
      </>
    );
  }

  const currency = subs[0].currency;
  const monthly = active.reduce((acc, s) => acc + s.monthly, 0n);
  const m = (minor: bigint) => format({ minor, currency });

  return (
    <>
      <BackLink href="/more">More</BackLink>

      <section>
        <HeroLabel>Subscriptions</HeroLabel>
        <p data-money className="mt-1 text-hero font-semibold tracking-tight text-text">
          {m(monthly)}
          <span className="text-metric font-medium text-text-muted"> /mo</span>
        </p>
        <p className="mt-1.5 text-[13px] text-text-muted">
          {active.length} active · {format({ minor: monthly * 12n, currency }, { compactCents: true })} a year
        </p>
      </section>

      {active.length > 0 && (
        <div className="mt-8">
          <ListGroup title="Upcoming">
            {active.map((sub) => {
              const rose = sub.previousAmount !== null && sub.expectedAmount > sub.previousAmount;
              return (
                <ListRow
                  key={sub.id}
                  title={sub.merchant}
                  detail={`${CADENCE_LABEL[sub.cadence] ?? sub.cadence}${
                    sub.nextExpectedDate ? ` · next ${formatDay(sub.nextExpectedDate, today)}` : ''
                  }`}
                  value={m(sub.expectedAmount)}
                  valueDetail={
                    sub.previousAmount !== null ? (
                      <span className={rose ? 'text-warning' : undefined}>was {m(sub.previousAmount)}</span>
                    ) : undefined
                  }
                />
              );
            })}
          </ListGroup>
        </div>
      )}

      {lapsed.length > 0 && (
        <div className="mt-8">
          <ListGroup title="Not charged recently">
            {lapsed.map((sub) => (
              <ListRow
                key={sub.id}
                title={<span className="text-text-secondary">{sub.merchant}</span>}
                detail={`Last charged ${formatDay(sub.lastCharge, today)}`}
                value={<span className="text-text-muted">{m(sub.expectedAmount)}</span>}
              />
            ))}
          </ListGroup>
          <p className="mt-2 px-1 text-[13px] leading-relaxed text-text-muted">
            Possibly cancelled. More than a billing cycle has passed without a charge.
          </p>
        </div>
      )}

      <p className="mt-6 px-1 text-[13px] leading-relaxed text-text-muted">
        Found from charges on a regular schedule, not a list of services. Rent and bills are left
        out.
      </p>
    </>
  );
}
