'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';

type PaletteItem = {
  id: string;
  label: string;
  hint?: string;
  href: string;
};

const NAV_ITEMS: PaletteItem[] = [
  { id: 'home', label: 'Home', hint: 'Overview', href: '/' },
  { id: 'cash-flow', label: 'Cash Flow', hint: 'Income & spending', href: '/cash-flow' },
  { id: 'portfolio', label: 'Portfolio', hint: 'Investments', href: '/portfolio' },
  { id: 'net-worth', label: 'Net Worth', hint: 'Assets & debts', href: '/net-worth' },
  { id: 'transactions', label: 'Transactions', hint: 'All activity', href: '/transactions' },
  {
    id: 'swipe-triage',
    label: 'Swipe Triage',
    hint: 'Uncategorized queue',
    href: '/transactions?filter=uncategorized&triage=1',
  },
  { id: 'subscriptions', label: 'Subscriptions', hint: 'Recurring charges', href: '/subscriptions' },
  { id: 'accounts', label: 'Accounts', hint: 'Linked institutions', href: '/accounts' },
  { id: 'settings', label: 'Settings', hint: 'Preferences & security', href: '/settings' },
  { id: 'import-csv', label: 'Import CSV', hint: 'Upload bank statement', href: '/import' },
];

/**
 * Global Cmd+K / Ctrl+K command palette. Renders nothing when closed.
 */
export function CommandPalette() {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setOpen((prev) => {
          const next = !prev;
          if (next) {
            setQuery('');
            setActiveIndex(0);
          }
          return next;
        });
      } else if (e.key === 'Escape') {
        setOpen(false);
      }
    }

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  useEffect(() => {
    if (open) {
      // Focus on next frame after mount.
      requestAnimationFrame(() => inputRef.current?.focus());
    }
  }, [open]);

  const items = useMemo(() => {
    const trimmed = query.trim();
    const q = trimmed.toLowerCase();
    const filtered = q
      ? NAV_ITEMS.filter(
          (item) =>
            item.label.toLowerCase().includes(q) ||
            (item.hint && item.hint.toLowerCase().includes(q)),
        )
      : NAV_ITEMS;

    if (!trimmed) return filtered;

    return [
      {
        id: 'search-transactions',
        label: `Search transactions for '${trimmed}'`,
        hint: 'Transactions',
        href: `/transactions?q=${encodeURIComponent(trimmed)}`,
      },
      ...filtered,
    ];
  }, [query]);

  const clampedIndex = items.length > 0 ? Math.min(activeIndex, items.length - 1) : 0;

  if (!open) return null;

  function navigateTo(href: string) {
    setOpen(false);
    setQuery('');
    router.push(href);
  }

  function handleInputKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (items.length > 0) {
        setActiveIndex((prev) => (prev + 1) % items.length);
      }
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (items.length > 0) {
        setActiveIndex((prev) => (prev - 1 + items.length) % items.length);
      }
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const target = items[clampedIndex];
      if (target) navigateTo(target.href);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      setOpen(false);
    }
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Command palette"
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/60 px-4 pt-[14vh] backdrop-blur-sm"
      onClick={() => setOpen(false)}
    >
      <div
        className="w-full max-w-md overflow-hidden rounded-surface border border-hairline bg-surface shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-2.5 border-b border-hairline px-3.5 py-2.5">
          <svg
            width="15"
            height="15"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            className="shrink-0 text-text-muted"
            aria-hidden
          >
            <circle cx="11" cy="11" r="7" />
            <path d="M20 20l-3.5-3.5" />
          </svg>
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setActiveIndex(0);
            }}
            onKeyDown={handleInputKeyDown}
            placeholder="Jump to screen or search transactions…"
            aria-label="Command palette search"
            className="min-w-0 flex-1 bg-transparent text-body text-text placeholder:text-text-muted outline-none"
          />
          <kbd className="hidden rounded border border-hairline px-1.5 py-0.5 text-[11px] text-text-muted sm:inline-block">
            ESC
          </kbd>
        </div>

        <ul role="listbox" className="max-h-[320px] overflow-y-auto py-1.5">
          {items.map((item, idx) => {
            const active = idx === clampedIndex;
            return (
              <li key={item.id} role="option" aria-selected={active}>
                <button
                  type="button"
                  onMouseEnter={() => setActiveIndex(idx)}
                  onClick={() => navigateTo(item.href)}
                  className={`flex w-full items-center justify-between gap-3 px-3.5 py-2 text-left transition-colors ${
                    active ? 'bg-hairline-soft text-text' : 'text-text-secondary hover:text-text'
                  }`}
                >
                  <span className="truncate text-compact font-medium">{item.label}</span>
                  {item.hint && (
                    <span className="shrink-0 text-small text-text-muted">{item.hint}</span>
                  )}
                </button>
              </li>
            );
          })}
        </ul>
      </div>
    </div>
  );
}
