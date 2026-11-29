import { NextResponse } from 'next/server';
import { asc } from 'drizzle-orm';
import { db } from '@/db';
import {
  accounts,
  accountSnapshots,
  categories,
  categorizationRules,
  subscriptions,
  transactions,
} from '@/db/schema';
import { requireUnlockedApi } from '@/lib/auth/api-guard';
import { env } from '@/lib/env';
import { todayInTimeZone } from '@/lib/dates';

/**
 * Exports all non-secret financial tables as a downloadable JSON backup.
 * Never includes Plaid tokens, crypto keys, sessions, or passkey credentials.
 */
export async function GET(request: Request) {
  const auth = await requireUnlockedApi(request, 'export-backup', 10);
  if ('response' in auth) return auth.response;

  const [
    accountRows,
    snapshotRows,
    transactionRows,
    categoryRows,
    ruleRows,
    subscriptionRows,
  ] = await Promise.all([
    db.select().from(accounts).orderBy(asc(accounts.createdAt)),
    db.select().from(accountSnapshots).orderBy(asc(accountSnapshots.date)),
    db.select().from(transactions).orderBy(asc(transactions.date)),
    db.select().from(categories).orderBy(asc(categories.sortOrder)),
    db.select().from(categorizationRules).orderBy(asc(categorizationRules.priority)),
    db.select().from(subscriptions).orderBy(asc(subscriptions.merchant)),
  ]);

  const payload = {
    exportedAt: new Date().toISOString(),
    version: 1,
    data: {
      accounts: accountRows,
      accountSnapshots: snapshotRows,
      transactions: transactionRows,
      categories: categoryRows,
      categorizationRules: ruleRows,
      subscriptions: subscriptionRows,
    },
  };

  const json = JSON.stringify(
    payload,
    (_key, value) => (typeof value === 'bigint' ? value.toString() : value),
    2,
  );

  const today = todayInTimeZone(env().SLOPE_TZ);
  const filename = `slope-backup-${today}.json`;

  return new NextResponse(json, {
    status: 200,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Disposition': `attachment; filename="${filename}"`,
      'Cache-Control': 'no-store',
    },
  });
}
