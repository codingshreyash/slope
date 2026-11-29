'use client';

import Link from 'next/link';
import { useCallback, useEffect, useMemo, useRef, useState, useTransition } from 'react';
import type { TriageItem } from '@/lib/categories/types';
import { stripBankPrefix } from '@/lib/categories/format';
import { CategoryPicker } from '@/components/CategoryPicker';
import {
  removeSplit,
  skipTriageTransaction,
  splitTriageTransaction,
  triageTransaction,
} from '@/app/(app)/transactions/actions';

interface CategoryOption {
  slug: string;
  name: string;
  kind: string;
}

interface LastAction {
  item: TriageItem;
  kind: 'categorized' | 'skipped' | 'split';
  categoryName?: string;
  autoResolvedCount?: number;
}

const SWIPE_COMMIT_PX = 80;
const FLICK_MIN_PX = 36;
const FLICK_VELOCITY_PX_MS = 0.55;

/**
 * Tinder-style swipe triage deck for uncategorized transactions.
 *
 * Left = primary candidate, Right = secondary candidate, Down / s = skip.
 * Advances optimistically and keeps an Undo action in `role="status"`.
 */
export function TriageDeck({
  items,
  categories,
  backToListHref = '/transactions?filter=uncategorized',
}: {
  items: TriageItem[];
  categories: CategoryOption[];
  backToListHref?: string;
}) {
  const [dismissedIds, setDismissedIds] = useState<string[]>([]);
  const [createRule, setCreateRule] = useState(false);
  const [lastAction, setLastAction] = useState<LastAction | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [, startTransition] = useTransition();

  // Drag state
  const [dragX, setDragX] = useState(0);
  const [dragging, setDragging] = useState(false);
  const pointerRef = useRef<{
    id: number;
    startX: number;
    startY: number;
    startTime: number;
    lockedHorizontal: boolean;
  } | null>(null);

  const categoryNameBySlug = useMemo(
    () => new Map(categories.map((c) => [c.slug, c.name])),
    [categories],
  );

  const dismissedSet = useMemo(() => new Set(dismissedIds), [dismissedIds]);
  const remaining = useMemo(
    () => items.filter((item) => !dismissedSet.has(item.id)),
    [items, dismissedSet],
  );

  const current = remaining[0] ?? null;
  const totalCount = items.length;
  const currentPosition = totalCount > 0 ? Math.min(totalCount, totalCount - remaining.length + 1) : 0;

  const chooseCategory = useCallback(
    (item: TriageItem, categorySlug: string) => {
      const categoryName = categoryNameBySlug.get(categorySlug) ?? categorySlug;
      const shouldCreateRule = createRule;

      setDismissedIds((prev) => (prev.includes(item.id) ? prev : [...prev, item.id]));
      setCreateRule(false);
      setErrorMessage(null);
      setDragX(0);
      setDragging(false);
      setLastAction({ item, kind: 'categorized', categoryName });

      startTransition(async () => {
        try {
          const result = await triageTransaction({
            transactionId: item.id,
            categorySlug,
            createRule: shouldCreateRule,
            ruleValue: item.ruleSuggestion,
          });
          setLastAction((prev) =>
            prev && prev.item.id === item.id
              ? { ...prev, autoResolvedCount: result.autoResolvedCount }
              : prev,
          );
        } catch {
          setDismissedIds((prev) => prev.filter((id) => id !== item.id));
          setErrorMessage('Could not save category. Try again.');
        }
      });
    },
    [categoryNameBySlug, createRule],
  );

  const skipItem = useCallback((item: TriageItem) => {
    setDismissedIds((prev) => (prev.includes(item.id) ? prev : [...prev, item.id]));
    setCreateRule(false);
    setErrorMessage(null);
    setDragX(0);
    setDragging(false);
    setLastAction({ item, kind: 'skipped' });

    startTransition(async () => {
      try {
        await skipTriageTransaction(item.id);
      } catch {
        setDismissedIds((prev) => prev.filter((id) => id !== item.id));
        setErrorMessage('Could not skip transaction. Try again.');
      }
    });
  }, []);

  const splitItem = useCallback((item: TriageItem) => {
    setDismissedIds((prev) => (prev.includes(item.id) ? prev : [...prev, item.id]));
    setCreateRule(false);
    setErrorMessage(null);
    setDragX(0);
    setDragging(false);
    setLastAction({ item, kind: 'split' });

    startTransition(async () => {
      try {
        await splitTriageTransaction(item.id);
      } catch {
        setDismissedIds((prev) => prev.filter((id) => id !== item.id));
        setErrorMessage('Could not split transaction. Try again.');
      }
    });
  }, []);

  const handleUndo = useCallback(() => {
    if (!lastAction) return;
    const action = lastAction;
    setLastAction(null);
    setErrorMessage(null);
    setDismissedIds((prev) => prev.filter((id) => id !== action.item.id));

    if (action.kind === 'categorized') {
      startTransition(async () => {
        try {
          await triageTransaction({
            transactionId: action.item.id,
            categorySlug: 'uncategorized',
          });
        } catch {
          setErrorMessage('Could not undo last change.');
        }
      });
    } else if (action.kind === 'split') {
      startTransition(async () => {
        try {
          const fd = new FormData();
          fd.set('transactionId', action.item.id);
          await removeSplit(fd);
        } catch {
          setErrorMessage('Could not undo last split.');
        }
      });
    }
  }, [lastAction]);

  // Desktop keyboard shortcuts: ArrowLeft = primary, ArrowRight = secondary, ArrowDown / s = skip.
  useEffect(() => {
    if (!current) return;

    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }

      if (event.key === 'ArrowLeft') {
        event.preventDefault();
        chooseCategory(current, current.pair.primary.categorySlug);
      } else if (event.key === 'ArrowRight') {
        event.preventDefault();
        chooseCategory(current, current.pair.secondary.categorySlug);
      } else if (event.key === 'ArrowDown' || event.key === 's' || event.key === 'S') {
        event.preventDefault();
        skipItem(current);
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [current, chooseCategory, skipItem]);

  const onPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!current || event.button > 0) return;
    pointerRef.current = {
      id: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      startTime: performance.now(),
      lockedHorizontal: false,
    };
  };

  const onPointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const p = pointerRef.current;
    if (!p || p.id !== event.pointerId) return;

    const dx = event.clientX - p.startX;
    const dy = event.clientY - p.startY;

    if (!p.lockedHorizontal) {
      if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return;
      if (Math.abs(dy) >= Math.abs(dx)) {
        pointerRef.current = null;
        return;
      }
      p.lockedHorizontal = true;
      setDragging(true);
      event.currentTarget.setPointerCapture(event.pointerId);
    }

    setDragX(dx);
  };

  const finishPointer = (event: React.PointerEvent<HTMLDivElement>) => {
    const p = pointerRef.current;
    if (!p || p.id !== event.pointerId) return;

    const dx = event.clientX - p.startX;
    const elapsed = Math.max(1, performance.now() - p.startTime);
    const velocity = Math.abs(dx) / elapsed;
    const wasHorizontal = p.lockedHorizontal;

    pointerRef.current = null;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }

    if (
      current &&
      wasHorizontal &&
      (Math.abs(dx) >= SWIPE_COMMIT_PX || (Math.abs(dx) >= FLICK_MIN_PX && velocity >= FLICK_VELOCITY_PX_MS))
    ) {
      if (dx < 0) {
        chooseCategory(current, current.pair.primary.categorySlug);
      } else {
        chooseCategory(current, current.pair.secondary.categorySlug);
      }
      return;
    }

    setDragging(false);
    setDragX(0);
  };

  const statusBar = (
    <div
      role="status"
      aria-live="polite"
      className="mt-3 flex min-h-[44px] items-center justify-between gap-3 text-secondary text-text-secondary"
    >
      {errorMessage ? (
        <span className="text-negative">{errorMessage}</span>
      ) : lastAction ? (
        <>
          <span className="min-w-0 truncate">
            {lastAction.kind === 'categorized' ? (
              <>
                Filed <span className="text-text">{stripBankPrefix(lastAction.item.merchantName ?? lastAction.item.originalDescription)}</span> as{' '}
                <span className="text-text">{lastAction.categoryName}</span>
                {typeof lastAction.autoResolvedCount === 'number' && lastAction.autoResolvedCount > 0 && (
                  <span className="text-text-muted"> · {lastAction.autoResolvedCount} similar updated</span>
                )}
              </>
            ) : lastAction.kind === 'split' ? (
              <>
                Split <span className="text-text">{stripBankPrefix(lastAction.item.merchantName ?? lastAction.item.originalDescription)}</span> 50/50
              </>
            ) : (
              <>
                Skipped <span className="text-text">{stripBankPrefix(lastAction.item.merchantName ?? lastAction.item.originalDescription)}</span>
              </>
            )}
          </span>
          <button
            type="button"
            onClick={handleUndo}
            className="inline-flex min-h-[44px] shrink-0 items-center px-2 font-medium text-accent hover:text-accent-hover"
          >
            Undo
          </button>
        </>
      ) : null}
    </div>
  );

  if (!current) {
    return (
      <div className="py-10 text-center">
        <p className="text-title font-semibold tracking-[-0.01em] text-text">All caught up</p>
        <p className="mt-2 text-body text-text-secondary">
          No remaining transactions need triage right now.
        </p>
        <Link
          href={backToListHref}
          className="mt-6 inline-flex min-h-[44px] items-center justify-center rounded-button border border-outline px-4 text-body font-medium text-text hover:border-text-muted"
        >
          Back to list
        </Link>
        {statusBar}
      </div>
    );
  }

  const primaryName = categoryNameBySlug.get(current.pair.primary.categorySlug) ?? current.pair.primary.categorySlug;
  const secondaryName =
    categoryNameBySlug.get(current.pair.secondary.categorySlug) ?? current.pair.secondary.categorySlug;
  const tiltDeg = Math.max(-10, Math.min(10, dragX * 0.035));
  const dragProgress = Math.min(1, Math.max(0, (Math.abs(dragX) - 20) / 60));
  const dragDirection = dragX < -20 ? 'left' : dragX > 20 ? 'right' : null;
  const merchantLabel = stripBankPrefix(current.merchantName ?? current.originalDescription);
  const isOutflow = current.amountMinor.startsWith('-');

  return (
    <div className="mx-auto w-full max-w-[460px] select-none py-4">
      <div className="mb-3 flex items-center justify-between text-secondary text-text-muted">
        <span>Swipe left or right to file</span>
        <span className="tabular-nums">
          {currentPosition} of {totalCount}
        </span>
      </div>

      {/* Active swipe card */}
      <div
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={finishPointer}
        onPointerCancel={finishPointer}
        style={{
          transform: `translateX(${dragX}px) rotate(${tiltDeg}deg)`,
          transition: dragging ? 'none' : 'transform 220ms cubic-bezier(0.22, 1, 0.36, 1)',
        }}
        className="relative touch-pan-y rounded-surface border border-outline bg-surface p-5"
      >
        {/* Directional accent badge shown during horizontal drag */}
        {dragDirection && (
          <div
            style={{ opacity: dragProgress }}
            className={`pointer-events-none absolute top-4 rounded-button border border-accent bg-accent-tint px-3 py-1 text-secondary font-medium text-accent ${
              dragDirection === 'left' ? 'right-4' : 'left-4'
            }`}
          >
            {dragDirection === 'left' ? `← ${primaryName}` : `${secondaryName} →`}
          </div>
        )}

        <div className="flex flex-col gap-1">
          <span className="break-words text-body font-medium text-text">{merchantLabel}</span>
          {current.originalDescription !== merchantLabel && (
            <span className="break-words font-mono text-small text-text-muted">
              {current.originalDescription}
            </span>
          )}
        </div>

        <p
          data-money
          className={`mt-3 text-detail-hero font-semibold tracking-[-0.03em] ${
            isOutflow ? 'text-text' : 'text-positive'
          }`}
        >
          {current.amountFormatted}
        </p>

        <p className="mt-2 flex items-baseline text-secondary text-text-secondary">
          <span className="shrink-0">{current.date}</span>
          <span className="mx-1.5 shrink-0">·</span>
          <span className="truncate">{current.accountName}</span>
          {current.accountMask && <span className="shrink-0">{`\u00A0···${current.accountMask}`}</span>}
        </p>

        {/* Candidate reasons */}
        <div className="mt-5 grid grid-cols-2 gap-3 border-t border-hairline-soft pt-4">
          <div className="min-w-0">
            <p className="text-small text-text-muted">Swipe left</p>
            <p className="truncate text-compact font-medium text-text">{primaryName}</p>
            {current.pair.primary.reasons[0] && (
              <p className="mt-0.5 break-words text-small text-text-muted">
                {current.pair.primary.reasons[0]}
              </p>
            )}
          </div>
          <div className="min-w-0 text-right">
            <p className="text-small text-text-muted">Swipe right</p>
            <p className="truncate text-compact font-medium text-text">{secondaryName}</p>
            {current.pair.secondary.reasons[0] && (
              <p className="mt-0.5 break-words text-small text-text-muted">
                {current.pair.secondary.reasons[0]}
              </p>
            )}
          </div>
        </div>
      </div>

      {/* >= 44px action buttons */}
      <div className="mt-4 grid grid-cols-[1fr_auto_1fr] items-center gap-2.5">
        <button
          type="button"
          onClick={() => chooseCategory(current, current.pair.primary.categorySlug)}
          className="inline-flex min-h-[44px] items-center justify-center rounded-button border border-outline bg-surface px-3 text-compact font-medium text-text transition-colors hover:border-accent"
        >
          <span className="truncate">← {primaryName}</span>
        </button>

        <button
          type="button"
          onClick={() => skipItem(current)}
          className="inline-flex min-h-[44px] items-center justify-center rounded-button border border-outline px-4 text-compact font-medium text-text-secondary transition-colors hover:border-text-muted hover:text-text"
        >
          Skip
        </button>

        <button
          type="button"
          onClick={() => chooseCategory(current, current.pair.secondary.categorySlug)}
          className="inline-flex min-h-[44px] items-center justify-center rounded-button border border-outline bg-surface px-3 text-compact font-medium text-text transition-colors hover:border-accent"
        >
          <span className="truncate">{secondaryName} →</span>
        </button>
      </div>

      {isOutflow && (
        <button
          type="button"
          onClick={() => splitItem(current)}
          className="mt-2.5 inline-flex min-h-[44px] w-full items-center justify-center rounded-button border border-outline bg-surface px-3 text-compact font-medium text-text-secondary transition-colors hover:border-text-muted hover:text-text"
        >
          Split 50/50
        </button>
      )}

      {/* Always-rule switch */}
      {current.ruleSuggestion && (
        <div className="mt-4 flex min-h-[44px] items-center justify-between gap-3 border-t border-hairline py-2">
          <span className="min-w-0 truncate text-compact text-text">
            Always file <span className="font-medium">{current.ruleSuggestion}</span> this way
          </span>
          <button
            type="button"
            role="switch"
            aria-checked={createRule}
            aria-label={`Always file ${current.ruleSuggestion} this way`}
            onClick={() => setCreateRule((v) => !v)}
            className={`relative h-7 w-[46px] shrink-0 rounded-full transition-colors ${
              createRule ? 'bg-positive' : 'bg-inactive'
            }`}
          >
            <span
              aria-hidden
              className={`absolute top-0.5 size-6 rounded-full bg-white transition-[left] duration-150 ${
                createRule ? 'left-[20px]' : 'left-0.5'
              }`}
            />
          </button>
        </div>
      )}

      {/* Always-open CategoryPicker */}
      <div className="border-t border-hairline pt-3">
        <p className="mb-2 text-compact font-medium text-text-secondary">Choose another category</p>
        <div className="pb-2">
          <CategoryPicker
            key={current.id}
            transactionId={current.id}
            currentSlug="uncategorized"
            categories={categories}
            size="sm"
          />
        </div>
      </div>

      {statusBar}
    </div>
  );
}
