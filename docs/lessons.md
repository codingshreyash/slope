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
