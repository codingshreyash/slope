// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, fireEvent } from '@testing-library/react';

const setCategory = vi.fn();
const addRule = vi.fn();

vi.mock('next/navigation', async () => await import('../../../tests/stubs/next-navigation'));
vi.mock('@/app/(app)/transactions/actions', () => ({
  setCategory: (...args: unknown[]) => setCategory(...args),
  addRule: (...args: unknown[]) => addRule(...args),
}));

const { CategoryPicker } = await import('../CategoryPicker');

const categories = [
  { slug: 'dining', name: 'Dining', kind: 'spending' },
  { slug: 'groceries', name: 'Groceries', kind: 'spending' },
  { slug: 'transport', name: 'Transport', kind: 'spending' },
];

beforeEach(() => {
  setCategory.mockReset().mockResolvedValue(undefined);
});
afterEach(cleanup);

const picker = (current = 'dining') =>
  render(
    <CategoryPicker
      transactionId="t1"
      currentSlug={current}
      categories={categories}
      suggestedRule="WHOLE FOODS"
      nextUncategorizedId={null}
    />,
  );

const group = () => screen.getByRole('radiogroup');
const chips = () => screen.getAllByRole('radio');

const tabbable = () => chips().filter((c) => c.getAttribute('tabindex') === '0');

/**
 * The roles said radiogroup and the behaviour was a row of buttons: every chip
 * its own tab stop, arrows doing nothing. A dozen categories meant a dozen
 * tabs to cross the control.
 *
 * Arrows move focus and Space chooses — manual selection. Select-on-move is
 * the more common radio pattern and is wrong here: choosing writes to the
 * server, and `choose` refuses while a write is in flight, so arrowing across
 * the row would silently drop every press after the first.
 */
describe('CategoryPicker keyboard behaviour', () => {
  it('is a single tab stop, starting on the chosen category', () => {
    picker('dining');
    expect(tabbable()).toHaveLength(1);
    expect(tabbable()[0].textContent).toBe('Dining');
  });

  it('moves focus with arrow keys without choosing', () => {
    picker('dining');
    fireEvent.keyDown(group(), { key: 'ArrowRight' });
    expect(tabbable()[0].textContent).toBe('Groceries');
    expect(setCategory).not.toHaveBeenCalled();
  });

  it('chooses the focused category on Space', () => {
    picker('dining');
    fireEvent.keyDown(group(), { key: 'ArrowRight' });
    fireEvent.keyDown(group(), { key: ' ' });
    expect(setCategory).toHaveBeenCalledWith('t1', 'groceries');
  });

  it('wraps at the ends rather than stopping', () => {
    picker('dining');
    fireEvent.keyDown(group(), { key: 'ArrowLeft' });
    expect(tabbable()[0].textContent).toBe('Transport');
  });

  it('jumps to the ends with Home and End', () => {
    picker('groceries');
    fireEvent.keyDown(group(), { key: 'End' });
    expect(tabbable()[0].textContent).toBe('Transport');
    fireEvent.keyDown(group(), { key: 'Home' });
    expect(tabbable()[0].textContent).toBe('Dining');
  });

  it('does not drop presses while a save is in flight', () => {
    // The reason selection is manual: choose() refuses while pending, so
    // select-on-move would swallow everything after the first arrow.
    picker('dining');
    fireEvent.keyDown(group(), { key: 'ArrowRight' });
    fireEvent.keyDown(group(), { key: ' ' });
    fireEvent.keyDown(group(), { key: 'ArrowRight' });
    expect(tabbable()[0].textContent).toBe('Transport');
  });

  it('marks exactly one chip checked', () => {
    picker('groceries');
    const checked = chips().filter((c) => c.getAttribute('aria-checked') === 'true');
    expect(checked).toHaveLength(1);
    expect(checked[0].textContent).toBe('Groceries');
  });

  it('leaves unrelated keys to the page', () => {
    picker('dining');
    const notPrevented = fireEvent.keyDown(group(), { key: 'a' });
    expect(notPrevented).toBe(true);
    expect(setCategory).not.toHaveBeenCalled();
  });
});
