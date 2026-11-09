# Lessons

Mistakes worth not repeating, and why they happened.

**What belongs here.** A bug that was not obvious in hindsight — one where the
code looked right, the types passed, or the test suite was green. The entry
should say what was believed, what was actually true, and what would have
caught it sooner. A fix that is merely tedious does not belong; a fix that
changes how you would read similar code does.

**When to add one.** After a correction, while the reasoning is still
available. Not in a batch later, when all that survives is the diff.

- **A liability's balance walks backwards the other way.** Credit balances are stored
  as a positive amount owed, so a purchase (Slope amount negative) *raises* the balance.
  Deriving history as if it were cash mirrors the card around today. Anything that
  reconstructs or projects a balance must know which way the account's sign runs.
- **Batch upserts must set from `excluded`.** `onConflictDoUpdate({ set: { x: batch[0].x } })`
  stamps one row's value onto every conflicting row. Use ``sql`excluded.x` ``.
- **A median describes a series, not the next charge.** After a price change the old
  price can stay the majority for months. Quote the settled latest level.
- **Plot time on the x axis, not the index.** Evenly spaced points hide missing days
  and stretch the rest of the chart. Break the line where a day is missing.
- **A drag-to-inspect chart must opt out of tab swiping.** It is not a scroll
  container, so SwipeTabs cannot tell it apart; mark it `data-owns-horizontal-drag`.
- **Compare like with like.** An annualised rate (XIRR) beside period returns reads
  as a contradiction. Returns shown together must cover the same window and unit.
- **"Updated just now" must be true of the page, not of one connection.** Summaries
  of freshness must surface the stalest connection, not the freshest.
- **Next 16 writes `AGENTS.md` and `CLAUDE.md` on `next dev`** unless
  `agentRules: false` is set. Never stage with `git add -A`.
- **In Playwright, `a[href=...]` also matches the bottom nav.** Scope selectors to `main`.
- **A payment-app transfer is only a transfer if the other party is you.** Pairing
  catches own-account moves between connected accounts; the owner's name catches the
  rest. Require every word of the name, never just a first name.
- **Run `pnpm test`, not `vitest` directly, after a migration.** `pretest` migrates the
  test database; skipping it fails every DB test with a missing column.
- **A prefetch of a dynamic route is not the page.** `force-dynamic` plus Next's
  defaults — a partial prefetch that stops at the loading boundary, and
  `staleTimes.dynamic: 0` — means the payload is fetched, stored and discarded
  unread. The comment in SwipeTabs claimed the prefetch kept a swipe from
  waiting; it never did. Prove a cache is used by counting server round-trips,
  not by reading the call that was supposed to fill it.
- **A route group's `not-found.tsx` does not catch a bad URL.** It only covers a
  `notFound()` thrown by a screen inside the group; an address matching no route
  needs `app/not-found.tsx` at the root. The redesigned 404 was invisible for
  exactly this reason, and a screenshot — not a typecheck — is what caught it.
- **Typecheck and lint cannot see the server/client boundary.** Passing a function
  (`buildHref`) to a client component compiles, lints, and fails at request time.
  The dev server's log is the only place that says so; read it after wiring a
  client component, not just the screenshot.
- **A `<select>` sizes itself to its widest option.** A control reading "All
  accounts" was as wide as "Sapphire Preferred" and ran off a 390px row. Give the
  wrapper the width and the select `w-full`.
- **`position: absolute` with no positioned ancestor resolves against the viewport,
  not the document.** Pinning fixed chrome for a full-page screenshot needs
  `body { position: relative }` too, or it lands 844px down a 1071px page.
- **A design mock's numbers are not arithmetic.** The hand-off's In/Out bars scale
  to income, which drew $502 of hatch under a label reading $1,165. Copy the
  design's intent and recompute its figures; where the two disagree, the figure
  wins.
- **Describe the calculation you actually perform.** "At your usual daily pace"
  describes straight-line extrapolation; the projection divides month-to-date by
  the median share of a month spent by this day. Surface the inputs a sentence
  needs rather than letting the copy drift from the code.
- **A threshold written for one surface will be wrong on another.** The 45-day
  price-change window exists to stop Home nagging about old news; reused on the
  Subscriptions screen it hid a real price rise. Scope a rule to the question it
  was written for.
