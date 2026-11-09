import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { db } from '@/db';
import { institutions, plaidItems } from '@/db/schema';
import { getSyncStatus } from '@/lib/insights';
import { closeDatabase, resetDatabase } from './helpers/db';

afterAll(closeDatabase);
beforeEach(resetDatabase);

async function connection(lastSuccessfulSync: Date | null, name: string) {
  const [institution] = await db
    .insert(institutions)
    .values({ plaidInstitutionId: `ins_${name}`, name })
    .returning();
  await db.insert(plaidItems).values({
    institutionId: institution.id,
    providerItemId: `item_${name}`,
    accessToken: 'v1.sealed',
    status: 'active',
    lastSuccessfulSync,
  });
}

const hoursAgo = (h: number) => new Date(Date.now() - h * 3_600_000);

/**
 * Home renders this as "Updated 2h ago" — a claim about the figures on the
 * page, which is only as current as its stalest input.
 */
describe('sync freshness describes the whole page', () => {
  it('reports the oldest connection, not the newest', async () => {
    await connection(hoursAgo(1), 'fresh');
    await connection(hoursAgo(72), 'stale');

    const status = await getSyncStatus();
    expect(status.connections).toBe(2);
    // Taking the newest read "updated an hour ago" with a connection three
    // days behind.
    const age = (Date.now() - (status.lastSynced as Date).getTime()) / 3_600_000;
    expect(age).toBeGreaterThan(70);
  });

  it('reports nothing when a connection has never synced', async () => {
    await connection(hoursAgo(1), 'fresh');
    await connection(null, 'never');

    const status = await getSyncStatus();
    expect(status.lastSynced).toBeNull();
  });

  it('reports the time when every connection is current', async () => {
    await connection(hoursAgo(2), 'one');
    await connection(hoursAgo(1), 'two');

    const status = await getSyncStatus();
    expect(status.lastSynced).not.toBeNull();
  });
});
