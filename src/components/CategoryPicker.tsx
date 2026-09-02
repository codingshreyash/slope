'use client';

import { useState } from 'react';
import { categorizeTransaction } from '@/app/(app)/transactions/actions';

interface CategoryOption {
  slug: string;
  name: string;
  kind: string;
}

/**
 * Choose a category, and optionally turn that choice into a rule (spec §10).
 *
 * The rule offer is a checkbox rather than a follow-up prompt: at the moment
 * someone corrects a café charge, they already know whether every charge like
 * it should follow. Asking later, after the third correction, is politer to
 * the app and ruder to the person.
 */
export function CategoryPicker({
  transactionId,
  currentSlug,
  categories,
  suggestedRule,
}: {
  transactionId: string;
  currentSlug: string;
  categories: CategoryOption[];
  suggestedRule: string;
}) {
  const [selected, setSelected] = useState(currentSlug);
  const [createRule, setCreateRule] = useState(false);
  const [ruleValue, setRuleValue] = useState(suggestedRule);

  const changed = selected !== currentSlug;
  // A rule for "transfer" or "uncategorized" would be a rule to know nothing.
  const ruleUseful = !['transfer', 'uncategorized'].includes(selected);

  return (
    <form action={categorizeTransaction} className="mt-4">
      <input type="hidden" name="transactionId" value={transactionId} />

      <fieldset className="rounded-xl border border-border bg-card px-5 py-4">
        <legend className="px-1 text-label uppercase tracking-wider text-text-muted">
          Category
        </legend>

        <div className="mt-2 flex flex-wrap gap-2">
          {categories.map((category) => (
            <label
              key={category.slug}
              className={`cursor-pointer rounded-lg border px-3 py-1.5 text-label font-medium transition-colors ${
                selected === category.slug
                  ? 'border-brand bg-brand text-on-brand'
                  : 'border-border bg-card-active text-text-secondary'
              }`}
            >
              <input
                type="radio"
                name="categorySlug"
                value={category.slug}
                checked={selected === category.slug}
                onChange={() => setSelected(category.slug)}
                className="sr-only"
              />
              {category.name}
            </label>
          ))}
        </div>

        {changed && ruleUseful && (
          <div className="mt-4 border-t border-border pt-4">
            <label className="flex items-start gap-2.5 text-body text-text">
              <input
                type="checkbox"
                name="createRule"
                checked={createRule}
                onChange={(e) => setCreateRule(e.target.checked)}
                className="mt-1 accent-brand"
              />
              <span>
                Always categorize matching transactions this way
                <span className="mt-0.5 block text-label text-text-muted">
                  Applies to past transactions too.
                </span>
              </span>
            </label>

            {createRule && (
              <input
                name="ruleValue"
                value={ruleValue}
                onChange={(e) => setRuleValue(e.target.value)}
                placeholder="Text to match"
                className="mt-3 w-full rounded-lg border border-border bg-surface px-3 py-2 text-body text-text outline-none placeholder:text-text-muted focus:border-brand"
              />
            )}
          </div>
        )}
      </fieldset>

      <button
        type="submit"
        disabled={!changed}
        className="mt-3 w-full rounded-lg bg-brand px-4 py-3 text-body font-medium text-on-brand transition-opacity active:opacity-80 disabled:opacity-40"
      >
        {changed ? 'Save category' : 'Category unchanged'}
      </button>
    </form>
  );
}
