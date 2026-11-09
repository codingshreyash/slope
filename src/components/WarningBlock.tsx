import Link from 'next/link';

/**
 * The one thing on a screen allowed to shout.
 *
 * Amber, raised, bordered — everything the rest of the design refuses. It
 * exists for states where a quiet row would be the wrong register: a
 * deployment anyone can open, a connection that has stopped updating. If a
 * second one ever appears on the same screen, one of them is not a warning.
 */
export function WarningBlock({
  title,
  children,
  action,
}: {
  title: string;
  children: React.ReactNode;
  action?: { label: string; href: string };
}) {
  return (
    <section className="flex items-center justify-between gap-4 rounded-block border border-warning-border bg-warning-surface px-4 py-3.5 md:px-5 md:py-4">
      <span className="flex min-w-0 flex-col gap-0.5">
        <span className="text-body font-semibold text-warning">{title}</span>
        <span className="text-secondary leading-normal text-text-secondary md:text-compact">{children}</span>
      </span>
      {action && (
        <Link
          href={action.href}
          className="inline-flex h-[34px] shrink-0 items-center whitespace-nowrap rounded-button bg-warning px-3.5 text-secondary font-semibold text-on-warning"
        >
          {action.label}
        </Link>
      )}
    </section>
  );
}
