import { describe, expect, it } from 'vitest';
import { computeNetWorth, roleOf, type NetWorthAccount } from '../compute';
import { format, sum } from '@/lib/money';

const acc = (o: Partial<NetWorthAccount> = {}): NetWorthAccount => ({
  id: 'a1',
  name: 'Checking',
  type: 'depository',
  currentBalance: 100000n,
  currency: 'USD',
  ...o,
});

describe('assets minus liabilities (spec §25)', () => {
  it('adds depository and investment balances', () => {
    const result = computeNetWorth([
      acc({ id: 'a', name: 'Checking', type: 'depository', currentBalance: 481932n }),
      acc({ id: 'b', name: 'Brokerage', type: 'investment', currentBalance: 1245041n }),
    ]);
    expect(result.status).toBe('ok');
    if (result.status !== 'ok') return;
    expect(result.assets.minor).toBe(1726973n);
    expect(result.liabilities.minor).toBe(0n);
    expect(result.netWorth.minor).toBe(1726973n);
  });

  it('subtracts a credit-card balance', () => {
    // The institution reports the amount owed as positive; the flip happens
    // here, once, where it can be seen.
    const result = computeNetWorth([
      acc({ id: 'a', name: 'Checking', type: 'depository', currentBalance: 481932n }),
      acc({ id: 'b', name: 'Rewards Card', type: 'credit', currentBalance: 128431n }),
    ]);
    expect(result.status).toBe('ok');
    if (result.status !== 'ok') return;
    expect(result.netWorth.minor).toBe(353501n);
    expect(format(result.netWorth)).toBe('$3,535.01');
  });

  it('subtracts a loan balance', () => {
    const result = computeNetWorth([
      acc({ id: 'a', type: 'depository', currentBalance: 500000n }),
      acc({ id: 'b', name: 'Auto Loan', type: 'loan', currentBalance: 2321133n }),
    ]);
    expect(result.status).toBe('ok');
    if (result.status !== 'ok') return;
    expect(result.netWorth.minor).toBe(-1821133n);
  });

  it('reconciles exactly with the displayed account list', () => {
    // This is the property the spec names: the total a user sees must be the
    // sum of the rows they see, with no rounding or omission in between.
    const accounts = [
      acc({ id: 'a', name: 'Checking', type: 'depository', currentBalance: 65680n }),
      acc({ id: 'b', name: 'Savings', type: 'depository', currentBalance: 1250000n }),
      acc({ id: 'c', name: '401k', type: 'investment', currentBalance: 2363198n }),
      acc({ id: 'd', name: 'Card', type: 'credit', currentBalance: 41000n }),
      acc({ id: 'e', name: 'Student Loan', type: 'loan', currentBalance: 1875042n }),
    ];
    const result = computeNetWorth(accounts);
    expect(result.status).toBe('ok');
    if (result.status !== 'ok') return;

    expect(result.entries).toHaveLength(accounts.length);
    const fromRows = sum(result.entries.map((e) => e.contribution), 'USD');
    expect(fromRows.minor).toBe(result.netWorth.minor);
  });

  it('handles a zero balance without treating it as missing', () => {
    const result = computeNetWorth([acc({ currentBalance: 0n })]);
    expect(result.status).toBe('ok');
    if (result.status !== 'ok') return;
    expect(result.netWorth.minor).toBe(0n);
  });

  it('survives amounts beyond Number.MAX_SAFE_INTEGER', () => {
    const result = computeNetWorth([
      acc({ id: 'a', type: 'depository', currentBalance: 9007199254740993n }),
      acc({ id: 'b', type: 'credit', currentBalance: 1n }),
    ]);
    expect(result.status).toBe('ok');
    if (result.status !== 'ok') return;
    expect(result.netWorth.minor).toBe(9007199254740992n);
  });
});

describe('account roles', () => {
  it('classifies the types Slope knows', () => {
    expect(roleOf('depository')).toBe('asset');
    expect(roleOf('investment')).toBe('asset');
    expect(roleOf('brokerage')).toBe('asset');
    expect(roleOf('credit')).toBe('liability');
    expect(roleOf('loan')).toBe('liability');
  });

  it('refuses to classify a type it does not know', () => {
    expect(roleOf('other')).toBeNull();
    expect(roleOf('crypto_exchange')).toBeNull();
  });
});

describe('refusing to answer (a wrong number is worse than a missing one)', () => {
  it('declines when there are no accounts', () => {
    const result = computeNetWorth([]);
    expect(result.status).toBe('unavailable');
  });

  it('declines on an account type it cannot count, and names it', () => {
    const result = computeNetWorth([
      acc({ id: 'a', name: 'Checking' }),
      acc({ id: 'b', name: 'Mystery Account', type: 'other' }),
    ]);
    expect(result.status).toBe('unavailable');
    if (result.status !== 'unavailable') return;
    expect(result.accounts).toEqual(['Mystery Account']);
    expect(result.reason).toMatch(/guess/i);
  });

  it('declines when a balance is missing rather than treating it as zero', () => {
    const result = computeNetWorth([
      acc({ id: 'a', name: 'Checking' }),
      acc({ id: 'b', name: 'Quiet Account', currentBalance: null }),
    ]);
    expect(result.status).toBe('unavailable');
    if (result.status !== 'unavailable') return;
    expect(result.accounts).toEqual(['Quiet Account']);
  });

  it('declines when a currency is missing', () => {
    const result = computeNetWorth([acc({ name: 'Unlabelled', currency: null })]);
    expect(result.status).toBe('unavailable');
  });

  it('declines to mix currencies rather than inventing a rate (spec §25)', () => {
    const result = computeNetWorth([
      acc({ id: 'a', name: 'US Checking', currency: 'USD', currentBalance: 100000n }),
      acc({ id: 'b', name: 'UK Current', currency: 'GBP', currentBalance: 100000n }),
    ]);
    expect(result.status).toBe('unavailable');
    if (result.status !== 'unavailable') return;
    expect(result.reason).toContain('GBP');
    expect(result.reason).toContain('USD');
    expect(result.reason).toMatch(/conversion model/i);
  });
});
