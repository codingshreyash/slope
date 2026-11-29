import 'server-only';
import { sql } from '@/db';

/**
 * Run something while holding a Postgres advisory lock, or decline.
 *
 * Three things start a sync — the daily cron, the Sync button, and the refresh
 * that fires when the app is opened — and before this nothing stopped two of
 * them overlapping. That is not merely wasteful: both runs share one Plaid
 * transaction cursor and each advances it after committing its own page, so a
 * page fetched by one can be skipped by the other and never seen again.
 * Subscription detection upserts and then prunes, so a concurrent prune can
 * delete rows the other run has just written. Both failures are silent.
 *
 * The lock is taken on a *reserved* connection, which is the whole trick.
 * An advisory lock belongs to a session, and a pooled client hands the
 * connection back between queries — so a second caller could be given the same
 * connection and, because these locks are re-entrant within a session, take
 * the "same" lock again and run concurrently anyway. The first version of this
 * did exactly that and its own test caught it. Reserving pins one connection
 * for the duration, so the lock means what it says.
 *
 * `pg_try_advisory_lock` rather than the blocking form: the second caller
 * should be told a sync is already running, not queued behind a minute of
 * network calls whose work it would then repeat. Releasing happens in
 * `finally`, and the server drops the lock anyway if the connection dies —
 * which is the property a flag in application memory cannot offer.
 */
export type LockOutcome<T> = { ran: true; result: T } | { ran: false };

/**
 * Lock identifiers.
 *
 * Postgres advisory locks share one flat 64-bit namespace across the whole
 * database, so they are listed here rather than derived from a string, and a
 * number must never be reused for a different purpose.
 */
export const LOCK_SYNC = 8_421_001;

export async function withAdvisoryLock<T>(
  key: number,
  run: () => Promise<T>,
): Promise<LockOutcome<T>> {
  const reserved = await sql.reserve();

  let locked = false;
  try {
    const [row] = await reserved<{ locked: boolean }[]>`
      select pg_try_advisory_lock(${key}) as locked
    `;
    locked = row?.locked === true;
    if (!locked) return { ran: false };

    return { ran: true, result: await run() };
  } finally {
    if (locked) {
      await reserved`select pg_advisory_unlock(${key})`;
    }
    reserved.release();
  }
}
