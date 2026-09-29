'use client';

import { useState, useTransition } from 'react';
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
      <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Category">
        {categories.map((category) => {
          const active = selected === category.slug;
          return (
            <button
              key={category.slug}
              type="button"
              role="radio"
              aria-checked={active}
              onClick={() => choose(category.slug)}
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
