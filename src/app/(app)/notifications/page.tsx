import { BackLink } from '@/components/BackLink';
import { EnablePush } from '@/components/EnablePush';
import { SectionHeader } from '@/components/Row';
import { Switch, SwitchRow } from '@/components/Switch';
import { pushUnavailableReason } from '@/lib/notifications/push';
import { env } from '@/lib/env';
import { getPreferences, listNotifications } from '@/lib/notifications/service';
import { NOTIFICATION_TYPES, TYPE_LABELS } from '@/lib/notifications/evaluate';
import { readAll, updatePreference } from './actions';

export const dynamic = 'force-dynamic';

/**
 * Notifications.
 *
 * Every kind is independently switchable, and there is deliberately no daily
 * digest, no streak and no reminder to open the app — Slope speaks when
 * something happened and is otherwise silent. Off means not recorded at all,
 * which is why each switch says so rather than implying it only hides.
 */
const TYPE_DETAIL: Record<string, string> = {
  new_subscription: 'A charge that starts repeating on a schedule',
  price_change: 'An established charge changes amount',
  large_transaction: 'Far outside what that merchant usually costs',
  cash_flow_trajectory: 'The month is heading well above a typical one',
  weekly_summary: 'One line on the week',
};

export default async function NotificationsPage() {
  const [notes, preferences] = await Promise.all([listNotifications(), getPreferences()]);
  const unread = notes.filter((n) => !n.readAt).length;
  const blocked = pushUnavailableReason();

  return (
    <>
      <header className="pt-[calc(var(--safe-top)+7px)]">
        <BackLink href="/settings">Settings</BackLink>
      </header>
      <h1 className="mt-2 text-large font-semibold tracking-[-0.02em] md:text-title">Notifications</h1>

      {notes.length === 0 ? (
        <section className="mt-6 border-y border-hairline py-6">
          <p className="text-row font-medium">Nothing to report.</p>
          <p className="mt-1.5 max-w-prose text-compact leading-normal text-text-secondary">
            You&rsquo;ll hear about new or repriced subscriptions, charges out of character for a
            merchant, and months running well above typical. Nothing else.
          </p>
        </section>
      ) : (
        <section className="mt-6">
          {unread > 0 && (
            <form action={readAll} className="mb-2">
              <button type="submit" className="text-secondary font-medium text-accent">
                Mark {unread} as read
              </button>
            </form>
          )}
          <div className="[&>:last-child]:border-b [&>:last-child]:border-hairline">
            {notes.map((note) => (
              <div key={note.id} className="border-t border-hairline py-3.5">
                <p className={`text-body ${note.readAt ? 'text-text-secondary' : 'font-medium text-text'}`}>
                  {note.title}
                </p>
                <p className="mt-1 text-secondary leading-normal text-text-secondary">{note.body}</p>
                <p className="mt-1.5 text-small text-text-muted">
                  {TYPE_LABELS[note.type as keyof typeof TYPE_LABELS] ?? note.type} ·{' '}
                  {note.createdAt.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}
                </p>
              </div>
            ))}
          </div>
        </section>
      )}

      <section className="mt-7">
        <SectionHeader className="mb-2">Delivery</SectionHeader>
        <div className="flex items-center justify-between gap-3 border-y border-hairline py-3">
          <span className="flex min-w-0 flex-col gap-0.5">
            <span className="text-body">Push to this device</span>
            <span className={`text-secondary leading-normal ${blocked ? 'text-warning' : 'text-text-muted'}`}>
              {blocked === 'insecure-origin'
                ? `Needs https. ${new URL(env().SLOPE_ORIGIN).host} is served over http, so you'll only see notifications inside Slope.`
                : blocked === 'no-keys'
                  ? 'Push keys are not configured on this deployment.'
                  : 'Without this, notifications only appear when you open Slope.'}
            </span>
          </span>
          {blocked ? (
            // A switch that cannot move is still the right shape: it says the
            // setting exists and is off, which a missing row would not.
            <span
              role="switch"
              aria-checked="false"
              aria-disabled="true"
              aria-label="Push to this device, unavailable"
              className="relative h-7 w-[46px] shrink-0 rounded-full bg-inactive opacity-45"
            >
              <span aria-hidden className="absolute left-0.5 top-0.5 size-6 rounded-full bg-white" />
            </span>
          ) : (
            <EnablePush
              publicKey={env().SLOPE_VAPID_PUBLIC_KEY ?? null}
              unavailable={blocked as 'no-keys' | 'insecure-origin' | null}
            />
          )}
        </div>
      </section>

      <section className="mt-7">
        <SectionHeader className="mb-2">Tell me about</SectionHeader>
        {NOTIFICATION_TYPES.map((type) => (
          <SwitchRow key={type} title={TYPE_LABELS[type]} detail={TYPE_DETAIL[type]}>
            <form action={updatePreference}>
              <input type="hidden" name="type" value={type} />
              <input type="hidden" name="enabled" value={String(!preferences[type])} />
              <Switch checked={preferences[type]} label={TYPE_LABELS[type]} />
            </form>
          </SwitchRow>
        ))}
        <p className="border-t border-hairline pt-3 text-secondary leading-normal text-text-muted">
          Off means not recorded at all, not just hidden. There is no daily summary and no reminder
          to open Slope.
        </p>
      </section>
    </>
  );
}
