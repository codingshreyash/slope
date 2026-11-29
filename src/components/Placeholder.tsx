/**
 * Honest empty state.
 *
 * Slope shows nothing rather than something approximate (spec §6). Until Plaid
 * is connected there is no data, and saying so plainly is the correct screen —
 * not a skeleton implying numbers are loading, and certainly not sample data.
 */
export function Placeholder({ title, body }: { title: string; body: string }) {
  return (
    <section className="rounded-xl border border-border bg-card px-5 py-8">
      <h2 className="text-body font-medium text-text">{title}</h2>
      <p className="mt-2 max-w-prose text-body leading-relaxed text-text-secondary">{body}</p>
    </section>
  );
}

export function ScreenHeading({ children }: { children: React.ReactNode }) {
  return <h1 className="mb-5 text-metric font-semibold tracking-tight text-text">{children}</h1>;
}
