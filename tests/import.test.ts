/**
 * CSV import against real Postgres.
 *
 * The property that matters: importing the same statement twice must not
 * duplicate history (spec §25). Everything else here exists to make sure the
 * first import is right, since a wrong import is what the second one would
 * faithfully reproduce.
 */

import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { db } from '@/db';
import { accounts, imports, institutions, plaidItems, transactions } from '@/db/schema';
import { applyImport, readStaged, stageImport, summarize } from '@/lib/import/service';
import { sealAccessToken } from '@/lib/plaid/token';
import { closeDatabase, resetDatabase } from './helpers/db';

const STATEMENT = `Transaction Date,Posted Date,Card No.,Description,Category,Debit,Credit
2026-05-02,2026-05-03,5848,WHOLE FOODS MKT,Groceries,84.21,
2026-05-04,2026-05-05,5848,SPOTIFY USA,Entertainment,11.99,
2026-05-09,2026-05-10,5848,"AMAZON MKTPLACE, SEATTLE WA",Merchandise,52.10,
2026-05-15,2026-05-16,5848,PAYROLL DEPOSIT,Income,,2549.22
`;

async function makeAccount(): Promise<string> {
  const [institution] = await db
    .insert(institutions)
    .values({ plaidInstitutionId: 'ins_import', name: 'Test Bank' })
    .returning();
  const [item] = await db
    .insert(plaidItems)
    .values({
      institutionId: institution.id,
      providerItemId: 'item_import',
      accessToken: sealAccessToken('access-test'),
    })
    .returning();
  const [account] = await db
    .insert(accounts)
    .values({
      plaidItemId: item.id,
      providerAccountId: 'acc_import',
      name: 'Checking',
      type: 'depository',
      currency: 'USD',
      currentBalance: 100000n,
    })
    .returning();
  return account.id;
}

const stage = (accountId: string, csv = STATEMENT, filename = 'statement.csv') =>
  stageImport({ filename, csv, profileId: 'capital_one', accountId });

beforeEach(resetDatabase);
afterAll(closeDatabase);

describe('a first import', () => {
  it('stages every readable row as new', async () => {
    const accountId = await makeAccount();
    const { staged } = await stage(accountId);

    const summary = summarize(staged.rows);
    expect(summary.total).toBe(4);
    expect(summary.neu).toBe(4);
    expect(summary.duplicates).toBe(0);
  });

  it('writes nothing until it is applied', async () => {
    const accountId = await makeAccount();
    await stage(accountId);
    expect(await db.select().from(transactions)).toHaveLength(0);
  });

  it('applies the rows with the right signs and provenance', async () => {
    const accountId = await makeAccount();
    const { importId } = await stage(accountId);
    const result = await applyImport(importId, false);

    expect(result.imported).toBe(4);

    const rows = await db.select().from(transactions).orderBy(transactions.date);
    expect(rows).toHaveLength(4);
    expect(rows.map((r) => r.amount)).toEqual([-8421n, -1199n, -5210n, 254922n]);
    expect(rows.every((r) => r.source === 'csv')).toBe(true);
    expect(rows.every((r) => r.importId === importId)).toBe(true);
  });

  it('keeps a comma inside a quoted description intact', async () => {
    const accountId = await makeAccount();
    const { importId } = await stage(accountId);
    await applyImport(importId, false);

    const [row] = await db
      .select()
      .from(transactions)
      .where(eq(transactions.amount, -5210n));
    expect(row.originalDescription).toBe('AMAZON MKTPLACE, SEATTLE WA');
  });
});

describe('importing the same file twice (spec §25)', () => {
  it('finds every row already held on the second pass', async () => {
    const accountId = await makeAccount();
    const first = await stage(accountId);
    await applyImport(first.importId, false);

    const second = await stage(accountId);
    const summary = summarize(second.staged.rows);

    expect(summary.duplicates).toBe(4);
    expect(summary.neu).toBe(0);
  });

  it('adds nothing when the second import is applied', async () => {
    const accountId = await makeAccount();
    const first = await stage(accountId);
    await applyImport(first.importId, false);

    const second = await stage(accountId);
    const result = await applyImport(second.importId, false);

    expect(result.imported).toBe(0);
    expect(result.skipped).toBe(4);
    expect(await db.select().from(transactions)).toHaveLength(4);
  });

  it('does not double the totals', async () => {
    const accountId = await makeAccount();
    const first = await stage(accountId);
    await applyImport(first.importId, false);
    const before = (await db.select().from(transactions)).reduce((s, r) => s + r.amount, 0n);

    const second = await stage(accountId);
    await applyImport(second.importId, false);
    const after = (await db.select().from(transactions)).reduce((s, r) => s + r.amount, 0n);

    expect(after).toBe(before);
  });

  it('cannot be applied twice, even by replaying the same staged import', async () => {
    const accountId = await makeAccount();
    const { importId } = await stage(accountId);
    await applyImport(importId, false);

    await expect(applyImport(importId, false)).rejects.toThrow(/already been resolved/i);
    expect(await db.select().from(transactions)).toHaveLength(4);
  });

  it('still imports rows the first file did not contain', async () => {
    const accountId = await makeAccount();
    const first = await stage(accountId);
    await applyImport(first.importId, false);

    const extended = `${STATEMENT}2026-05-28,2026-05-29,5848,NEW CHARGE,Other,19.00,\n`;
    const second = await stage(accountId, extended);
    const result = await applyImport(second.importId, false);

    expect(result.imported).toBe(1);
    expect(await db.select().from(transactions)).toHaveLength(5);
  });
});

describe('reconciling against transactions Plaid already synced', () => {
  it('recognises a synced transaction as already held', async () => {
    const accountId = await makeAccount();
    await db.insert(transactions).values({
      accountId,
      providerTransactionId: 'plaid_1',
      originalDescription: 'WHOLE FOODS',
      amount: -8421n,
      currency: 'USD',
      date: '2026-05-02',
    });

    const { staged } = await stage(accountId);
    const summary = summarize(staged.rows);
    expect(summary.duplicates).toBe(1);
    expect(summary.neu).toBe(3);
  });

  it('holds back a near-miss for the owner instead of importing it', async () => {
    // Same amount, two days apart — a settlement-date difference or a genuine
    // second purchase. Slope does not decide that on its own.
    const accountId = await makeAccount();
    await db.insert(transactions).values({
      accountId,
      providerTransactionId: 'plaid_1',
      originalDescription: 'WHOLE FOODS MKT',
      amount: -8421n,
      currency: 'USD',
      date: '2026-05-04',
    });

    const { importId, staged } = await stage(accountId);
    expect(summarize(staged.rows).possible).toBe(1);

    const result = await applyImport(importId, false);
    expect(result.imported).toBe(3); // the uncertain one is left out
    expect(result.skipped).toBe(1);
  });

  it('imports an uncertain row when the owner opts in', async () => {
    const accountId = await makeAccount();
    await db.insert(transactions).values({
      accountId,
      providerTransactionId: 'plaid_1',
      originalDescription: 'WHOLE FOODS MKT',
      amount: -8421n,
      currency: 'USD',
      date: '2026-05-04',
    });

    const { importId } = await stage(accountId);
    const result = await applyImport(importId, true);
    expect(result.imported).toBe(4);
  });
});

describe('rows that cannot be read', () => {
  it('reports them and imports the rest', async () => {
    const accountId = await makeAccount();
    const messy = `${STATEMENT}2026-05-20,2026-05-21,5848,BROKEN ROW
2026-05-22,2026-05-23,5848,ODD ENTRY,Other,12.00,12.00
`;
    const { importId, staged } = await stage(accountId, messy);

    expect(staged.malformed).toHaveLength(1); // the short row
    expect(staged.problems).toHaveLength(1); // debit and credit both filled
    expect(staged.problems[0].reason).toMatch(/cannot tell which/i);

    const result = await applyImport(importId, false);
    expect(result.imported).toBe(4);
  });

  it('refuses a file where nothing at all can be read', async () => {
    const accountId = await makeAccount();
    const wrong = 'Alpha,Beta\n1,2\n';
    await expect(stage(accountId, wrong)).rejects.toThrow(/could be read/i);
  });
});

describe('import history', () => {
  it('records what happened', async () => {
    const accountId = await makeAccount();
    const { importId } = await stage(accountId);
    await applyImport(importId, false);

    const [record] = await db.select().from(imports).where(eq(imports.id, importId));
    expect(record.status).toBe('applied');
    expect(record.rowsImported).toBe(4);
    expect(record.appliedAt).not.toBeNull();
  });
});
