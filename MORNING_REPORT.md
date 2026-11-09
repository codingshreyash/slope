# Morning report

Branch `overnight/backlog`, off `main` at `cc2313b`.

**Update, on a quiet machine.** Items 6, 7, 8 and 13 — deferred overnight for
want of a reliable test run — have since landed, and the full suite is
**693 of 693 passing in 66s**. The load problem below is historical; it is
kept because it explains the overnight gaps and the CI question, which is
still open.

**Read the environment note first.** It changes how much of this you should
trust without re-running it yourself.

---

## The environment

The machine was under sustained load the whole night — load average between 71
and 146, against 10 cores. `Virtualization.framework` (the Docker VM) sat at
170–280% CPU throughout, with `studentd`, `contactsd` and `opendirectoryd`
behind it. Nothing I ran caused this; it was already happening when the first
suite started.

What it did to verification:

| | normal | last night |
| --- | --- | --- |
| Full suite | ~23s | 1000–1277s |
| `tests/classification.test.ts` | ~13s | 818s |
| `pnpm typecheck` | ~8s | up to 600s+ |
| One jsdom test file | ~3s | failed to start a worker in 1074s |

Three full-suite runs each ended with **two failures, and a different two each
time**, every one of them a timeout (`Test timed out in 5000ms`, `Hook timed
out in 10000ms`) rather than an assertion:

- run 1 — `classification > can be undone`, `plaid-sync > updates a modified transaction in place`
- run 2 — same two files, different tests
- run 3 (forks pool) — `plaid-sync > clears the error once reconnected`, `import > does not double the totals`
- run 4, the final one — `import > imports an uncertain row when the owner opts in` (54s), `session > prunes only what has actually expired` (88s)

Four runs, four different pairs, every one a timeout.

The controlling evidence that this is not my code: **I ran the suite on a
stashed working tree, before any of my changes, and it failed the same way** —
439s and one timeout. Every file that timed out in a full run passed on its
own, minutes earlier or later.

One genuinely useful find came out of it. `--pool=forks` is far more robust
here than the default thread pool, which at one point could not start a worker
at all. I did **not** change the default, because that is test infrastructure
and I could not validate it properly under these conditions — but it is worth
considering, and it is the first thing to try if you see this again.

## What shipped

Twelve items, each its own commit referencing its number. `pnpm typecheck` and
`pnpm lint` pass on the final commit. Test status is in the next section.

**P0**

- **1 — one sync at a time.** A Postgres advisory lock, as you chose. The lock
  is taken on a *reserved* connection, which is the whole trick: an advisory
  lock belongs to a session, a pooled client hands the connection back between
  queries, and these locks are re-entrant within a session — so a second caller
  given the same connection would take the "same" lock and run anyway. My first
  version did exactly that and its own test caught it. Callers differ: Sync
  gets a 409, the cron reports ok and skips, linking reports the link as the
  success it is.
- **2 — a partial sync no longer reports clean.** `lastSuccessfulSync` advances
  only when every attempted product returned. Separately, `getSyncStatus` took
  the *newest* sync across connections, so four institutions with three days
  behind still read "Updated just now"; it now takes the oldest, and nothing at
  all when a connection has never synced.
- **3 — CI.** Typecheck, lint and the suite on every push and PR, against a
  Postgres service container.
- **4 — keyboard focus is visible.** Guarded by a structural test, in the manner
  of `tests/security.test.ts`, since a stylesheet cannot be asserted from jsdom.
- **5 — component tests can run.** The include pattern was `.ts` only, so a
  `.tsx` test could be written, committed and silently never collected. jsdom is
  opt-in per file. `@vitejs/plugin-react` was already a dependency referenced by
  nothing; it is now wired up rather than removed.

**P1**

- **9 — the chart is readable from the keyboard.** It has no axis and no tick
  label by design, so pointer scrubbing was the only way to read any value: it
  conveyed nothing at all without a mouse, not even its endpoints.

**P2 / P3**

- **14** backups moved outside the working tree · **15** dead exports removed or
  narrowed · **16** dead utility and colour tokens · **17** rate-limit windows
  evicted · **19** category picker works from the keyboard · **21** Node pinned,
  editorconfig · **22** the phase-1 runbook became a standing one · **23** phase
  numbers no longer reference a plan that does not ship · **24** refresh on
  return, not only on load · **31** bigint formatted without a `number` cast ·
  **33** reduced motion decided in one place · **34** not-found screen ·
  **35** `lessons.md` says who it is for.

Two of those were worth more than their size suggested. **19** started as
select-on-move and the test showed it silently dropped every arrow press after
the first, because `choose()` refuses while a write is in flight; it is now
manual selection (arrows move focus, Space commits), which is what ARIA
prescribes when selecting has a cost. **33** turned up that the chart's
read-out dot never honoured the preference at all — it is positioned inline,
where the global CSS rule cannot reach it.

## Test status — read this before merging

`pnpm typecheck` and `pnpm lint`: **clean**, re-run after every item.

`pnpm test`: **693 of 693 passing in 66s** on a quiet machine, including the
four performance items added afterwards. (Overnight, under load, the best run
was 679/681 with both failures being timeouts of 54s and 88s on tests that take
milliseconds.) 58 new tests across 13 new files:

- `tests/sync-lock.test.ts` (3) — including the concurrency case that caught my
  own broken first implementation
- `tests/sync-freshness.test.ts` (3)
- `tests/styles.test.ts` (4)
- `src/lib/__tests__/rate-limit.test.ts` (3)
- `src/lib/__tests__/motion.test.ts` (2)
- `src/components/__tests__/Delta.test.tsx` (5)
- `src/components/__tests__/TrajectoryChart.test.tsx` (8)
- `src/components/__tests__/AutoRefresh.test.tsx` (5)
- `src/components/__tests__/CategoryPicker.test.tsx` (8)

The suite is green and I have seen it be green. The caution below about CI
still stands.

### CI does not run on this repository yet

Item 3's workflow is committed and its YAML is valid, but **it has never
started**. Every run ends in `startup_failure` after 0s, and
`GET /repos/codingshreyash/slope/actions/workflows` returns
`total_count: 0` — GitHub has not registered the workflow at all. I
simplified it to a minimal form and pushed again with the same result, so it
is not the file.

Actions is enabled in the repository settings
(`{"enabled":true,"allowed_actions":"all"}`), which leaves the account side:
this is a **private** repo on a user account, and Actions on private repos
draws on a minutes quota that has to be available and billed. I could not read
the billing endpoint — the token lacks the `user` scope — so I could not
confirm it.

**This is the first thing to check in the morning.** Until it does start, the
"CI will settle it" assurance above is not available, and item 3 is shipped but
unproven. I have marked it that way in the backlog rather than ticked.

## Not attempted, and why

**Deferred by you** — 10 (in-transit money) and 30 (test parallelism). Both are
still in `BACKLOG.md` marked *deferred — needs owner review*.

**Deferred overnight, landed since** — items **6, 7, 8, 13**. All four touch
the sync, classification or money paths, and what validates them is precisely
the DB-backed suite that could not be run reliably in the dark. On a quiet
machine the suite passes in 66s, so they were done properly:

- **6 — classification writes are batched.** Grouped by outcome, one statement
  per distinct (category, source) pair, which is bounded by the number of
  categories however long the ledger is. The pin guard moved into the batched
  `WHERE` so a row categorized mid-sync is still never overwritten.
  *Measured:* 2,000 rows moved by one rule — the old version exceeded the 5s
  test timeout, the new one does it in 1.8s.
- **7 — institutions sync together.** Bounded at four, because the pool is one
  connection in production and every item writes as it goes. Results stay in
  item order rather than completion order.
  *Measured:* four institutions, five awaited calls each — serial 2.4s, now
  under 1.5s.
- **8 — a page of transactions is one statement.** Chunks of 500, with
  `xmax = 0` still telling an insert from an update per row so the
  added/updated counts stay meaningful. Superseding a pending transaction
  still happens first.
  *Measured:* a 2,000-row page — the old version failed two of three scale
  tests on timeout, the new one runs them in 2.2s, and a second sync still
  reports 0 added / 2,000 updated.
- **13 — only the drawn window is loaded.** The bound is exact, not cautious:
  the reconstruction walks backwards from today, so nothing before the window
  can change a balance inside it. ALL still loads everything. Aggregation
  stayed in the pure functions, as you asked.

Writing 13's test found my own first assertion wrong, which is worth recording:
I expected the first point of a window to show the balance *before* that day's
transaction. It shows the balance *after* — the first derivable day is the
transaction's own day. The test now asserts the invariant that actually
matters: every day a short window draws has exactly the value the full-ledger
series gives it.

**Still open — item 12.** `noUncheckedIndexedAccess`, 344 errors, ~52 of them
in `plaid-sync.test.ts`. Mechanical, large, and much easier to review when
nothing else is moving.

**Not reached** — 18, 20, 25, 26, 27, 28, 29, 32, 36. No work exists for these.

**Nothing was reverted.** No item broke typecheck, lint, or any test I was able
to run.

## Where I was not confident

- **Item 2's choice of `min` over `max`.** Reporting the oldest connection is
  right for a line that reads "Updated 2h ago" about the whole page. It does
  mean one neglected connection makes the line pessimistic for everything. The
  per-institution insight already names the laggard, so I think this is
  correct — but it is a product judgement and you may disagree.
- **Item 19's manual selection.** Correct per ARIA when selecting has a side
  effect, and it fixes a real dropped-keypress bug. It is also the less common
  pattern, so it may feel unfamiliar: arrows move, Space commits.
- **Item 14 left your existing dump alone.** `backups/prod-20261003-1129.sql`
  is still in the working tree — it is your data and I would not move or delete
  it unasked. Future backups go to `~/.slope-backups`.
- **No screenshots.** Items 4, 9, 19, 24 and 33 are UI. Starting a dev server
  on a machine already at load 130 would have produced nothing trustworthy, so
  they are covered by tests instead. Worth a look by eye.

## Suggested next backlog

1. **Get CI running.** It is the one thing from this batch that is shipped but
   unproven, and everything else leans on it.
2. **Item 12 on its own.** Mechanical, large, and much easier to review when
   nothing else is moving.
4. **Decide item 10.** It is the only outstanding thing that makes the app
   *wrong* rather than slow or unpolished: a $15,396 cliff on 9 September that
   is a transfer in flight, not a loss.
5. **Consider `--pool=forks` as the default**, with a comment, if the suite
   ever behaves like it did last night.
6. **Items 26 and 27** are the two that would most change daily use — bulk
   categorizing, and splitting the net-worth change into what you added versus
   what the market did.
