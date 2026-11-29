'use client';

import { useRouter } from 'next/navigation';
import { useTransition } from 'react';

export interface FilterOption {
  value: string;
  label: string;
  /**
   * Where choosing this option goes. Precomputed on the server: a function
   * cannot cross into a client component, and building the URL here would
   * mean teaching the client every filter the server already knows about.
   */
  href: string;
}

/**
 * A native select that navigates.
 *
 * The hand-off draws this as a button with a caret, which implies a popover
 * and a focus trap and a keyboard model to go with it. A native select gets
 * all of that from the platform, works on a phone where it becomes the system
 * picker, and is one element instead of a component — the same reason Slope
 * draws its own charts but does not reimplement a listbox.
 */
export function FilterSelect({
  name,
  label,
  value,
  options,
  className = '',
}: {
  name: string;
  /** For screen readers; the chosen option is the visible text. */
  label: string;
  value: string;
  options: FilterOption[];
  className?: string;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  return (
    <span
      className={`relative inline-flex items-center text-text-secondary ${pending ? 'opacity-60' : ''} ${className}`}
    >
      <select
        name={name}
        aria-label={label}
        value={value}
        onChange={(e) => {
          const chosen = options.find((o) => o.value === e.target.value);
          if (chosen) startTransition(() => router.replace(chosen.href, { scroll: false }));
        }}
        /*
         * w-full, not auto: a select sizes itself to its WIDEST option, so an
         * account list containing "Sapphire Preferred" made the control that
         * wide even while it read "All accounts", and it ran off a 390px row.
         * The span carries the width; the select fills it and clips.
         */
        className="h-11 w-full cursor-pointer appearance-none truncate border-0 bg-transparent pr-[18px] text-secondary font-medium text-text-secondary outline-none"
      >
        {options.map((option) => (
          <option key={option.value} value={option.value} className="bg-control text-text">
            {option.label}
          </option>
        ))}
      </select>
      <svg
        width="12"
        height="12"
        viewBox="0 0 24 24"
        fill="none"
        aria-hidden
        className="pointer-events-none absolute right-0"
      >
        <path d="M6 9l6 6 6-6" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </span>
  );
}
