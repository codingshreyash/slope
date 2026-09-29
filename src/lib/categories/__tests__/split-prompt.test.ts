import { describe, expect, it } from 'vitest';
import { wantsSplitPrompt, type SplitPromptCandidate } from '../split-prompt';

const today = '2026-09-29';
const dinner = (o: Partial<SplitPromptCandidate> = {}): SplitPromptCandidate => ({
  categorySlug: 'dining',
  amount: -18640n,
  date: '2026-09-25',
  dismissed: false,
  alreadySplit: false,
  ...o,
});

describe('asking whether a meal was shared', () => {
  it('asks about a recent dinner over $100', () => {
    expect(wantsSplitPrompt(dinner(), today)).toBe(true);
    expect(wantsSplitPrompt(dinner({ amount: -10000n }), today)).toBe(true);
  });

  it('does not ask about an ordinary meal', () => {
    expect(wantsSplitPrompt(dinner({ amount: -9999n }), today)).toBe(false);
  });

  it('does not ask about other kinds of spending, or money in', () => {
    expect(wantsSplitPrompt(dinner({ categorySlug: 'groceries' }), today)).toBe(false);
    expect(wantsSplitPrompt(dinner({ amount: 18640n }), today)).toBe(false);
  });

  it('stops asking once answered either way', () => {
    expect(wantsSplitPrompt(dinner({ dismissed: true }), today)).toBe(false);
    expect(wantsSplitPrompt(dinner({ alreadySplit: true }), today)).toBe(false);
  });

  it('does not dig up old dinners', () => {
    expect(wantsSplitPrompt(dinner({ date: '2026-07-01' }), today)).toBe(false);
  });
});
