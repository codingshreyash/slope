import { describe, expect, it } from 'vitest';
import { classifyInvestmentFlow, toSlopeSign } from '../flows';

const txn = (type: string, subtype: string, amount = 100) => ({ type, subtype, amount });

describe('what counts as the owner adding or removing money', () => {
  it('treats deposits and contributions as contributions', () => {
    expect(classifyInvestmentFlow(txn('cash', 'deposit', -1000))).toBe('contribution');
    expect(classifyInvestmentFlow(txn('cash', 'contribution', -1000))).toBe('contribution');
  });

  it('treats a withdrawal as a withdrawal', () => {
    expect(classifyInvestmentFlow(txn('cash', 'withdrawal', 1000))).toBe('withdrawal');
  });

  it('treats buys and sells as internal', () => {
    // Buying shares moves value from cash to securities inside the account.
    // Counting it as a contribution would erase real performance.
    expect(classifyInvestmentFlow(txn('buy', 'buy'))).toBe('internal');
    expect(classifyInvestmentFlow(txn('sell', 'sell'))).toBe('internal');
    expect(classifyInvestmentFlow(txn('buy', 'dividend reinvestment'))).toBe('internal');
  });

  it('treats a dividend as return, not a contribution', () => {
    // The holdings produced it. Calling it money the owner added would
    // subtract the account's own earnings from its measured return.
    expect(classifyInvestmentFlow(txn('cash', 'dividend', -50))).toBe('internal');
    expect(classifyInvestmentFlow(txn('cash', 'interest', -12))).toBe('internal');
    expect(classifyInvestmentFlow(txn('cash', 'long-term capital gain', -300))).toBe('internal');
  });

  it('treats fees as internal, so they reduce return rather than flattering it', () => {
    expect(classifyInvestmentFlow(txn('fee', 'account fee', 25))).toBe('internal');
    expect(classifyInvestmentFlow(txn('fee', 'management fee', 25))).toBe('internal');
  });
});

describe('ambiguity resolves toward understating return (spec §7)', () => {
  it('calls an unexplained inflow a contribution', () => {
    // Negative in Plaid's convention means money arrived. Counting it as a
    // contribution subtracts it from measured return — the safe direction.
    expect(classifyInvestmentFlow(txn('transfer', 'transfer', -5000))).toBe('contribution');
    expect(classifyInvestmentFlow(txn('mystery', 'unknown', -5000))).toBe('contribution');
  });

  it('does NOT call an unexplained outflow a withdrawal', () => {
    // A withdrawal is added back when measuring return, so a wrong guess here
    // would inflate performance. Internal is the conservative reading.
    expect(classifyInvestmentFlow(txn('transfer', 'transfer', 5000))).toBe('internal');
    expect(classifyInvestmentFlow(txn('mystery', 'unknown', 5000))).toBe('internal');
  });

  it('is case-insensitive about Plaid’s strings', () => {
    expect(classifyInvestmentFlow(txn('CASH', 'DEPOSIT', -100))).toBe('contribution');
    expect(classifyInvestmentFlow(txn('Buy', 'Buy'))).toBe('internal');
  });
});

describe('sign convention', () => {
  it('flips Plaid’s convention exactly once', () => {
    // Plaid: positive means money left the account.
    expect(toSlopeSign(1000)).toBe(-1000);
    expect(toSlopeSign(-1000)).toBe(1000);
    expect(toSlopeSign(0)).toBe(0);
  });
});

describe('the real Fidelity mix', () => {
  it('classifies this deployment’s actual transaction types', () => {
    // 143 buys, 102 dividends, 20 sells, 12 deposits, 2 contributions,
    // 2 dividend reinvestments, 1 withdrawal.
    const counts = { contribution: 0, withdrawal: 0, internal: 0 };
    const ledger = [
      ...Array(143).fill(txn('buy', 'buy', 500)),
      ...Array(102).fill(txn('cash', 'dividend', -20)),
      ...Array(20).fill(txn('sell', 'sell', -500)),
      ...Array(12).fill(txn('cash', 'deposit', -1000)),
      ...Array(2).fill(txn('cash', 'contribution', -2000)),
      ...Array(2).fill(txn('buy', 'dividend reinvestment', 20)),
      txn('cash', 'withdrawal', 300),
    ];
    for (const t of ledger) counts[classifyInvestmentFlow(t)] += 1;

    expect(counts.contribution).toBe(14); // 12 deposits + 2 contributions
    expect(counts.withdrawal).toBe(1);
    expect(counts.internal).toBe(267); // everything the account did on its own
  });
});
