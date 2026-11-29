import { describe, expect, it } from 'vitest';
import {
  CurrencyMismatchError,
  MoneyParseError,
  abs,
  add,
  allocate,
  equals,
  format,
  fromDecimal,
  money,
  negate,
  ratio,
  scale,
  splitEvenly,
  subtract,
  sum,
  toDecimalString,
  zero,
} from '../money';

const usd = (minor: number) => money(minor, 'USD');

describe('fromDecimal', () => {
  it('parses ordinary amounts exactly', () => {
    expect(fromDecimal('12.34', 'USD').minor).toBe(1234n);
    expect(fromDecimal('-12.34', 'USD').minor).toBe(-1234n);
    expect(fromDecimal('0.01', 'USD').minor).toBe(1n);
    expect(fromDecimal('1000000.00', 'USD').minor).toBe(100000000n);
  });

  it('handles the float values that break naive Math.round(x * 100)', () => {
    // 1.005 * 100 === 100.49999999999999 in IEEE 754, so Math.round gives 100.
    expect(fromDecimal('1.005', 'USD').minor).toBe(101n);
    expect(fromDecimal('8.165', 'USD').minor).toBe(817n);
    expect(fromDecimal('1.775', 'USD').minor).toBe(178n);
  });

  it('rounds half away from zero, symmetrically', () => {
    expect(fromDecimal('2.345', 'USD').minor).toBe(235n);
    expect(fromDecimal('-2.345', 'USD').minor).toBe(-235n);
    expect(fromDecimal('2.344', 'USD').minor).toBe(234n);
  });

  it('rounds high-precision values rather than rejecting them', () => {
    // Fidelity reports computed market values to seven decimal places. An
    // earlier digit cap rejected these and took the entire sync down with it.
    expect(fromDecimal('1273.8599796', 'USD').minor).toBe(127386n);
    expect(fromDecimal('25365.1659132', 'USD').minor).toBe(2536517n);
    expect(fromDecimal('4499.9754046', 'USD').minor).toBe(449998n);
    expect(fromDecimal('0.0000001', 'USD').minor).toBe(0n);
    expect(fromDecimal('-1967.7801416', 'USD').minor).toBe(-196778n);
  });

  it('respects currency exponents', () => {
    expect(fromDecimal('1234', 'JPY').minor).toBe(1234n);
    expect(fromDecimal('1234.6', 'JPY').minor).toBe(1235n);
    expect(fromDecimal('1.234', 'KWD').minor).toBe(1234n);
  });

  it('accepts partial forms', () => {
    expect(fromDecimal('.5', 'USD').minor).toBe(50n);
    expect(fromDecimal('5', 'USD').minor).toBe(500n);
    expect(fromDecimal('5.', 'USD').minor).toBe(500n);
  });

  it('accepts numbers, since Plaid returns JSON numbers', () => {
    expect(fromDecimal(12.34, 'USD').minor).toBe(1234n);
    expect(fromDecimal(-0.99, 'USD').minor).toBe(-99n);
  });

  it('refuses input that is not a money value', () => {
    expect(() => fromDecimal('abc', 'USD')).toThrow(MoneyParseError);
    expect(() => fromDecimal('', 'USD')).toThrow(MoneyParseError);
    expect(() => fromDecimal('1e5', 'USD')).toThrow(MoneyParseError);
    expect(() => fromDecimal('1.2.3', 'USD')).toThrow(MoneyParseError);
  });

  it('refuses a non-integer minor unit', () => {
    expect(() => money(12.5, 'USD')).toThrow(MoneyParseError);
  });
});

describe('arithmetic', () => {
  it('adds and subtracts exactly', () => {
    expect(add(usd(1234), usd(866)).minor).toBe(2100n);
    expect(subtract(usd(1234), usd(2000)).minor).toBe(-766n);
  });

  it('survives amounts beyond Number.MAX_SAFE_INTEGER', () => {
    const huge = money(9007199254740993n, 'USD'); // 2^53 + 1
    expect(add(huge, usd(1)).minor).toBe(9007199254740994n);
  });

  it('negates and absolutes', () => {
    expect(negate(usd(-500)).minor).toBe(500n);
    expect(abs(usd(-500)).minor).toBe(500n);
    expect(abs(usd(500)).minor).toBe(500n);
  });

  it('sums, including the empty case', () => {
    expect(sum([usd(100), usd(250), usd(-50)]).minor).toBe(300n);
    expect(sum([], 'USD').minor).toBe(0n);
    expect(() => sum([])).toThrow(MoneyParseError);
  });

  it('scales by an exact ratio, rounding half away from zero', () => {
    expect(scale(usd(1000), 1n, 3n).minor).toBe(333n);
    expect(scale(usd(1000), 2n, 3n).minor).toBe(667n);
    expect(scale(usd(-1000), 2n, 3n).minor).toBe(-667n);
    expect(scale(usd(100), 1n, 8n).minor).toBe(13n); // 12.5 -> 13
  });
});

describe('currency mixing (spec §25)', () => {
  it('refuses to combine currencies rather than guessing a rate', () => {
    const a = money(100, 'USD');
    const b = money(100, 'EUR');
    expect(() => add(a, b)).toThrow(CurrencyMismatchError);
    expect(() => subtract(a, b)).toThrow(CurrencyMismatchError);
    expect(() => ratio(a, b)).toThrow(CurrencyMismatchError);
    expect(() => sum([a, b])).toThrow(CurrencyMismatchError);
  });

  it('treats currency codes case-insensitively but validates the shape', () => {
    expect(equals(money(1n, 'usd'), money(1n, 'USD'))).toBe(true);
    expect(() => money(1n, 'US')).toThrow(MoneyParseError);
    expect(() => money(1n, 'DOLLARS')).toThrow(MoneyParseError);
  });
});

describe('allocate — splits must reconcile exactly (spec §25)', () => {
  it('distributes an indivisible amount without losing a cent', () => {
    const parts = splitEvenly(usd(1000), 3);
    expect(parts.map((p) => p.minor)).toEqual([334n, 333n, 333n]);
    expect(sum(parts).minor).toBe(1000n);
  });

  it('reconciles for every split count from 1 to 25, at awkward amounts', () => {
    for (const amount of [1, 7, 99, 1234, 100000, 8675309]) {
      for (let n = 1; n <= 25; n++) {
        const parts = splitEvenly(usd(amount), n);
        expect(parts).toHaveLength(n);
        expect(sum(parts).minor).toBe(BigInt(amount));
      }
    }
  });

  it('reconciles for weighted splits', () => {
    const parts = allocate(usd(10000), [1n, 1n, 1n, 1n, 1n, 1n, 1n]);
    expect(sum(parts).minor).toBe(10000n);
    const uneven = allocate(usd(9999), [3n, 5n, 91n]);
    expect(sum(uneven).minor).toBe(9999n);
  });

  it('preserves sign for refunds and outflows', () => {
    const parts = splitEvenly(usd(-1000), 3);
    expect(sum(parts).minor).toBe(-1000n);
    expect(parts.every((p) => p.minor < 0n)).toBe(true);
  });

  it('rejects degenerate weights', () => {
    expect(() => allocate(usd(100), [])).toThrow(MoneyParseError);
    expect(() => allocate(usd(100), [0n, 0n])).toThrow(MoneyParseError);
    expect(() => allocate(usd(100), [-1n, 2n])).toThrow(MoneyParseError);
    expect(() => splitEvenly(usd(100), 0)).toThrow(MoneyParseError);
  });
});

describe('display', () => {
  it('round-trips through a decimal string', () => {
    expect(toDecimalString(usd(-1234))).toBe('-12.34');
    expect(toDecimalString(usd(5))).toBe('0.05');
    expect(toDecimalString(money(1234n, 'JPY'))).toBe('1234');
    expect(fromDecimal(toDecimalString(usd(918240)), 'USD').minor).toBe(918240n);
  });

  it('formats with grouping', () => {
    expect(format(usd(9124000))).toBe('$91,240.00');
    expect(format(usd(9124000), { compactCents: true })).toBe('$91,240');
    expect(format(usd(-48200))).toBe('\u2212$482.00');
    expect(format(usd(184200), { signed: true, compactCents: true })).toBe('+$1,842');
    expect(format(zero('USD'))).toBe('$0.00');
  });

  it('rounds when hiding cents rather than truncating', () => {
    expect(format(usd(99999), { compactCents: true })).toBe('$1,000');
    expect(format(usd(99949), { compactCents: true })).toBe('$999');
  });

  it('compacts from a million up, exactly', () => {
    expect(format(usd(124_482_300), { compact: true })).toBe('$1.24M');
    expect(format(usd(124_500_000), { compact: true })).toBe('$1.25M');
    expect(format(usd(-250_000_000), { compact: true })).toBe('\u2212$2.50M');
    // Below a million the whole figure is shorter to read than to decode.
    expect(format(usd(98_765_400), { compact: true, compactCents: true })).toBe('$987,654');
  });

  it('formats large values without float drift', () => {
    expect(format(money(900719925474099300n, 'USD'))).toBe('$9,007,199,254,740,993.00');
  });

  it('gives a display-only ratio', () => {
    expect(ratio(usd(48200), usd(36700))).toBeCloseTo(1.31335, 5);
  });
});
