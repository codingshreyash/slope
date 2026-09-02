import { describe, expect, it } from 'vitest';
import {
  addDays,
  assertFinancialDate,
  daysBetween,
  monthBounds,
  todayInTimeZone,
} from '../dates';

describe('timezone boundaries (spec §25)', () => {
  it('assigns 11:58pm local to that local day, not the UTC day', () => {
    // 2026-03-14T23:58 in New York is already 2026-03-15 in UTC. The financial
    // day must be the 14th.
    const instant = new Date('2026-03-15T03:58:00Z');
    expect(todayInTimeZone('America/New_York', instant)).toBe('2026-03-14');
    expect(todayInTimeZone('UTC', instant)).toBe('2026-03-15');
  });

  it('assigns 12:02am local to the new local day', () => {
    const instant = new Date('2026-03-15T04:02:00Z');
    expect(todayInTimeZone('America/New_York', instant)).toBe('2026-03-15');
  });

  it('handles a zone ahead of UTC', () => {
    const instant = new Date('2026-03-14T22:30:00Z');
    expect(todayInTimeZone('Asia/Tokyo', instant)).toBe('2026-03-15');
    expect(todayInTimeZone('UTC', instant)).toBe('2026-03-14');
  });

  it('is correct across a daylight-saving transition', () => {
    // US DST began 2026-03-08. 06:30Z is 01:30 EST before, 02:30 EDT after.
    expect(todayInTimeZone('America/New_York', new Date('2026-03-08T06:30:00Z'))).toBe('2026-03-08');
    expect(todayInTimeZone('America/New_York', new Date('2026-03-09T06:30:00Z'))).toBe('2026-03-09');
  });

  it('does not drift across a year boundary', () => {
    expect(todayInTimeZone('America/New_York', new Date('2027-01-01T04:30:00Z'))).toBe('2026-12-31');
  });
});

describe('calendar arithmetic', () => {
  it('adds and subtracts days', () => {
    expect(addDays('2026-03-14', 1)).toBe('2026-03-15');
    expect(addDays('2026-03-14', -1)).toBe('2026-03-13');
    expect(addDays('2026-03-14', 0)).toBe('2026-03-14');
  });

  it('crosses month and year boundaries', () => {
    expect(addDays('2026-01-31', 1)).toBe('2026-02-01');
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
  });

  it('handles a leap year', () => {
    expect(addDays('2028-02-28', 1)).toBe('2028-02-29');
    expect(addDays('2028-02-29', 1)).toBe('2028-03-01');
  });

  it('is unaffected by daylight saving, because no timezone is involved', () => {
    // A naive local-Date implementation returns the same day here.
    expect(addDays('2026-03-07', 1)).toBe('2026-03-08');
    expect(addDays('2026-03-08', 1)).toBe('2026-03-09');
    expect(addDays('2026-11-01', 1)).toBe('2026-11-02');
  });

  it('measures whole days in both directions', () => {
    expect(daysBetween('2026-03-14', '2026-03-17')).toBe(3);
    expect(daysBetween('2026-03-17', '2026-03-14')).toBe(-3);
    expect(daysBetween('2026-03-14', '2026-03-14')).toBe(0);
    expect(daysBetween('2026-01-01', '2027-01-01')).toBe(365);
  });
});

describe('month bounds', () => {
  it('finds the first and last day', () => {
    expect(monthBounds('2026-03-14')).toEqual({ start: '2026-03-01', end: '2026-03-31' });
    expect(monthBounds('2026-04-01')).toEqual({ start: '2026-04-01', end: '2026-04-30' });
    expect(monthBounds('2026-02-10')).toEqual({ start: '2026-02-01', end: '2026-02-28' });
    expect(monthBounds('2028-02-10')).toEqual({ start: '2028-02-01', end: '2028-02-29' });
  });
});

describe('validation', () => {
  it('rejects anything that is not a plain calendar date', () => {
    expect(() => assertFinancialDate('2026-3-14')).toThrow();
    expect(() => assertFinancialDate('2026-03-14T00:00:00Z')).toThrow();
    expect(() => assertFinancialDate('')).toThrow();
    expect(assertFinancialDate('2026-03-14')).toBe('2026-03-14');
  });
});
