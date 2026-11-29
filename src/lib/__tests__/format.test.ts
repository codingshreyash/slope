import { describe, expect, it } from 'vitest';
import { formatAgo, formatDay, formatPercent, formatRelativeDay } from '../format';

describe('dates', () => {
  it('drops the year only inside the reference year', () => {
    expect(formatDay('2026-09-28', '2026-09-30')).toBe('Sep 28');
    expect(formatDay('2025-12-31', '2026-01-02')).toBe('Dec 31, 2025');
  });

  it('names recent days relative to today', () => {
    expect(formatRelativeDay('2026-09-28', '2026-09-28')).toBe('Today');
    expect(formatRelativeDay('2026-09-27', '2026-09-28')).toBe('Yesterday');
    expect(formatRelativeDay('2026-09-24', '2026-09-28')).toBe('Thursday');
    expect(formatRelativeDay('2026-09-01', '2026-09-28')).toBe('Sep 1');
  });

  it('never moves a financial date across midnight', () => {
    // Formatting in a local zone west of UTC would print Sep 30.
    expect(formatDay('2026-10-01', '2026-10-01')).toBe('Oct 1');
  });
});

describe('sync freshness', () => {
  const now = new Date('2026-09-28T12:00:00Z');
  it('is coarse', () => {
    expect(formatAgo(new Date('2026-09-28T11:59:30Z'), now)).toBe('just now');
    expect(formatAgo(new Date('2026-09-28T11:56:00Z'), now)).toBe('4m ago');
    expect(formatAgo(new Date('2026-09-28T09:00:00Z'), now)).toBe('3h ago');
    expect(formatAgo(new Date('2026-09-26T09:00:00Z'), now)).toBe('2d ago');
  });
});

describe('percentages', () => {
  it('uses a real minus and one decimal', () => {
    expect(formatPercent(-0.01434)).toBe('−1.4%');
    expect(formatPercent(0.175, { signed: true })).toBe('+17.5%');
  });

  it('does not sign a figure that rounds to zero', () => {
    expect(formatPercent(-0.0004, { signed: true })).toBe('0.0%');
  });
});
