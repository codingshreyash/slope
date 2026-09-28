'use client';

import { useEffect } from 'react';

/**
 * A screen failed to render. Say so plainly, offer the one thing that
 * usually fixes it, and show nothing that could be mistaken for data.
 */
export default function ScreenError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    // The digest links this to the server log without putting details on screen.
    console.error('screen failed', error.digest ?? '');
  }, [error]);

  return (
    <div className="flex min-h-[60dvh] flex-col items-center justify-center text-center">
      <p className="text-body text-text">This screen could not load</p>
      <p className="mt-1 max-w-xs text-[13px] leading-relaxed text-text-muted">
        Your data is safe. This is usually a brief connection problem.
      </p>
      <button
        type="button"
        onClick={reset}
        className="mt-6 inline-flex h-10 items-center rounded-full bg-card px-5 text-body font-medium text-text active:bg-card-active"
      >
        Try again
      </button>
    </div>
  );
}
