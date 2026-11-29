/**
 * Money — exact arithmetic in minor units.
 *
 * Invariant (docs/engineering-principles.md #1): no monetary value is ever a JavaScript number.
 * Every amount is a bigint count of minor units plus an explicit currency.
 * This module is the ONLY place monetary arithmetic happens.
 *
 * Floats appear in exactly two places, both at the edge and both harmless:
 *   - `ratio()`, which returns a display-only proportion
 *   - `format()`, which formats the integer part for grouping separators
 */

export class CurrencyMismatchError extends Error {
  constructor(a: string, b: string) {
    super(
      `Refusing to combine ${a} and ${b}. Slope has no conversion model, ` +
        `so mixing currencies would silently produce a wrong number.`,
    );
    this.name = 'CurrencyMismatchError';
  }
}

export class MoneyParseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'MoneyParseError';
  }
}

export interface Money {
  /** Amount in minor units. Positive = into the account, negative = out. */
  readonly minor: bigint;
  /** ISO 4217 code, uppercase. */
  readonly currency: string;
}

/** Minor-unit exponents for currencies Slope may encounter. Default is 2. */
const EXPONENTS: Readonly<Record<string, number>> = {
  BHD: 3,
  CLP: 0,
  ISK: 0,
  JOD: 3,
  JPY: 0,
  KRW: 0,
  KWD: 3,
  OMR: 3,
  TND: 3,
  VND: 0,
};

function exponentOf(currency: string): number {
  return EXPONENTS[currency.toUpperCase()] ?? 2;
}

function normalizeCurrency(currency: string): string {
  const c = currency.toUpperCase();
  if (!/^[A-Z]{3}$/.test(c)) {
    throw new MoneyParseError(`Not an ISO 4217 currency code: ${currency}`);
  }
  return c;
}

export function money(minor: bigint | number, currency: string): Money {
  if (typeof minor === 'number') {
    if (!Number.isSafeInteger(minor)) {
      throw new MoneyParseError(
        `Minor units must be an exact integer, got ${minor}. ` +
          `Use fromDecimal() to convert a decimal amount.`,
      );
    }
    return { minor: BigInt(minor), currency: normalizeCurrency(currency) };
  }
  return { minor, currency: normalizeCurrency(currency) };
}

export function zero(currency: string): Money {
  return money(0n, currency);
}

/**
 * Parse a decimal amount into minor units without ever touching a float.
 *
 * Accepts a string, or a number that is stringified first (Plaid returns
 * amounts as JSON numbers; `String(12.34)` round-trips exactly for any value
 * a JSON parser produced, so this is safe — but a string is always preferred).
 *
 * Extra precision beyond the currency exponent is rounded half-away-from-zero,
 * however many digits arrive. Brokerages legitimately report a computed market
 * value to seven or more places (Fidelity sends 1273.8599796), and rounding
 * that to the cent is well defined. An earlier version capped the fractional
 * digits as a sanity check; the cap caught no real mistakes and rejected real
 * money, which failed a whole sync rather than the one value.
 */
export function fromDecimal(value: string | number, currency: string): Money {
  const cur = normalizeCurrency(currency);
  const raw = typeof value === 'number' ? String(value) : value.trim();

  const match = /^([+-]?)(\d*)(?:\.(\d*))?$/.exec(raw);
  if (!match || (match[2] === '' && (match[3] ?? '') === '')) {
    throw new MoneyParseError(`Not a decimal amount: ${JSON.stringify(value)}`);
  }
  if (raw.includes('e') || raw.includes('E')) {
    throw new MoneyParseError(`Refusing exponential notation for money: ${raw}`);
  }

  const sign = match[1] === '-' ? -1n : 1n;
  const intPart = match[2] === '' ? '0' : match[2];
  const fracPart = match[3] ?? '';

  const exp = exponentOf(cur);
  const kept = fracPart.slice(0, exp).padEnd(exp, '0');
  const dropped = fracPart.slice(exp);

  let minor = BigInt(intPart + kept);
  // Half away from zero, decided on the dropped digits only.
  if (dropped.length > 0 && dropped[0] >= '5') minor += 1n;

  return { minor: sign * minor, currency: cur };
}

function assertSame(a: Money, b: Money): void {
  if (a.currency !== b.currency) throw new CurrencyMismatchError(a.currency, b.currency);
}

export function add(a: Money, b: Money): Money {
  assertSame(a, b);
  return { minor: a.minor + b.minor, currency: a.currency };
}

export function subtract(a: Money, b: Money): Money {
  assertSame(a, b);
  return { minor: a.minor - b.minor, currency: a.currency };
}

export function negate(a: Money): Money {
  return { minor: -a.minor, currency: a.currency };
}

export function abs(a: Money): Money {
  return { minor: a.minor < 0n ? -a.minor : a.minor, currency: a.currency };
}

/**
 * Sum a list. An empty list has no inferable currency, so one must be given.
 */
export function sum(items: readonly Money[], currency?: string): Money {
  if (items.length === 0) {
    if (!currency) {
      throw new MoneyParseError('sum() of an empty list needs an explicit currency.');
    }
    return zero(currency);
  }
  return items.reduce((acc, m) => add(acc, m), zero(currency ?? items[0].currency));
}

export function isZero(a: Money): boolean {
  return a.minor === 0n;
}

export function compare(a: Money, b: Money): -1 | 0 | 1 {
  assertSame(a, b);
  return a.minor < b.minor ? -1 : a.minor > b.minor ? 1 : 0;
}

export function equals(a: Money, b: Money): boolean {
  return a.currency === b.currency && a.minor === b.minor;
}

/**
 * Scale by a rational factor, exactly. Used for percentages and allocations
 * where a float multiply would drift.
 */
export function scale(a: Money, numerator: bigint, denominator: bigint): Money {
  if (denominator === 0n) throw new MoneyParseError('scale() by zero denominator');
  const product = a.minor * numerator;
  // Round half away from zero without leaving bigint.
  const q = product / denominator;
  const r = product % denominator;
  const twice = (r < 0n ? -r : r) * 2n;
  const den = denominator < 0n ? -denominator : denominator;
  if (twice >= den) {
    const dir = (product < 0n) !== (denominator < 0n) ? -1n : 1n;
    return { minor: q + dir, currency: a.currency };
  }
  return { minor: q, currency: a.currency };
}

/**
 * Split an amount into parts whose sum is EXACTLY the original.
 *
 * Uses largest-remainder: every part gets its floor share, and the leftover
 * minor units are handed out one at a time to the parts with the largest
 * remainders. This is what makes transaction splits reconcile to the cent
 * (spec §25) no matter what weights the user picks.
 */
export function allocate(a: Money, weights: readonly bigint[]): Money[] {
  if (weights.length === 0) throw new MoneyParseError('allocate() needs at least one weight');
  if (weights.some((w) => w < 0n)) throw new MoneyParseError('allocate() weights must be >= 0');

  const total = weights.reduce((s, w) => s + w, 0n);
  if (total === 0n) throw new MoneyParseError('allocate() weights must not sum to zero');

  const sign = a.minor < 0n ? -1n : 1n;
  const magnitude = sign * a.minor;

  const shares = weights.map((w) => (magnitude * w) / total);
  const remainders = weights.map((w, i) => ({
    i,
    rem: magnitude * w - shares[i] * total,
  }));

  let leftover = magnitude - shares.reduce((s, x) => s + x, 0n);
  remainders.sort((x, y) => (y.rem === x.rem ? x.i - y.i : y.rem > x.rem ? 1 : -1));
  for (let k = 0; leftover > 0n; k++, leftover--) {
    shares[remainders[k % remainders.length].i] += 1n;
  }

  return shares.map((s) => ({ minor: sign * s, currency: a.currency }));
}

export function splitEvenly(a: Money, parts: number): Money[] {
  if (!Number.isInteger(parts) || parts < 1) {
    throw new MoneyParseError(`splitEvenly() needs a positive integer, got ${parts}`);
  }
  return allocate(a, Array.from({ length: parts }, () => 1n));
}

/**
 * Display-only proportion. Returns a float, so never feed it back into money
 * arithmetic — use scale() for that.
 */
export function ratio(a: Money, b: Money): number {
  assertSame(a, b);
  if (b.minor === 0n) return Number.NaN;
  return Number(a.minor) / Number(b.minor);
}

/** Decimal string, exact, no grouping. `-1234n` USD -> "-12.34" */
export function toDecimalString(a: Money): string {
  const exp = exponentOf(a.currency);
  const neg = a.minor < 0n;
  const digits = (neg ? -a.minor : a.minor).toString().padStart(exp + 1, '0');
  const intPart = digits.slice(0, digits.length - exp) || '0';
  const frac = exp === 0 ? '' : '.' + digits.slice(digits.length - exp);
  return `${neg ? '-' : ''}${intPart}${frac}`;
}

export interface FormatOptions {
  /** Drop the minor units entirely: $91,240 rather than $91,240.00. */
  readonly compactCents?: boolean;
  /** Always render a leading + for positive values. */
  readonly signed?: boolean;
  /**
   * From a million up, "$1.24M". Below that the whole-dollar figure is short
   * enough to read and more exact, so it is left alone.
   */
  readonly compact?: boolean;
  readonly locale?: string;
}

/**
 * Format for display. The integer part goes through Intl for grouping
 * separators; the minor units are appended from the exact bigint, so no
 * precision is lost even for amounts beyond Number.MAX_SAFE_INTEGER.
 */
export function format(a: Money, opts: FormatOptions = {}): string {
  const { compactCents = false, signed = false, compact = false, locale = 'en-US' } = opts;
  const exp = exponentOf(a.currency);
  const neg = a.minor < 0n;
  /*
   * A real minus sign, not a hyphen: it is the width of the plus sign, so a
   * column of signed amounts stays aligned, and it does not break a line.
   */
  const sign = neg ? '\u2212' : signed && a.minor > 0n ? '+' : '';

  const unit = 10n ** BigInt(exp);
  const magnitude = neg ? -a.minor : a.minor;
  if (compact && magnitude >= 1_000_000n * unit) {
    // Hundredths of a million, rounded half up, from the exact integer.
    const step = 10_000n * unit;
    const hundredths = (magnitude + step / 2n) / step;
    const text = `${hundredths / 100n}.${String(hundredths % 100n).padStart(2, '0')}`;
    const symbol = new Intl.NumberFormat(locale, { style: 'currency', currency: a.currency })
      .formatToParts(0)
      .find((p) => p.type === 'currency')?.value ?? a.currency;
    return `${sign}${symbol}${text}M`;
  }

  let minor = neg ? -a.minor : a.minor;
  if (compactCents && exp > 0) {
    const div = 10n ** BigInt(exp);
    const rem = minor % div;
    minor = minor / div + (rem * 2n >= div ? 1n : 0n);
  }

  const shownExp = compactCents ? 0 : exp;
  const digits = minor.toString().padStart(shownExp + 1, '0');
  const intDigits = digits.slice(0, digits.length - shownExp) || '0';
  const fracDigits = shownExp === 0 ? '' : digits.slice(digits.length - shownExp);

  const grouped = formatGrouped(BigInt(intDigits), a.currency, locale);

  const withFraction = fracDigits ? insertFraction(grouped, fracDigits, locale) : grouped;
  return sign + withFraction;
}

/**
 * Group an exact integer with Intl.
 *
 * `Intl.NumberFormat.format` accepts a bigint and has since ES2020; the lib
 * types still describe only `number`, which is why this used to read
 * `format(BigInt(x) as unknown as number)`. In the one module whose whole
 * premise is that money never becomes a `number`, a cast asserting that it
 * does is the wrong thing to have to explain. The narrowing is contained here
 * instead, with the reason attached.
 */
function formatGrouped(value: bigint, currency: string, locale: string): string {
  const formatter = new Intl.NumberFormat(locale, {
    style: 'currency',
    currency,
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  }) as Intl.NumberFormat & { format(value: bigint): string };
  return formatter.format(value);
}

function insertFraction(formatted: string, fracDigits: string, locale: string): string {
  const decimalSep =
    new Intl.NumberFormat(locale)
      .formatToParts(1.1)
      .find((p) => p.type === 'decimal')?.value ?? '.';
  // Append after the final run of digits, so trailing currency codes survive.
  const lastDigit = formatted.search(/\d(?!.*\d)/s);
  return (
    formatted.slice(0, lastDigit + 1) + decimalSep + fracDigits + formatted.slice(lastDigit + 1)
  );
}

/**
 * A chart axis label: "$185k", "$1.2M", "$940".
 *
 * Display-only, like `format` and `ratio` — the y extremes beside a chart are
 * a sense of scale, not a figure to reconcile against, and four significant
 * digits at the edge of a 342-unit drawing would be read as precision the
 * label does not have. Rounding is done on the exact integer all the same.
 */
export function formatAxis(a: Money, locale = 'en-US'): string {
  const exp = exponentOf(a.currency);
  const unit = 10n ** BigInt(exp);
  const neg = a.minor < 0n;
  const magnitude = neg ? -a.minor : a.minor;
  const symbol =
    new Intl.NumberFormat(locale, { style: 'currency', currency: a.currency })
      .formatToParts(0)
      .find((p) => p.type === 'currency')?.value ?? a.currency;
  const sign = neg ? '−' : '';

  if (magnitude >= 1_000_000n * unit) {
    const step = 100_000n * unit; // tenths of a million
    const tenths = (magnitude + step / 2n) / step;
    return `${sign}${symbol}${tenths / 10n}.${tenths % 10n}M`;
  }
  if (magnitude >= 1_000n * unit) {
    const step = 1_000n * unit;
    return `${sign}${symbol}${(magnitude + step / 2n) / step}k`;
  }
  return format({ minor: a.minor, currency: a.currency }, { compactCents: true, locale });
}
