/**
 * Net worth.
 *
 * Assets minus liabilities, reconciling exactly with the account list the
 * owner can see (spec §25). The only interesting decisions are what counts as
 * which, and what to do when the answer cannot be computed honestly.
 *
 * Institutions report a credit-card or loan balance as a positive amount owed.
 * That sign is preserved on ingestion (see lib/plaid/normalize.ts) precisely so
 * the flip happens here, once, where it is visible.
 */

import { CurrencyMismatchError, add, money, subtract, zero, type Money } from '@/lib/money';

export type AccountRole = 'asset' | 'liability';

export interface NetWorthAccount {
  id: string;
  name: string;
  /** Plaid account type. */
  type: string;
  currentBalance: bigint | null;
  currency: string | null;
}

const ROLES: Readonly<Record<string, AccountRole>> = {
  depository: 'asset',
  investment: 'asset',
  brokerage: 'asset',
  credit: 'liability',
  loan: 'liability',
};

export function roleOf(type: string): AccountRole | null {
  return ROLES[type] ?? null;
}

export interface NetWorthBreakdownEntry {
  accountId: string;
  name: string;
  role: AccountRole;
  /** Signed contribution to net worth: liabilities are negative. */
  contribution: Money;
}

export type NetWorth =
  | {
      status: 'ok';
      netWorth: Money;
      assets: Money;
      liabilities: Money;
      entries: NetWorthBreakdownEntry[];
    }
  | {
      status: 'unavailable';
      /** Plain, specific, and safe to show the owner. */
      reason: string;
      /** Accounts responsible, so the message can name them. */
      accounts: string[];
    };

/**
 * Compute net worth, or explain why it cannot be.
 *
 * Refusing is a real outcome, not an error path to paper over. An account with
 * no reported balance, an unrecognised account type, or two currencies with no
 * conversion model each make the total a guess — and a wrong number is worse
 * than a missing one.
 */
export function computeNetWorth(accounts: readonly NetWorthAccount[]): NetWorth {
  if (accounts.length === 0) {
    return { status: 'unavailable', reason: 'No accounts are connected.', accounts: [] };
  }

  const unknownType = accounts.filter((a) => roleOf(a.type) === null);
  if (unknownType.length > 0) {
    return {
      status: 'unavailable',
      reason:
        'Some accounts have a type Slope does not know how to count — including them ' +
        'as an asset or a liability would be a guess.',
      accounts: unknownType.map((a) => a.name),
    };
  }

  const missingBalance = accounts.filter((a) => a.currentBalance === null || a.currency === null);
  if (missingBalance.length > 0) {
    return {
      status: 'unavailable',
      reason: 'Some accounts have not reported a balance.',
      accounts: missingBalance.map((a) => a.name),
    };
  }

  const currencies = new Set(accounts.map((a) => a.currency as string));
  if (currencies.size > 1) {
    return {
      status: 'unavailable',
      reason:
        `Accounts are held in ${[...currencies].sort().join(' and ')}. Slope has no ` +
        'conversion model, so combining them would produce a number that is not true ' +
        'in either currency.',
      accounts: accounts.map((a) => a.name),
    };
  }

  const currency = [...currencies][0];
  let assets = zero(currency);
  let liabilities = zero(currency);
  const entries: NetWorthBreakdownEntry[] = [];

  try {
    for (const account of accounts) {
      const balance = money(account.currentBalance as bigint, account.currency as string);
      const role = roleOf(account.type) as AccountRole;

      if (role === 'asset') {
        assets = add(assets, balance);
        entries.push({ accountId: account.id, name: account.name, role, contribution: balance });
      } else {
        liabilities = add(liabilities, balance);
        entries.push({
          accountId: account.id,
          name: account.name,
          role,
          contribution: { minor: -balance.minor, currency: balance.currency },
        });
      }
    }
  } catch (error) {
    if (error instanceof CurrencyMismatchError) {
      return {
        status: 'unavailable',
        reason: error.message,
        accounts: accounts.map((a) => a.name),
      };
    }
    throw error;
  }

  return {
    status: 'ok',
    netWorth: subtract(assets, liabilities),
    assets,
    liabilities,
    entries,
  };
}
