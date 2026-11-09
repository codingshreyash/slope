import { NextResponse } from 'next/server';
import { safeEqual } from '@/lib/crypto';
import { env } from '@/lib/env';
import { SyncBusyError, syncAndClassify } from '@/lib/plaid/sync';
import { pruneExpiredSessions } from '@/lib/auth/session';
import { refreshBenchmark } from '@/lib/portfolio/benchmark';
import { evaluateNotifications } from '@/lib/notifications/service';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

/**
 * The daily job: sync, snapshot, classify, and prune dead sessions.
 *
 * This is what makes the net-worth chart exist. An investment balance cannot
 * be back-computed, so its history is exactly the set of days Slope recorded
 * it — one point per run. Miss a day and that day is a gap in the chart
 * forever, because there is no honest way to fill it in later.
 *
 * Authenticated by a shared secret rather than a session: no human is present.
 * Compared in constant time, and the endpoint says nothing useful to a caller
 * who fails the check.
 */
export async function POST(request: Request) {
  const secret = env().CRON_SECRET;
  if (!secret) {
    return NextResponse.json({ error: 'Not configured.' }, { status: 503 });
  }

  const provided = request.headers.get('authorization')?.replace(/^Bearer\s+/i, '') ?? '';
  if (!safeEqual(provided, secret)) {
    return NextResponse.json({ error: 'Not authorized.' }, { status: 401 });
  }

  try {
    /*
     * Cached balances, not live ones. Making four banks answer the phone
     * measured at 55 of 60 seconds — one institution alone took 34 — which is
     * more than a scheduled function is allowed. Plaid's cached figures are
     * hours old at worst, and a snapshot that exists beats a perfect one that
     * timed out: a missed day is a permanent gap in the net-worth chart.
     */
    const { results, classification, snapshots, subscriptions } = await syncAndClassify(
      undefined,
      { live: false },
    );
    const prunedSessions = await pruneExpiredSessions();
    // Non-fatal: stored levels still answer every question about a past
    // period, so a benchmark outage costs freshness and nothing else.
    const benchmark = await refreshBenchmark();
    // Last, so it judges fully classified and fully detected state.
    const notified = await evaluateNotifications();

    // Counts only — never balances, merchants or account names (spec §18).
    return NextResponse.json({
      ok: true,
      institutions: results.length,
      failed: results.filter((r) => r.failed).length,
      snapshots,
      transactionsAdded: results.reduce((n, r) => n + r.transactionsAdded, 0),
      uncategorized: classification.uncategorized,
      transferPairs: classification.transferPairs,
      prunedSessions,
      benchmarkPrices: benchmark.stored,
      benchmarkOk: benchmark.ok,
      subscriptions: subscriptions.detected,
      subscriptionsConsidered: subscriptions.considered,
      notificationsCreated: notified.created,
    });
  } catch (error) {
    /*
     * Someone opened the app as the job started. Not a failure: a skipped run
     * costs a few hours of freshness and the sync that displaced it is doing
     * the same work. Reported as ok so the platform does not retry into the
     * run that is already going.
     */
    if (error instanceof SyncBusyError) {
      return NextResponse.json({ ok: true, skipped: 'a sync was already running' });
    }
    console.error('[cron] daily job failed:', error instanceof Error ? error.name : 'unknown');
    return NextResponse.json({ error: 'Job failed.' }, { status: 500 });
  }
}

/** Vercel Cron issues GET; the behaviour is identical. */
export const GET = POST;
