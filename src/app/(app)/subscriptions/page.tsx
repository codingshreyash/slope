import { Amount } from '@/components/Amount';
import { Placeholder, ScreenHeading } from '@/components/Placeholder';
import { listSubscriptions } from '@/lib/subscriptions/service';
import { sum, zero, type Money } from '@/lib/money';

export const dynamic = 'force-dynamic';

const CADENCE_LABEL: Record<string, string> = {
  weekly: 'weekly',
  biweekly: 'every two weeks',
  monthly: 'monthly',
  quarterly: 'quarterly',
  annual: 'yearly',
};

/**
 * Subscriptions (spec §11).
 *
 * Deliberately quiet. Slope reports a recurring commitment only when the
 * charges arrive on a real schedule at a stable price, in a category that can
 * hold a subscription. Rent, loan payments and a daily coffee habit all repeat;
 * none of them belong here.
 */
export default async function SubscriptionsPage() {
  const subs = await listSubscriptions();
  const active = subs.filter((s) => s.status === 'active');
  const lapsed = subs.filter((s) => s.status !== 'active');

  if (subs.length === 0) {
    return (
      <>
        <ScreenHeading>Subscriptions</ScreenHeading>
        <Placeholder
          title="No subscriptions detected"
          body="Slope reports a subscription only when charges arrive on a real schedule at a
                stable price. Things that merely repeat — rent, loan payments, a regular coffee —
                are not subscriptions, and it would rather miss one than invent one."
        />
        <p className="mt-5 px-1 text-label leading-relaxed text-text-muted">
          If you expect to see something here, it is most likely billed to a card that is not
          connected.
        </p>
      </>
    );
  }

  const currency = subs[0].currency;
  const monthlyTotal: Money =
    active.length > 0
      ? sum(active.map((s) => ({ minor: s.monthly, currency })), currency)
      : zero(currency);

  return (
    <>
      <ScreenHeading>Subscriptions</ScreenHeading>

      <section className="rounded-xl border border-border bg-card px-5 py-6">
        <h2 className="text-label uppercase tracking-wider text-text-muted">Per month</h2>
        <p data-money className="mt-2 text-hero font-semibold tracking-tight text-text">
          <Amount minor={monthlyTotal.minor} currency={currency} />
        </p>
        <p className="mt-2 text-label text-text-muted">
          {active.length} active · <Amount minor={monthlyTotal.minor * 12n} currency={currency} />{' '}
          a year
        </p>
      </section>

      {active.length > 0 && (
        <ul className="mt-4 overflow-hidden rounded-xl border border-border bg-card">
          {active.map((sub) => (
            <li
              key={sub.id}
              className="flex items-baseline justify-between gap-4 border-b border-border px-5 py-3 last:border-b-0"
            >
              <span className="min-w-0">
                <span className="block truncate text-body text-text">{sub.merchant}</span>
                <span className="mt-0.5 block truncate text-label text-text-muted">
                  {CADENCE_LABEL[sub.cadence] ?? sub.cadence}
                  {sub.nextExpectedDate ? ` · next ${sub.nextExpectedDate}` : ''}
                  {` · ${sub.charges} charges`}
                </span>
                {sub.previousAmount !== null && (
                  <span className="mt-1 block text-label text-warning">
                    Price changed from{' '}
                    <Amount minor={sub.previousAmount} currency={sub.currency} /> to{' '}
                    <Amount minor={sub.expectedAmount} currency={sub.currency} />
                    {sub.priceChangedAt ? ` on ${sub.priceChangedAt}` : ''}
                  </span>
                )}
              </span>
              <Amount
                minor={sub.expectedAmount}
                currency={sub.currency}
                className="shrink-0 text-body text-text"
              />
            </li>
          ))}
        </ul>
      )}

      {lapsed.length > 0 && (
        <section className="mt-4 overflow-hidden rounded-xl border border-border bg-card">
          <header className="border-b border-border px-5 py-4">
            <h2 className="text-body font-medium text-text">Not seen recently</h2>
          </header>
          <ul>
            {lapsed.map((sub) => (
              <li
                key={sub.id}
                className="flex items-baseline justify-between gap-4 border-b border-border px-5 py-3 last:border-b-0"
              >
                <span className="min-w-0">
                  <span className="block truncate text-body text-text-secondary">
                    {sub.merchant}
                  </span>
                  <span className="mt-0.5 block text-label text-text-muted">
                    was {CADENCE_LABEL[sub.cadence] ?? sub.cadence}
                  </span>
                </span>
                <Amount
                  minor={sub.expectedAmount}
                  currency={sub.currency}
                  className="shrink-0 text-body text-text-muted"
                />
              </li>
            ))}
          </ul>
          <p className="border-t border-border px-5 py-3 text-label leading-relaxed text-text-muted">
            More than a full billing cycle has passed with no charge. Possibly cancelled — Slope
            does not assume either way.
          </p>
        </section>
      )}

      <p className="mt-5 px-1 text-label leading-relaxed text-text-muted">
        Detected from your transactions, not from a list of known services. Rent, loan payments
        and regular purchases repeat but are not subscriptions, so they are excluded by category
        even when the numbers look identical.
      </p>
    </>
  );
}
