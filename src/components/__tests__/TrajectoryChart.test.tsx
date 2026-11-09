// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, fireEvent } from '@testing-library/react';
import { TrajectoryChart, type ChartPoint } from '../TrajectoryChart';

afterEach(cleanup);

const points: ChartPoint[] = [
  { date: '2026-09-01', value: '16689706' },
  { date: '2026-09-02', value: '16606716' },
  { date: '2026-09-03', value: '16727800' },
];

const chart = () => screen.getByRole('img');

/**
 * The chart has no axis and no tick label by design, so pointer scrubbing was
 * the only way to read a value — leaving it conveying nothing at all to a
 * keyboard user, not even its endpoints.
 */
describe('TrajectoryChart keyboard access', () => {
  it('is focusable', () => {
    render(<TrajectoryChart points={points} currency="USD" />);
    expect(chart().getAttribute('tabindex')).toBe('0');
  });

  it('names both ends in its accessible label, since neither is drawn', () => {
    render(<TrajectoryChart points={points} currency="USD" />);
    const label = chart().getAttribute('aria-label') ?? '';
    expect(label).toContain('2026-09-01');
    expect(label).toContain('2026-09-03');
    expect(label).toMatch(/arrow keys/i);
  });

  it('reads the previous day on ArrowLeft, starting from the latest', () => {
    const onScrub = vi.fn();
    render(<TrajectoryChart points={points} currency="USD" onScrub={onScrub} />);
    fireEvent.keyDown(chart(), { key: 'ArrowLeft' });
    expect(onScrub).toHaveBeenCalledWith(points[1]);
  });

  it('moves forward on ArrowRight', () => {
    const onScrub = vi.fn();
    render(<TrajectoryChart points={points} currency="USD" onScrub={onScrub} />);
    fireEvent.keyDown(chart(), { key: 'ArrowLeft' });
    fireEvent.keyDown(chart(), { key: 'ArrowLeft' });
    fireEvent.keyDown(chart(), { key: 'ArrowRight' });
    expect(onScrub).toHaveBeenLastCalledWith(points[1]);
  });

  it('jumps to the ends with Home and End', () => {
    const onScrub = vi.fn();
    render(<TrajectoryChart points={points} currency="USD" onScrub={onScrub} />);
    fireEvent.keyDown(chart(), { key: 'Home' });
    expect(onScrub).toHaveBeenLastCalledWith(points[0]);
    fireEvent.keyDown(chart(), { key: 'End' });
    expect(onScrub).toHaveBeenLastCalledWith(points[2]);
  });

  it('stops at the first day rather than wrapping', () => {
    const onScrub = vi.fn();
    render(<TrajectoryChart points={points} currency="USD" onScrub={onScrub} />);
    for (let i = 0; i < 10; i++) fireEvent.keyDown(chart(), { key: 'ArrowLeft' });
    expect(onScrub).toHaveBeenLastCalledWith(points[0]);
  });

  it('lets go on Escape and on blur', () => {
    const onScrub = vi.fn();
    render(<TrajectoryChart points={points} currency="USD" onScrub={onScrub} />);
    fireEvent.keyDown(chart(), { key: 'ArrowLeft' });
    fireEvent.keyDown(chart(), { key: 'Escape' });
    expect(onScrub).toHaveBeenLastCalledWith(null);

    fireEvent.keyDown(chart(), { key: 'ArrowLeft' });
    fireEvent.blur(chart());
    expect(onScrub).toHaveBeenLastCalledWith(null);
  });

  it('leaves other keys to the page', () => {
    const onScrub = vi.fn();
    render(<TrajectoryChart points={points} currency="USD" onScrub={onScrub} />);
    const event = fireEvent.keyDown(chart(), { key: 'a' });
    // fireEvent returns false when preventDefault was called.
    expect(event).toBe(true);
    expect(onScrub).not.toHaveBeenCalled();
  });
});
