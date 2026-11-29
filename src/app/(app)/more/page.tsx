import { ne, sql } from 'drizzle-orm';
import { db } from '@/db';
import { accounts, institutions, plaidItems } from '@/db/schema';
import { Row, RowGroup } from '@/components/Row';
import { listSubscriptions } from '@/lib/subscriptions/service';
import { getShellStatus, getSyncStatus } from '@/lib/insights';
import { getNetWorth } from '@/lib/networth/service';
import { listNotifications } from '@/lib/notifications/service';
import { requireUnlocked } from '@/lib/auth/guard';
import { env } from '@/lib/env';
import { format } from '@/lib/money';
import { formatAgo, formatDay } from '@/lib/format';
import { todayInTimeZone } from '@/lib/dates';

export const dynamic = 'force-dynamic';

/**
 * Everything that is not a primary question lives here. Each row says
 * something true about its screen, so More answers a question or two before
 * anything is tapped.
 */
export default async function MorePage() {
  const today = todayInTimeZone(env().SLOPE_TZ);
  const [user, subs, sync, shell, notes, netWorth, [accountCount], [attention], names] = await Promise.all([
    requireUnlocked(),
    listSubscriptions(),
    getSyncStatus(),
    getShellStatus(),
    listNotifications(),
    getNetWorth(),
    db.select({ n: sql<number>`count(*)::int` }).from(accounts),
    db.select({ n: sql<number>`count(*)::int` }).from(plaidItems).where(ne(plaidItems.status, 'active')),
    db.select({ name: institutions.name }).from(institutions).orderBy(institutions.name),
  ]);

  const active = subs.filter((s) => s.status === 'active');
  const monthly = active.reduce((acc, s) => acc + s.monthly, 0n);
  const nextSub = active
    .filter((s) => s.nextExpectedDate)
    .sort((a, b) => (a.nextExpectedDate as string).localeCompare(b.nextExpectedDate as string))[0];
  const unread = notes.filter((n) => !n.readAt).length;

  /** "Chase and Fidelity", or "3 institutions" once naming them is a list. */
  const institutionPhrase =
    names.length === 0
      ? null
      : names.length === 1
        ? names[0].name
        : names.length === 2
          ? `${names[0].name} and ${names[1].name}`
          : `${names.length} institutions`;

  const origin = (() => {
    try {
      return new URL(env().SLOPE_ORIGIN).host;
    } catch {
      return null;
    }
  })();

  return (
    <>
      <header className="flex items-baseline justify-between pt-[calc(var(--safe-top)+15px)]">
        <h1 className="text-large font-semibold tracking-[-0.02em]">More</h1>
        {(user.displayName ?? user.handle) && (
          <span className="text-secondary text-text-muted">{user.displayName ?? user.handle}</span>
        )}
      </header>

      <section className="mt-6">
        <RowGroup>
          <Row
            href="/transactions"
            pad="lg"
            align="center"
            chevron
            title={<span className="text-row">Transactions</span>}
            detail={
              shell.needsReview > 0 ? (
                <span className="text-warning">{shell.needsReview} waiting on you</span>
              ) : (
                'Search and categorize'
              )
            }
          />
          <Row
            href="/subscriptions"
            pad="lg"
            align="center"
            chevron
            title={<span className="text-row">Subscriptions</span>}
            detail={
              active.length === 0
                ? 'None found yet'
                : `${format({ minor: monthly, currency: active[0].currency })}/mo${
                    nextSub?.nextExpectedDate
                      ? ` · ${nextSub.merchant} renews ${formatDay(nextSub.nextExpectedDate, today)}`
                      : ''
                  }`
            }
          />
          <Row
            href="/accounts"
            pad="lg"
            align="center"
            chevron
            title={<span className="text-row">Accounts</span>}
            detail={
              attention.n > 0 ? (
                <span className="text-warning">
                  {attention.n} connection{attention.n === 1 ? '' : 's'} need
                  {attention.n === 1 ? 's' : ''} attention
                </span>
              ) : accountCount.n === 0 ? (
                'Connect a bank or brokerage'
              ) : (
                `${accountCount.n} across ${institutionPhrase}${
                  sync.lastSynced ? ` · synced ${formatAgo(sync.lastSynced)}` : ''
                }`
              )
            }
          />
          <Row
            href="/net-worth"
            pad="lg"
            align="center"
            chevron
            title={<span className="text-row">Net worth</span>}
            detail={
              netWorth.status === 'ok' ? (
                <span data-money>{format(netWorth.netWorth, { compactCents: true })}</span>
              ) : (
                'Unavailable — some accounts have no balance'
              )
            }
          />
        </RowGroup>
      </section>

      <section className="mt-9">
        <RowGroup>
          <Row
            href="/settings"
            pad="lg"
            align="center"
            chevron
            title={<span className="text-row">Settings</span>}
            detail={
              shell.securityNeedsAttention ? (
                <span className="text-warning">Sign-in not yet protected</span>
              ) : (
                'Rules, transfers, security'
              )
            }
          />
          <Row
            href="/notifications"
            pad="lg"
            align="center"
            chevron
            title={<span className="text-row">Notifications</span>}
            detail={
              unread > 0
                ? `${unread} unread`
                : notes.length > 0
                  ? `${notes.length} recorded`
                  : 'Nothing to report'
            }
          />
          <Row
            href="/import"
            pad="lg"
            align="center"
            chevron
            title={<span className="text-row">Import a statement</span>}
            detail="Older history from a CSV"
          />
        </RowGroup>
      </section>

      <p className="mt-7 text-small text-text-disabled">
        Slope{origin ? ` · self-hosted at ${origin}` : ''}
      </p>
    </>
  );
}
