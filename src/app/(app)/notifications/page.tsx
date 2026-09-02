import Link from 'next/link';
import { ScreenHeading } from '@/components/Placeholder';
import { EnablePush } from '@/components/EnablePush';
import { pushUnavailableReason } from '@/lib/notifications/push';
import { env } from '@/lib/env';
import { getPreferences, listNotifications } from '@/lib/notifications/service';
import { NOTIFICATION_TYPES, TYPE_LABELS } from '@/lib/notifications/evaluate';
import { readAll, updatePreference } from './actions';

export const dynamic = 'force-dynamic';

/**
 * Notifications (spec §13).
 *
 * Every category is independently switchable, and there is deliberately no
 * daily digest, no streak and no reminder to open the app — Slope speaks when
 * something happened and is otherwise silent.
 */
export default async function NotificationsPage() {
  const [notes, preferences] = await Promise.all([listNotifications(), getPreferences()]);
  const unread = notes.filter((n) => !n.readAt).length;

  return (
    <>
      <p className="mb-4">
        <Link href="/more" className="text-label text-text-muted">
          ← More
        </Link>
      </p>
      <ScreenHeading>Notifications</ScreenHeading>

      {notes.length === 0 ? (
        <section className="rounded-xl border border-border bg-card px-5 py-8">
          <h2 className="text-body font-medium text-text">Nothing to report</h2>
          <p className="mt-2 text-body leading-relaxed text-text-secondary">
            Slope notifies you when a subscription appears or changes price, when a transaction
            is genuinely out of character, or when the month is heading well above typical.
            Silence means none of those happened.
          </p>
        </section>
      ) : (
        <>
          {unread > 0 && (
            <form action={readAll} className="mb-3">
              <button
                type="submit"
                className="rounded-lg border border-border bg-card-active px-3 py-1.5 text-label font-medium text-text active:opacity-80"
              >
                Mark {unread} as read
              </button>
            </form>
          )}
          <ul className="overflow-hidden rounded-xl border border-border bg-card">
            {notes.map((note) => (
              <li
                key={note.id}
                className="border-b border-border px-5 py-4 last:border-b-0"
              >
                <p
                  className={`text-body ${note.readAt ? 'text-text-secondary' : 'font-medium text-text'}`}
                >
                  {note.title}
                </p>
                <p className="mt-1 text-body leading-relaxed text-text-secondary">{note.body}</p>
                <p className="mt-1.5 text-label text-text-muted">
                  {TYPE_LABELS[note.type as keyof typeof TYPE_LABELS] ?? note.type} ·{' '}
                  {note.createdAt.toLocaleDateString('en-US', {
                    month: 'short',
                    day: 'numeric',
                  })}
                </p>
              </li>
            ))}
          </ul>
        </>
      )}

      <section className="mt-4 rounded-xl border border-border bg-card px-5 py-5">
        <h2 className="text-body font-medium text-text">Push to this device</h2>
        <p className="mb-3 mt-1.5 text-body leading-relaxed text-text-secondary">
          Without this, notifications only appear when you open Slope.
        </p>
        <EnablePush
          publicKey={env().SLOPE_VAPID_PUBLIC_KEY ?? null}
          unavailable={pushUnavailableReason() as 'no-keys' | 'insecure-origin' | null}
        />
      </section>

      <section className="mt-4 overflow-hidden rounded-xl border border-border bg-card">
        <header className="border-b border-border px-5 py-4">
          <h2 className="text-body font-medium text-text">What Slope may tell you</h2>
        </header>
        <ul>
          {NOTIFICATION_TYPES.map((type) => (
            <li
              key={type}
              className="flex items-center justify-between gap-4 border-b border-border px-5 py-3 last:border-b-0"
            >
              <span className="text-body text-text">{TYPE_LABELS[type]}</span>
              <form action={updatePreference}>
                <input type="hidden" name="type" value={type} />
                <input type="hidden" name="enabled" value={String(!preferences[type])} />
                <button
                  type="submit"
                  className={`rounded-lg border px-3 py-1.5 text-label font-medium ${
                    preferences[type]
                      ? 'border-border bg-card-active text-text'
                      : 'border-border bg-card text-text-muted'
                  }`}
                >
                  {preferences[type] ? 'On' : 'Off'}
                </button>
              </form>
            </li>
          ))}
        </ul>
        <p className="border-t border-border px-5 py-3 text-label leading-relaxed text-text-muted">
          There is no daily summary and no reminder to open Slope. Turning a category off stops
          it being recorded at all, not just hidden.
        </p>
      </section>
    </>
  );
}
