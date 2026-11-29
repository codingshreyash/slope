'use client';

import { useRef, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { setCategory } from '@/app/(app)/transactions/actions';

interface CategoryOption {
  slug: string;
  name: string;
  kind: string;
}

/**
 * Choose a category. A tap is a save.
 *
 * Only the chips now: making it a rule used to live here behind a "Make it a
 * rule" button, and is a switch on the page instead — a switch can be turned
 * off, which that button never could.
 */
export function CategoryPicker({
  transactionId,
  currentSlug,
  categories,
  size = 'md',
}: {
  transactionId: string;
  currentSlug: string;
  categories: CategoryOption[];
  /** `md` is the phone's 34px chip; `sm` is the laptop's 30px. */
  size?: 'sm' | 'md';
}) {
  const [selected, setSelected] = useState(currentSlug);
  const [failed, setFailed] = useState(false);
  const [pending, startTransition] = useTransition();
  const chipRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const router = useRouter();
  /** Which chip the keyboard is on. Not the same as which is chosen. */
  const [focusedIndex, setFocusedIndex] = useState(() => {
    const i = categories.findIndex((c) => c.slug === currentSlug);
    return i === -1 ? 0 : i;
  });

  const choose = (slug: string) => {
    if (slug === selected || pending) return;
    const previous = selected;
    setSelected(slug); // Optimistic: the chip fills under the finger.
    setFailed(false);
    startTransition(async () => {
      try {
        await setCategory(transactionId, slug);
        // Saving can file other charges from this merchant too, and the rule
        // switch below is labelled with the category, so the page is re-read.
        router.refresh();
      } catch {
        setSelected(previous);
        setFailed(true);
      }
    });
  };

  /**
   * Arrows move focus; Space or Enter chooses. Manual selection, not
   * select-on-move: choosing writes to the server, so arrowing across sixteen
   * categories would be sixteen writes, and `choose` refuses while one is in
   * flight, so most would simply be swallowed. ARIA's authoring practices
   * allow manual selection for exactly this case.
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

  const chip = size === 'sm' ? 'h-[30px] rounded-control px-2.5 text-secondary' : 'h-[34px] rounded-button px-3 text-compact';

  return (
    <>
      {/*
        A radio group is one tab stop with arrows moving inside it. Every chip
        was its own tab stop, so crossing a dozen categories took a dozen tabs
        and the arrow keys did nothing — the roles said radiogroup while the
        behaviour was a row of buttons.
      */}
      <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="Category" onKeyDown={onGroupKeyDown}>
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
              // Roving: one tab stop, wherever the keyboard last was, so Tab
              // enters and leaves the group rather than walking through it.
              tabIndex={i === focusedIndex ? 0 : -1}
              aria-checked={active}
              onClick={() => {
                setFocusedIndex(i);
                choose(category.slug);
              }}
              className={`border font-medium transition-colors ${chip} ${
                active
                  ? 'border-accent bg-accent-tint text-accent'
                  : 'border-outline text-text hover:border-text-muted'
              }`}
            >
              {category.name}
            </button>
          );
        })}
      </div>

      <p role="status" className="mt-2 min-h-5 text-secondary text-text-muted">
        {failed ? <span className="text-negative">Could not save. Try again.</span> : pending ? 'Saving…' : null}
      </p>
    </>
  );
}
