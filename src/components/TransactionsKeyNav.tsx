'use client';

import { useEffect } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';

/**
 * Keyboard navigation for the desktop /transactions split-pane list.
 * ArrowDown / j advances to the next row; ArrowUp / k moves to the previous row.
 */
export function TransactionsKeyNav({
  ids,
  selectedId,
}: {
  ids: readonly string[];
  selectedId: string | null;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();

  useEffect(() => {
    if (ids.length === 0) return;

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable ||
          target.closest('[role="dialog"]'))
      ) {
        return;
      }

      const isNext = event.key === 'ArrowDown' || event.key === 'j';
      const isPrev = event.key === 'ArrowUp' || event.key === 'k';
      if (!isNext && !isPrev) return;

      event.preventDefault();
      const idx = selectedId ? ids.indexOf(selectedId) : -1;
      const nextIdx = isNext
        ? idx < 0
          ? 0
          : Math.min(ids.length - 1, idx + 1)
        : idx <= 0
          ? 0
          : idx - 1;
      const nextId = ids[nextIdx];
      if (!nextId || nextId === selectedId) return;

      const params = new URLSearchParams(searchParams.toString());
      params.set('selected', nextId);
      router.replace(`${pathname}?${params.toString()}`, { scroll: false });

      const el = document.querySelector(`[data-txn-id="${nextId}"]`);
      if (el instanceof HTMLElement) {
        el.scrollIntoView({ block: 'nearest' });
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [ids, selectedId, pathname, router, searchParams]);

  return null;
}
