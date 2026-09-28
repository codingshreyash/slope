/**
 * Shown while a screen renders on the server.
 *
 * Shaped like the screens it stands in for — a headline, a chart, a list —
 * so the page does not jump when it arrives. It fades in only after a short
 * delay: most screens arrive faster than that, and a skeleton flashing for a
 * frame reads as flicker, not as speed.
 */
export default function Loading() {
  return (
    <div aria-busy="true" aria-label="Loading" className="animate-[appear_200ms_ease-out_150ms_both]">
      <div className="h-4 w-24 rounded bg-card" />
      <div className="mt-3 h-10 w-48 rounded-lg bg-card" />
      <div className="mt-3 h-4 w-40 rounded bg-card" />
      <div className="mt-6 h-28 rounded-xl bg-card/60" />
      <div className="mt-8 space-y-px overflow-hidden rounded-xl">
        {[0, 1, 2].map((i) => (
          <div key={i} className="h-14 bg-card" />
        ))}
      </div>
    </div>
  );
}
