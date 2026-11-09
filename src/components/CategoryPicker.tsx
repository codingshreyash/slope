'use client';

import { useRef, useState, useTransition } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { addRule, setCategory } from '@/app/(app)/transactions/actions';

interface CategoryOption {
  slug: string;
  name: string;
  kind: string;
}

/**
 * Choose a category (spec §10). A tap is a save.
 *
 * After a change, two follow-ups appear, both optional: make it a rule for
 * everything like this transaction, and — when working through a queue of
 * uncategorized ones — go straight to the next. Clearing three unknown charges
 * is then about six taps, not a trip back to the list for each.
 */
export function CategoryPicker({
  transactionId,
  currentSlug,
  categories,
  suggestedRule,
  nextUncategorizedId,
}: {
  transactionId: string;
  currentSlug: string;
  categories: CategoryOption[];
  suggestedRule: string;
  nextUncategorizedId: string | null;
}) {
  const [selected, setSelected] = useState(currentSlug);
  const [saved, setSaved] = useState(false);
  const [failed, setFailed] = useState(false);
  const [editingMatch, setEditingMatch] = useState(false);
  const [match, setMatch] = useState(suggestedRule);
  const [ruleResult, setRuleResult] = useState<number | null>(null);
  const [pending, startTransition] = useTransition();
  const chipRefs = useRef<(HTMLButtonElement | null)[]>([]);
  /** Which chip the keyboard is on. Not the same as which is chosen. */
  const [focusedIndex, setFocusedIndex] = useState(() => {
    const i = categories.findIndex((c) => c.slug === currentSlug);
    return i === -1 ? 0 : i;
  });

  /**
   * Arrows move focus; Space or Enter chooses. Manual selection, not
   * select-on-move.
   *
   * Moving the selection with the arrow key is the more common radio pattern
   * and it is wrong here: choosing writes to the server, so arrowing across
   * twelve categories would be twelve writes, and `choose` refuses while one
   * is in flight — so a second press would simply be swallowed. ARIA's
   * authoring practices allow manual selection for exactly this reason, where
   * selecting has a cost beyond moving.
   */
  const onGroupKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const last = categories.length - 1;
    let next: number | null = null;

    switch (event.key) {
      case 'ArrowRight':
      case 'ArrowDown':
        next = focusedIndex === last ? 0 : focusedIndex + 1;
        break;
      case 'ArrowLeft':
      case 'ArrowUp':
        next = focusedIndex === 0 ? last : focusedIndex - 1;
        break;
      case 'Home':
        next = 0;
        break;
      case 'End':
        next = last;
        break;
      case ' ':
      case 'Enter': {
        const target = categories[focusedIndex];
        if (!target) return;
        event.preventDefault();
        choose(target.slug);
        return;
      }
      default:
        return;
    }

    event.preventDefault();
    setFocusedIndex(next);
    chipRefs.current[next]?.focus();
  };
  const router = useRouter();

  const choose = (slug: string) => {
    if (slug === selected || pending) return;
    const previous = selected;
    setSelected(slug); // Optimistic: the chip moves under the finger.
    setFailed(false);
    setRuleResult(null);
    startTransition(async () => {
      try {
        await setCategory(transactionId, slug);
        setSaved(true);
        // Saving can file other charges from this merchant too, so "Next"
        // is re-read rather than trusted from before the tap.
        router.refresh();
      } catch {
        setSelected(previous);
        setFailed(true);
      }
    });
  };

  const makeRule = () => {
    startTransition(async () => {
      try {
        const { matched } = await addRule(selected, match);
        setRuleResult(matched);
      } catch {
        setFailed(true);
      }
    });
  };

  const ruleUseful = saved && !['transfer', 'uncategorized'].includes(selected);
  const selectedName = categories.find((c) => c.slug === selected)?.name ?? '';

  return (
    <section className="mt-8">
      <h2 className="mb-2 px-1 text-[13px] font-medium text-text-secondary">Category</h2>
      {/*
        A radio group is one tab stop with arrows moving inside it. Every chip
        was its own tab stop, so crossing a dozen categories took a dozen tabs
        and the arrow keys did nothing — the roles said radiogroup while the
        behaviour was a row of buttons.
      */}
      <div
        className="flex flex-wrap gap-2"
        role="radiogroup"
        aria-label="Category"
        onKeyDown={onGroupKeyDown}
      >
        {categories.map((category, i) => {
          const active = selected === category.slug;
          return (
            <button
              key={category.slug}
              type="button"
              role="radio"
              ref={(el) => {
                chipRefs.current[i] = el;
              }}
              // Roving: one tab stop, on wherever the keyboard last was, so
              // Tab enters and leaves the group rather than walking through it.
              tabIndex={i === focusedIndex ? 0 : -1}
              aria-checked={active}
              onClick={() => {
                setFocusedIndex(i);
                choose(category.slug);
              }}
              className={`h-9 rounded-full px-3.5 text-[14px] transition-colors ${
                active ? 'bg-brand font-medium text-on-brand' : 'bg-card text-text-secondary active:bg-card-active'
              }`}
            >
              {category.name}
            </button>
          );
        })}
      </div>

      <p role="status" className="mt-2 min-h-5 px-1 text-[13px] text-text-muted">
        {failed ? (
          <span className="text-negative">Could not save. Try again.</span>
        ) : pending ? (
          'Saving…'
        ) : saved ? (
          'Saved'
        ) : null}
      </p>

      {ruleUseful && ruleResult === null && (
        <div className="mt-2 rounded-xl bg-card px-4 py-3">
          <p className="text-body text-text">
            Always file{' '}
            {editingMatch ? (
              <input
                value={match}
                onChange={(e) => setMatch(e.target.value)}
                aria-label="Text to match"
                autoFocus
                className="mx-0.5 w-40 rounded-md bg-card-active px-2 py-0.5 text-body text-text outline-none focus:ring-2 focus:ring-brand/60"
              />
            ) : (
              <button type="button" onClick={() => setEditingMatch(true)} className="underline decoration-text-muted underline-offset-4">
                “{match}”
              </button>
            )}{' '}
            as {selectedName}?
          </p>
          <p className="mt-0.5 text-[13px] text-text-muted">Includes past transactions. Tap the text to change what matches.</p>
          <button
            type="button"
            onClick={makeRule}
            disabled={pending || !match.trim()}
            className="mt-3 inline-flex h-9 items-center rounded-full bg-card-active px-4 text-[13px] font-medium text-text disabled:opacity-50"
          >
            Make it a rule
          </button>
        </div>
      )}

      {ruleResult !== null && (
        <p className="mt-2 px-1 text-[13px] text-text-secondary">
          {/* This transaction was set by hand, which a rule never overrides, so
              the count is of the others the rule picked up. */}
          {ruleResult > 0
            ? `Rule added. It also filed ${ruleResult} other transaction${ruleResult === 1 ? '' : 's'} as ${selectedName}.`
            : `Rule added. Future matches will be filed as ${selectedName}.`}
        </p>
      )}

      {saved && nextUncategorizedId && (
        <Link
          href={`/transactions/${nextUncategorizedId}`}
          className="mt-4 flex h-11 items-center justify-center rounded-xl bg-brand text-body font-medium text-on-brand active:opacity-80"
        >
          Next uncategorized
        </Link>
      )}
    </section>
  );
}
