import { afterAll, describe, expect, it } from 'vitest';
import { LOCK_SYNC, withAdvisoryLock } from '@/lib/db/lock';
import { closeDatabase, resetDatabase } from './helpers/db';

afterAll(closeDatabase);

/**
 * Two syncs running at once share one Plaid cursor and can lose a page of
 * transactions between them, silently. These assert the lock that prevents it
 * against the real database — an in-process flag would pass a test like this
 * while still failing across instances.
 */
describe('only one sync runs at a time', () => {
  it('declines the second caller rather than queueing it', async () => {
    await resetDatabase();
    let firstRunning = false;
    let secondRan = false;

    const first = withAdvisoryLock(LOCK_SYNC, async () => {
      firstRunning = true;
      // Long enough that the second attempt lands squarely inside it.
      await new Promise((resolve) => setTimeout(resolve, 150));
      firstRunning = false;
      return 'first';
    });

    // Wait until the first has definitely taken the lock.
    while (!firstRunning) await new Promise((resolve) => setTimeout(resolve, 5));

    const second = await withAdvisoryLock(LOCK_SYNC, async () => {
      secondRan = true;
      return 'second';
    });

    expect(second.ran).toBe(false);
    expect(secondRan).toBe(false);

    const firstOutcome = await first;
    expect(firstOutcome).toEqual({ ran: true, result: 'first' });
  });

  it('releases the lock so the next caller can run', async () => {
    const one = await withAdvisoryLock(LOCK_SYNC, async () => 'one');
    const two = await withAdvisoryLock(LOCK_SYNC, async () => 'two');
    expect(one).toEqual({ ran: true, result: 'one' });
    expect(two).toEqual({ ran: true, result: 'two' });
  });

  it('releases the lock even when the work throws', async () => {
    await expect(
      withAdvisoryLock(LOCK_SYNC, async () => {
        throw new Error('sync blew up');
      }),
    ).rejects.toThrow('sync blew up');

    // If the lock leaked, this would report ran: false.
    const after = await withAdvisoryLock(LOCK_SYNC, async () => 'recovered');
    expect(after).toEqual({ ran: true, result: 'recovered' });
  });
});
