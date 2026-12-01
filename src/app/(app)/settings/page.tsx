import Link from 'next/link';
import { saveDisplayName } from './actions';
import { desc, sql } from 'drizzle-orm';
import { db } from '@/db';
import { categorizationRules, transactions, users, webauthnCredentials } from '@/db/schema';
import { BackLink } from '@/components/BackLink';
import { Row, RowGroup, SectionHeader } from '@/components/Row';
import { SignOutButton } from '@/components/SignOutButton';
import { TransferNamesForm } from '@/components/TransferNamesForm';
import { WarningBlock } from '@/components/WarningBlock';
import { pushUnavailableReason } from '@/lib/notifications/push';
import { getPreferences } from '@/lib/notifications/service';
import { NOTIFICATION_TYPES } from '@/lib/notifications/evaluate';
import { env } from '@/lib/env';
import { formatDay } from '@/lib/format';
import { todayInTimeZone } from '@/lib/dates';

export const dynamic = 'force-dynamic';

/**
 * Settings: how Slope behaves, and who can get in.
 *
 * Deliberately short. Everything here is something the owner might actually
 * change; nothing is here to make the screen look complete. The hand-off's
 * appearance switch and "Export everything" are both absent for that reason —
 * dark is the only mode by design, and there is no exporter to point at.
 */
export default async function SettingsPage() {
  const tz = env().SLOPE_TZ;
  const today = todayInTimeZone(tz);
  const [passkeys, [rules], [owner], [txns], preferences] = await Promise.all([
    db
      .select({
        id: webauthnCredentials.id,
        label: webauthnCredentials.label,
        deviceType: webauthnCredentials.deviceType,
        backedUp: webauthnCredentials.backedUp,
        createdAt: webauthnCredentials.createdAt,
        lastUsedAt: webauthnCredentials.lastUsedAt,
      })
      .from(webauthnCredentials)
      .orderBy(desc(webauthnCredentials.lastUsedAt)),
    db.select({ n: sql<number>`count(*)::int` }).from(categorizationRules),
    db.select({ names: users.transferNames, displayName: users.displayName }).from(users).limit(1),
    db.select({ n: sql<number>`count(*)::int` }).from(transactions),
    getPreferences(),
  ]);

  const day = (d: Date) => formatDay(todayInTimeZone(tz, d), today);
  const unprotected = passkeys.length === 0;
  const pushBlocked = pushUnavailableReason();
  const kindsOn = NOTIFICATION_TYPES.filter((t) => preferences[t]).length;

  const origin = (() => {
    try {
      return new URL(env().SLOPE_ORIGIN);
    } catch {
      return null;
    }
  })();

  const warning = unprotected && (
    <WarningBlock
      title="No passkey yet"
      action={{ label: 'Add passkey', href: '/setup' }}
    >
      Anyone who reaches this address can open Slope.
      {pushBlocked === 'insecure-origin' &&
        " It's also served over http, so browsers won't deliver push notifications."}
    </WarningBlock>
  );

  const profile = (
    <form action={saveDisplayName} className="border-y border-hairline py-3">
      <label className="block text-body md:text-compact">
        Display name
        <input
          name="displayName"
          defaultValue={owner?.displayName}
          autoComplete="name"
          maxLength={60}
          required
          className="mt-2 block h-11 w-full max-w-sm rounded-button border border-outline bg-transparent px-3 text-text focus:border-accent"
        />
      </label>
      <button className="mt-2 min-h-11 rounded-button bg-control px-3.5 text-compact font-medium text-text">
        Save name
      </button>
    </form>
  );

  const navRows = (
    <RowGroup>
      <Row
        href="/notifications"
        pad="lg"
        align="center"
        chevron
        title={<span className="text-row md:text-body">Notifications</span>}
        detail={`${kindsOn} kind${kindsOn === 1 ? '' : 's'} on${
          pushBlocked === 'insecure-origin'
            ? ' · push unavailable over http'
            : pushBlocked === 'no-keys'
              ? ' · push keys not set'
              : ''
        }`}
      />
      <Row
        href="/settings/rules"
        pad="lg"
        align="center"
        chevron
        title={<span className="text-row md:text-body">Categorization rules</span>}
        detail={rules.n > 0 ? `${rules.n} rule${rules.n === 1 ? '' : 's'}` : 'None yet'}
      />
      <Row
        href="/import"
        pad="lg"
        align="center"
        chevron
        title={<span className="text-row md:text-body">Import a statement</span>}
        detail="CSV from your bank"
      />
    </RowGroup>
  );

  const security = (
    <div className="[&>:last-child]:border-b [&>:last-child]:border-hairline">
      {unprotected ? (
        <Link
          href="/setup"
          className="flex items-center justify-between gap-3 border-t border-hairline py-3.5 text-text"
        >
          <span className="text-body">Passkeys</span>
          <span className="text-secondary text-warning">None · add one</span>
        </Link>
      ) : (
        passkeys.map((key) => (
          <div key={key.id} className="flex items-baseline justify-between gap-3 border-t border-hairline py-3.5">
            <span className="flex min-w-0 flex-col gap-0.5">
              <span className="truncate text-body">
                {key.label ?? (key.deviceType === 'multiDevice' ? 'Synced passkey' : 'Passkey')}
              </span>
              <span className="text-secondary text-text-muted">
                Added {day(key.createdAt)}
                {key.lastUsedAt ? ` · last used ${day(key.lastUsedAt)}` : ''}
              </span>
            </span>
            <span className="shrink-0 text-secondary text-text-muted">
              {key.backedUp ? 'Backed up' : 'This device only'}
            </span>
          </div>
        ))
      )}
      <div className="flex items-center justify-between gap-3 border-t border-hairline py-3.5">
        <span className="text-body">Sign out of Slope on this device</span>
        <SignOutButton />
      </div>
    </div>
  );

  const footnote = <>Dates follow {tz.replace('_', ' ')} time.</>;

  return (
    <>
      {/* ---------------------------------------------------------------- phone */}
      <div className="md:hidden">
        <header className="pt-[calc(var(--safe-top)+7px)]">
          <BackLink href="/more">More</BackLink>
        </header>
        <h1 className="mt-2 text-large font-semibold tracking-[-0.02em]">Settings</h1>

        {warning && <div className="mt-5">{warning}</div>}

        <div className="mt-7">{profile}</div>
        <div className="mt-7">{navRows}</div>

        <a
          href="/api/export/backup"
          download
          className="mt-3 flex min-h-[44px] items-center justify-between border-y border-hairline py-3.5 text-body text-text"
        >
          <span>Download data backup</span>
          <span className="text-secondary font-medium text-accent">JSON</span>
        </a>

        <section className="mt-7">
          <SectionHeader className="mb-2">Transfers to yourself</SectionHeader>
          <TransferNamesForm names={owner?.names ?? []} />
        </section>

        <section className="mt-7">
          <SectionHeader className="mb-2">Security</SectionHeader>
          {security}
        </section>

        <p className="mt-5 text-small leading-normal text-text-muted">{footnote}</p>
      </div>

      {/* --------------------------------------------------------------- laptop */}
      <div className="hidden md:block">
        <header className="flex flex-wrap items-baseline justify-between gap-6">
          <h1 className="text-title font-semibold tracking-[-0.01em]">Settings</h1>
          <span className="text-small text-text-disabled">
            Slope
            {origin && ` · self-hosted at ${origin.host} · ${origin.protocol.replace(':', '')}`}
          </span>
        </header>

        {warning && <div className="mt-6">{warning}</div>}

        <div className="mt-9 grid grid-cols-[200px_minmax(0,1fr)] items-start gap-14">
          <nav aria-label="Sections" className="sticky top-8 flex flex-col gap-0.5">
            {[
              ['#profile', 'Profile'],
              ['#notifications', 'Notifications'],
              ['#rules', 'Rules'],
              ['#transfers', 'Transfers to yourself'],
              ['#import', 'Import'],
              ['#security', 'Security'],
            ].map(([href, label], i) => (
              <a
                key={href}
                href={href}
                className={`flex min-h-[44px] items-center rounded-control px-2.5 text-compact ${
                  i === 0 ? 'bg-surface text-text' : 'text-text-secondary hover:text-text'
                }`}
              >
                {label}
              </a>
            ))}
          </nav>

          <div className="min-w-0 max-w-[720px]">
            <section id="profile" className="mb-12">{profile}</section>
            <section id="notifications">
              <div className="flex items-center justify-between">
                <h2 className="text-row font-semibold">Notifications</h2>
                <Link href="/notifications" className="inline-flex min-h-[44px] items-center text-secondary font-medium text-accent">
                  {kindsOn} kind{kindsOn === 1 ? '' : 's'} on
                </Link>
              </div>
              {pushBlocked === 'insecure-origin' && (
                <p className="mt-3 border-t border-hairline pt-3.5 text-compact leading-normal text-warning">
                  Push needs https; until then notifications show only inside Slope.
                </p>
              )}
            </section>

            <section id="rules" className="mt-12">
              <div className="flex items-baseline justify-between">
                <h2 className="text-row font-semibold">Categorization rules</h2>
                <span className="text-secondary text-text-muted">
                  {rules.n} rule{rules.n === 1 ? '' : 's'} · {txns.n} transactions
                </span>
              </div>
              <div className="mt-3 flex items-center justify-between gap-6 border-y border-hairline py-4">
                <p className="max-w-[460px] text-compact leading-normal text-text-secondary">
                  Create rules from any transaction.
                </p>
                <Link
                  href="/transactions"
                  className="inline-flex min-h-[44px] shrink-0 items-center whitespace-nowrap rounded-button bg-accent px-3.5 text-secondary font-medium text-on-accent"
                >
                  Open transactions
                </Link>
              </div>
              <Link href="/settings/rules" className="mt-1 inline-flex min-h-[44px] items-center text-secondary font-medium text-accent">
                Manage rules
              </Link>
            </section>

            <section id="transfers" className="mt-12">
              <h2 className="text-row font-semibold">Transfers to yourself</h2>
              <div className="mt-3">
                <TransferNamesForm names={owner?.names ?? []} />
              </div>
            </section>

            <section id="import" className="mt-12">
              <h2 className="text-row font-semibold">Import a statement</h2>
              <div className="mt-3 flex items-center justify-between gap-6 border-y border-hairline py-3.5">
                <span className="text-compact leading-normal text-text-secondary">
                  Add history your bank connection doesn&rsquo;t reach, from a CSV. You review every
                  row; likely duplicates are held back.
                </span>
                <Link
                  href="/import"
                  className="inline-flex min-h-[44px] shrink-0 items-center whitespace-nowrap rounded-button border border-outline px-3.5 text-secondary font-medium text-text"
                >
                  Choose a CSV
                </Link>
              </div>
              <div className="flex items-center justify-between gap-6 border-b border-hairline py-3.5">
                <span className="text-compact leading-normal text-text-secondary">
                  Export your accounts, balances, transactions, categories, rules, and subscriptions
                  as JSON. Tokens and passkey secrets are never included.
                </span>
                <a
                  href="/api/export/backup"
                  download
                  className="inline-flex min-h-[44px] shrink-0 items-center whitespace-nowrap rounded-button border border-outline px-3.5 text-secondary font-medium text-text"
                >
                  Download data backup
                </a>
              </div>
            </section>

            <section id="security" className="mt-12">
              <h2 className="text-row font-semibold">Security</h2>
              <div className="mt-3">{security}</div>
              <p className="mt-3.5 text-small leading-normal text-text-muted">{footnote}</p>
            </section>
          </div>
        </div>
      </div>
    </>
  );
}
