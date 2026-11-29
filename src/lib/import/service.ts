import 'server-only';
import { and, asc, eq, gte, lte } from 'drizzle-orm';
import { db } from '@/db';
import { accounts, imports, transactions } from '@/db/schema';
import { applyClassification } from '@/lib/categories/apply';
import { toTable } from './csv';
import { normalizeRows, type DateOrder, type RowProblem } from './normalize';
import { matchingProfiles, profileById, type ImportProfile } from './profiles';
import { reconcile, summarize, type ReconciledRow } from './dedupe';

export interface StagedImport {
  rows: ReconciledRow[];
  problems: RowProblem[];
  malformed: { line: number; cells: number }[];
  dateOrderAmbiguous: boolean;
}

/** Exported so callers can distinguish a bad file from a bug. */
export class ImportError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ImportError';
  }
}

export function detectProfiles(csv: string): { profiles: ImportProfile[]; headers: string[] } {
  const table = toTable(csv);
  return { profiles: matchingProfiles(table.headers), headers: table.headers };
}

/**
 * Parse, normalize and reconcile a file, then hold the result for review.
 *
 * Reconciliation only compares against the chosen account, and only across the
 * date span the file covers — a statement for June cannot duplicate anything
 * from August, and narrowing the comparison avoids inventing matches out of
 * unrelated history that happens to share an amount.
 */
export async function stageImport(opts: {
  filename: string;
  csv: string;
  profileId: string;
  accountId: string;
  dateOrder?: DateOrder;
}): Promise<{ importId: string; staged: StagedImport }> {
  const profile = profileById(opts.profileId);
  if (!profile) throw new ImportError(`Unknown format: ${opts.profileId}`);

  const [account] = await db
    .select()
    .from(accounts)
    .where(eq(accounts.id, opts.accountId))
    .limit(1);
  if (!account) throw new ImportError('No such account.');

  const currency = account.currency ?? 'USD';
  const table = toTable(opts.csv);
  const normalized = normalizeRows(table.rows, profile, {
    currency,
    dateOrder: opts.dateOrder,
  });

  if (normalized.rows.length === 0) {
    throw new ImportError('No rows in this file could be read. Check the format selection.');
  }

  const dates = normalized.rows.map((r) => r.date).sort();
  const existing = await db
    .select({
      id: transactions.id,
      date: transactions.date,
      amount: transactions.amount,
      description: transactions.originalDescription,
      merchantName: transactions.merchantName,
    })
    .from(transactions)
    .where(
      and(
        eq(transactions.accountId, opts.accountId),
        gte(transactions.date, dates[0]),
        lte(transactions.date, dates[dates.length - 1]),
      ),
    );

  const reconciled = reconcile(
    normalized.rows.map((r) => ({
      line: r.line,
      date: r.date,
      amount: r.amount,
      description: r.description,
    })),
    existing,
  );

  const staged: StagedImport = {
    rows: reconciled,
    problems: normalized.problems,
    malformed: table.malformed,
    dateOrderAmbiguous: normalized.dateOrderAmbiguous,
  };

  const [row] = await db
    .insert(imports)
    .values({
      filename: opts.filename,
      profileId: profile.id,
      accountId: opts.accountId,
      currency,
      dateOrder: opts.dateOrder ?? 'auto',
      status: 'preview',
      // bigint does not survive JSON, so amounts are stored as strings.
      staged: JSON.parse(
        JSON.stringify(staged, (_key, value) =>
          typeof value === 'bigint' ? value.toString() : value,
        ),
      ),
    })
    .returning();

  return { importId: row.id, staged };
}

export function readStaged(raw: unknown): StagedImport {
  const parsed = raw as StagedImport;
  return {
    ...parsed,
    rows: parsed.rows.map((r) => ({
      ...r,
      candidate: { ...r.candidate, amount: BigInt(r.candidate.amount as unknown as string) },
    })),
  };
}

/**
 * Apply a staged import.
 *
 * Only rows the owner accepted are written. Each gets a synthetic provider id
 * derived from the import and line number, so the unique constraint that
 * protects Plaid sync protects this too: applying the same import twice cannot
 * insert a row twice.
 */
export async function applyImport(
  importId: string,
  includePossibleDuplicates: boolean,
): Promise<{ imported: number; skipped: number }> {
  const [record] = await db.select().from(imports).where(eq(imports.id, importId)).limit(1);
  if (!record) throw new ImportError('No such import.');
  if (record.status !== 'preview') throw new ImportError('This import has already been resolved.');

  const staged = readStaged(record.staged);

  let imported = 0;
  let skipped = 0;

  for (const row of staged.rows) {
    const accept =
      row.verdict.kind === 'new' ||
      (row.verdict.kind === 'possible' && includePossibleDuplicates);

    if (!accept) {
      skipped += 1;
      continue;
    }

    await db
      .insert(transactions)
      .values({
        accountId: record.accountId,
        providerTransactionId: `csv:${record.id}:${row.candidate.line}`,
        originalDescription: row.candidate.description,
        merchantName: null,
        amount: row.candidate.amount,
        currency: record.currency,
        date: row.candidate.date,
        pending: false,
        source: 'csv',
        importId: record.id,
      })
      .onConflictDoNothing({ target: transactions.providerTransactionId });
    imported += 1;
  }

  await db
    .update(imports)
    .set({
      status: 'applied',
      rowsImported: imported,
      rowsSkipped: skipped,
      appliedAt: new Date(),
    })
    .where(eq(imports.id, importId));

  // Imported rows arrive uncategorized; classification and transfer matching
  // must see them alongside everything else.
  await applyClassification();

  return { imported, skipped };
}

export async function discardImport(importId: string): Promise<void> {
  await db.update(imports).set({ status: 'discarded' }).where(eq(imports.id, importId));
}

export async function listImports() {
  return db
    .select({ imp: imports, accountName: accounts.name })
    .from(imports)
    .innerJoin(accounts, eq(accounts.id, imports.accountId))
    .orderBy(asc(imports.createdAt));
}

export { summarize };
