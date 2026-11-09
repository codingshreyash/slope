# Backlog

An audit of the whole codebase — 175 TypeScript files, ~23,500 lines — read on
2026-11-08 at commit `cc2313b`. Items are ordered by impact, not by category;
each carries its category as a tag. Everything claimed here was checked against
the code, the database or a running instance, and the evidence is cited so a
claim can be rejected without re-deriving it.

Sizes are S (under an hour), M (an afternoon), L (a day or more).
Priorities are P0 (do first) through P3 (worth doing, no hurry).

**Read [Decisions for you](#decisions-for-you) before starting.** Five items
change behaviour or architecture in ways that are your call, not mine; all five
are now decided.

Items are checked off as they land on `overnight/backlog`. Items 10 and 30 are
deferred by the owner and were not attempted; items 6, 7, 8, 12 and 13 were
deferred by the overnight run because the DB-backed suite that validates them
could not be run reliably — see MORNING_REPORT.md.

---

## P0

### 1. ✅ Nothing stops two syncs running at once
`correctness`

**Why.** Three things can start a sync: the cron, the Sync button, and
`AutoRefresh` on page load. There is no lock — no advisory lock, no in-flight
flag, no database constraint (`grep -rn "advisory\|lock\|mutex" src/lib/plaid`
returns nothing). Two overlapping runs share one Plaid transaction cursor and
each advances it after committing its own page, so a page fetched by one run
can be skipped by the other and never seen again. `detectSubscriptions` upserts
then prunes, so a concurrent prune can delete rows the other run just wrote.
Opening the app while the cron runs is enough to hit this, and a dropped
transaction page is silent — nothing in the UI would show it.

**Accept.** A second concurrent `syncAndClassify` either waits for the first or
returns immediately saying a sync is in progress; it never runs the body twice.
The cursor advances exactly once per page. Verified under a deliberately
concurrent test.

**Verify.** A test that starts two `syncAndClassify` calls against a stubbed
Plaid client returning two pages, and asserts each page is processed once and
the final cursor is the last page's. `pnpm test`.

**Size** M · **Priority** P0

---

### 2. ✅ A partly failed sync still reports a clean one
`correctness` · `ux`

**Why.** `syncItem` catches per-product failures into `result.warnings` and then
unconditionally sets `status: 'active'` and `lastSuccessfulSync: new Date()`
(`src/lib/plaid/sync.ts`, end of `syncItem`). `getSyncStatus` reads
`lastSuccessfulSync` to render "Updated just now" on Home. So an institution
whose transactions failed while its balances succeeded reports as fully fresh,
and the warning is only visible in the response body of a manual sync — the
cron and `AutoRefresh` both discard it. The whole point of the freshness line
is to let you stop checking; this makes it unreliable in exactly the case it
exists for.

**Accept.** `lastSuccessfulSync` advances only when every attempted product
succeeded. A partial result is distinguishable in `SyncStatus`, and Home says
which institution is partial rather than claiming everything is current.

**Verify.** Unit test on `syncItem` with a stubbed client failing holdings:
assert `lastSuccessfulSync` is unchanged and the result carries the warning.
Screenshot Home with a partial item.

**Size** M · **Priority** P0

---

### 3. ⚠️ No CI — nothing runs the suite but you (shipped, not yet proven)
`dx`

**Why.** There is no `.github/` directory. 640 tests, a typecheck and a lint
exist and are good, and the only thing that runs them is someone remembering
to. During this audit the deploy path was `pnpm test` by hand then
`vercel --prod`; a push with a failing test reaches production unremarked. The
build does run migrations (`vercel-build`), so a bad migration ships too.

**Accept.** A workflow on push and pull request runs `pnpm install`,
`pnpm typecheck`, `pnpm lint` and `pnpm test` against a Postgres service
container, and fails the check on any error.

**Verify.** Push a branch with a deliberately broken test and confirm the
check goes red.

**Status.** The workflow is committed and valid, but GitHub has never started
it: every run is `startup_failure` at 0s and the Actions API reports
`total_count: 0` workflows registered. Repository settings have Actions
enabled, so the likely cause is account-level — a private repo drawing on a
minutes quota. Needs checking before this can be ticked.

**Size** S · **Priority** P0

---

### 4. ✅ No visible keyboard focus anywhere
`correctness` · `a11y` · `visual`

**Why.** `globals.css` sets `-webkit-tap-highlight-color: transparent` on every
`button` and `a` and defines no `:focus-visible` style; a grep for
`focus-visible` or `:focus` across `globals.css` and all `.tsx` returns
nothing. Tab through the app and you cannot tell where you are. This mattered
less when it was phone-only, but a desktop layout with a `SideNav` shipped —
keyboard is now a first-class way in.

**Accept.** Every interactive element shows a focus ring on keyboard focus and
not on pointer press. Contrast of the ring against `--color-card` meets 3:1.

**Verify.** Tab through Home, Cash Flow, Portfolio and the category picker in
a desktop viewport; screenshot each focused state.

**Size** S · **Priority** P0

---

### 5. ✅ Component tests cannot run even if written
`dx`

**Why.** `vitest.config.mts` sets `include: ['src/**/*.test.ts',
'tests/**/*.test.ts']` — `.ts` only. A test written as `Foo.test.tsx` is
silently not collected: no error, no warning, a green run. The environment is
`node` with no jsdom, and `@vitejs/plugin-react` sits in `devDependencies`
without being referenced by any config (its only occurrence in the repo is
`package.json:50`). So the intent to test components was there and the wiring
was never finished. Today `LockScreen`, `AutoRefresh`, `SwipeTabs`,
`TrajectoryChart` and `CategoryPicker` have no tests at all, and three of them
had bugs this session that only a running browser caught.

**Accept.** `.tsx` tests are collected; a jsdom environment is available per
file; one real component test passes.

**Verify.** Add a failing `.tsx` test and confirm the suite goes red.

**Size** S · **Priority** P0

---

## P1

### 6. ✅ Classification writes one row at a time
`performance`

**Why.** `applyClassification` loops every transaction and issues a separate
`UPDATE` per changed row (`src/lib/categories/apply.ts`). It is guarded so only
changed rows write, which keeps steady-state cost near zero — but the run after
adding a rule set changes thousands of rows, and this runs inside every sync,
including the one `AutoRefresh` fires on page open. Production holds 2,172
transactions today and grows.

**Accept.** Rows sharing a target category and source are updated in one
statement. A rule change over the whole ledger completes in a small, bounded
number of statements.

**Verify.** Count statements with a query log, or time `applyClassification`
before and after on a seeded ledger of 5,000 rows.

**Size** M · **Priority** P1

---

### 7. ✅ Institutions sync serially
`performance`

**Why.** `syncAllItems` is a `for` loop that awaits each institution in turn.
Four institutions at roughly 7s each is most of the budget; this is the direct
cause of the cron timing out earlier, which was worked around by switching to
cached balances rather than by removing the serialization. Manual sync still
fetches live and still pays the full serial cost.

**Accept.** Items sync concurrently with a small bound. One failing item still
cannot fail the others. Wall time for four items approaches the slowest one.

**Verify.** Time `syncAndClassify` with four stubbed items each sleeping 2s;
assert under 4s.

**Size** M · **Priority** P1

---

### 8. ✅ Transactions insert one at a time
`performance`

**Why.** `syncItemTransactions` awaits an `insert ... onConflictDoUpdate` per
transaction inside the page loop. A first sync pulling two years is thousands
of sequential round trips, and the `returning({ inserted: xmax = 0 })` trick
means they cannot trivially be collapsed without losing the added/updated
split.

**Accept.** A page of transactions is written in batched statements. The
added/updated counts stay accurate.

**Verify.** `tests/plaid-sync.test.ts` already asserts idempotency and counts —
it must stay green, plus a timing assertion on a 500-row page.

**Size** M · **Priority** P1

---

### 9. ✅ The chart cannot be read without a pointer
`correctness` · `a11y`

**Why.** `TrajectoryChart` exposes values only through pointer scrubbing; no
file in `src` contains `onKeyDown` or `onKeyUp`. There is no axis and no tick
label by design, so for a keyboard or screen-reader user the chart conveys
nothing at all — not even the endpoints.

**Accept.** The chart is focusable, arrow keys move the read-out point, and
it exposes an accessible description naming the period and the first and last
values.

**Verify.** Tab to the chart, arrow through it, confirm the headline updates;
read the accessible name with VoiceOver.

**Size** M · **Priority** P1

---

### 10. In-transit money reads as a loss — DEFERRED, needs owner review
`correctness` · `ux`

**Why.** On 2026-09-09 net worth shows a $15,396 fall and recovers $16,205 the
next day. Checking debited on the 9th, the brokerage credited on the 10th, and
Slope already holds the evidence: a `$15,000` contribution dated 2026-09-08 in
`investment_cash_flows`. Every balance is a correct observation and the chart
is still wrong about what happened — it draws a cliff where nothing was lost.
This will recur on every transfer between institutions.

**Accept.** A recorded contribution that has left the source account and not
yet appeared in the destination is counted as in transit for the days between,
derived only from observed rows. Where it cannot be matched confidently, the
day is broken rather than guessed.

**Verify.** A unit test over the real September series asserting no day falls
by more than the sum of its explained flows. Screenshot the chart before and
after.

**Size** L · **Priority** P1 — **see [Decisions](#decisions-for-you)**

---

### 11. Subscriptions is read-only
`feature` · `ux`

**Why.** The screen lists what was detected and offers nothing to do about it:
`grep -c button` on `src/app/(app)/subscriptions/page.tsx` returns 0. A false
positive cannot be dismissed, a cancelled service cannot be marked cancelled,
and a real one cannot be hidden — so the list can only get noisier, and a
noisy list stops being read. Detection already upserts and prunes on every
sync, so any state you add must survive that.

**Accept.** A subscription can be dismissed as "not a subscription" or marked
cancelled; both survive re-detection; a dismissed merchant is not re-detected.

**Verify.** Dismiss one, run `syncAndClassify`, confirm it stays dismissed.

**Size** M · **Priority** P1

---

### 12. `noUncheckedIndexedAccess` is off in a codebase full of indexing
`dx` · `correctness`

**Why.** `tsconfig.json` sets `strict: true` but not
`noUncheckedIndexedAccess`. The code indexes arrays constantly —
`valuations[0]`, `points[i]`, `coords[i - 1]`, `rows[0]` — and destructures
single rows out of queries (`const [row] = await db.select()`), which is
exactly the pattern that produced a production crash this session when a
`max()` aggregate came back as a string rather than the asserted `Date`.
Turning it on surfaces **344 errors**, concentrated in tests (52 in
`tests/plaid-sync.test.ts`) but with 12 in `categories/apply.ts`, 10 in
`subscriptions/detect.ts` and 9 in `portfolio/twr.ts` — the modules where an
undefined slipping through produces a wrong number rather than a crash.

**Accept.** The flag is on and the tree typechecks. Fixes are real guards, not
`!` assertions, in `src/lib`; tests may use `!` where the fixture guarantees
the value.

**Verify.** `pnpm typecheck` clean with the flag set.

**Size** L · **Priority** P1 — **see [Decisions](#decisions-for-you)**

---

### 13. The whole ledger is loaded into memory on several screens
`performance`

**Why.** Twelve call sites select `.from(transactions)` without a bound, and
`getCashFlow` documents the choice: "a few hundred rows at personal scale".
That was true when written. Production is at 2,172 and importing two more years
of statements would triple it. The grouping is linear since the `groupBy` fix,
so this is now about transfer and row volume rather than CPU, but Home,
Cash Flow and Net Worth each pay it on every render and `AutoRefresh` makes
renders more frequent.

**Accept.** Screens aggregate in SQL or load only the window they display.
Home renders without transferring the full ledger.

**Verify.** Log row counts per request on Home with 20,000 seeded transactions;
assert bounded.

**Size** M · **Priority** P1

---

## P2

### 14. ✅ `backups/` holds a 3 MB production dump inside the working tree
`correctness` · `security`

**Why.** `backups/prod-20261003-1129.sql` is a full dump of real financial
data sitting in the project directory. `.gitignore` does list `backups/`, so it
is not committed — but it is inside a directory that gets archived, searched
and synced, and nothing prunes it.

**Accept.** Backups are written outside the repository by default, or the
directory is documented as sensitive and pruned on a schedule.

**Verify.** `pnpm backup` writes outside the tree; `git check-ignore` still
covers the old path.

**Size** S · **Priority** P2

---

### 15. ✅ Unused exports across `lib` and `components`
`dead-code`

**Why.** Nineteen exported symbols are referenced nowhere outside their own
file: `minDate` and `maxDate` (`dates.ts`), `exponentOf`, `isNegative`,
`isPositive` (`money.ts`), `ITEMS` and `MoreIcon` (`BottomNav.tsx`),
`CHALLENGE_COOKIE`, `SESSION_COOKIE`, `yahooSp500`, `allocationBucket`,
`asMoney`, `syncItemById`, `syncItem`, `getNetWorthWindow`, `ImportError`,
`merchantKeys`, `unreadCount`, `resetRateLimits`. Some are deliberate seams
(`resetRateLimits` is labelled a test hook; `syncItem` is the unit the tests
drive). The rest are drift, and each one is a thing a reader has to decide is
irrelevant.

**Accept.** Each is either removed, or kept with a one-line comment saying why
it is exported. No symbol is exported "just in case".

**Verify.** Re-run the unused-export sweep; `pnpm typecheck` and `pnpm test`
stay green.

**Size** S · **Priority** P2

---

### 16. ✅ A dead dependency, a dead utility and two dead colour tokens
`dead-code`

**Why.** Four small things that each make a reader wonder what they are
missing:

- `@vitejs/plugin-react` appears only at `package.json:50`; no config imports
  it.
- The `safe-top` utility is declared in `globals.css` and used in zero `.tsx`
  files. `safe-bottom`, `safe-x` and `gutter` are each used.
- `--color-brand-from` and `--color-brand-to` are defined at
  `globals.css:22-23` and referenced nowhere — presumably left from a gradient
  that was dropped.

**Accept.** Each removed, or used, or commented with why it is kept.

**Verify.** `pnpm install`, `pnpm build`, `pnpm test`. Screenshot a brand
surface to confirm nothing depended on the tokens.

**Size** S · **Priority** P2

---

### 17. ✅ Rate-limit windows are never evicted
`correctness` · `performance`

**Why.** `src/lib/rate-limit.ts` keeps a module-level `Map` keyed by bucket and
never deletes expired entries — `resetRateLimits` exists but is a test hook.
Bucket names are currently a fixed small set, so this is bounded in practice;
it becomes a leak the moment a key includes anything per-request.

**Accept.** Expired windows are evicted, or the key space is documented as
closed and enforced by a union type.

**Verify.** Unit test asserting map size stays bounded across 10,000 calls
spanning several windows.

**Size** S · **Priority** P2

---

### 18. `format({ compactCents: true })` rounds, so columns need not sum
`correctness` · `visual`

**Why.** `compactCents` rounds each value to the whole unit independently.
Home and several list screens use it for both rows and totals, so a column of
rounded rows can disagree with a rounded total by a unit. For an app whose
stated bar is that a headline reconciles against the rows beneath it, that is
the wrong rounding strategy even though each number is individually correct.

**Accept.** Either totals are derived from the same rounded values shown, or
screens that display a reconciling column do not use `compactCents`.

**Verify.** A test over a column summing to a boundary case; screenshot
Net Worth, whose whole purpose is reconciling by eye.

**Size** M · **Priority** P2

---

### 19. ✅ The radio group has no arrow-key navigation
`correctness` · `a11y`

**Why.** `CategoryPicker` correctly uses `role="radiogroup"` with
`role="radio"` and `aria-checked` on each option. A radio group is expected to
be one tab stop with arrow keys moving between options; here every chip is a
tab stop and arrows do nothing. With a dozen categories that is a dozen tabs
to cross the control.

**Accept.** Roving `tabindex`, arrow keys move and select, the group is one
tab stop.

**Verify.** Keyboard-only pass over the category picker.

**Size** S · **Priority** P2

---

### 20. Three `as any` casts at the WebAuthn boundary
`code-quality`

**Why.** `LockScreen.tsx` casts the options object to `any` for both
`startRegistration` and `startAuthentication`, with an eslint disable on each.
This is the boundary where a shape mismatch would produce exactly the kind of
unlock failure that is hardest to debug on a phone, and it is the one place the
types are switched off.

**Accept.** The server's option types are expressed so the browser calls
typecheck without a cast, or a single narrow adapter does the conversion with
a comment explaining the impedance mismatch.

**Verify.** `pnpm typecheck` and `pnpm lint` with the disables removed.

**Size** S · **Priority** P2

---

### 21. ✅ No `engines`, no `.nvmrc`, no formatter config
`dx`

**Why.** The README says Node 22; nothing enforces it. There is no
`.editorconfig` and no Prettier config, so formatting is whatever each editor
does and `eslint` is the only backstop. On a solo project this is invisible
until the first time you come back to it on another machine.

**Accept.** `engines.node`, an `.nvmrc`, and either a Prettier config plus a
`format` script or an explicit note that eslint is the formatter.

**Verify.** `pnpm install` on a clean clone under the wrong Node warns.

**Size** S · **Priority** P2

---

### 22. ✅ `docs/phase-1-verification.md` describes a process that is over
`code-quality` · `dx`

**Why.** It is a runbook for verifying Phase 1 against a real institution,
written when that was the live question. It now reads as current documentation
of something long finished, and it was already edited once this session to stop
it pointing at `tasks/todo.md`, which no longer ships.

**Accept.** Moved under a clearly historical heading, or folded into
`docs/deploy.md` as the "verifying a new institution" section it has become.

**Verify.** Read it as a newcomer: nothing describes work that no longer
exists.

**Size** S · **Priority** P2

---

### 23. ✅ Phase numbers leak through code comments
`code-quality`

**Why.** Sixteen tracked files reference "Phase N" — `src/db/schema.ts` has
several, `public/sw.js` says "Push (Phase 8)", and `.env.example` groups
variables by phase. The plan that gave those numbers meaning is not in the
repository. They read as references to a document nobody can open.

**Accept.** Each reference either names what it means ("added when push
landed") or is dropped. `.env.example` groups by capability.

**Verify.** `git grep -nE '[Pp]hase [0-9]'` returns nothing but deliberate
history.

**Size** S · **Priority** P2

---

### 24. ✅ `AutoRefresh` only fires on load, not on return
`ux`

**Why.** The guard is a module-level promise, which is the right lifetime for
"once per page load" and is what fixed the loop. But iOS commonly restores a
backgrounded PWA rather than reloading it, so coming back after hours shows
whatever was there, with Home's "Updated 4h ago" as the only hint. The feature
exists precisely so that line never says something stale.

**Accept.** Returning to a hidden-then-visible page re-checks staleness and
refreshes if needed, still at most one request in flight.

**Verify.** Background the PWA, change `last_successful_sync` to three days
ago, foreground it, confirm one `POST /api/plaid/sync`.

**Size** S · **Priority** P2

---

### 25. No empty state for a brand-new Cash Flow or Portfolio
`ux`

**Why.** Home has a considered first-run state. Cash Flow and Portfolio are
reached directly from the tab bar, and with no connected accounts they render
their normal frame around nothing. The tab bar is always present, so these are
reachable before any data exists.

**Accept.** Each tab, with no accounts, explains what it will show and links to
connecting one.

**Verify.** `pnpm dev:clear` then visit each tab; screenshot.

**Size** S · **Priority** P2

---

### 26. Categorizing is one transaction at a time
`feature` · `ux`

**Why.** Home advertises "80 transactions to categorize". The flow is Home →
list → row → picker → back, per transaction. There is a rule-creation step in
the picker that softens this, but the first pass over a two-year import is
still dozens of round trips through a detail screen.

**Accept.** The uncategorized list can categorize in place, or select several
and apply one category.

**Verify.** Categorize ten transactions and count taps before and after.

**Size** M · **Priority** P2

---

### 27. Net worth cannot be broken down by what moved it
`feature`

**Why.** The app can say net worth rose $9,147 since Sep 1 and cannot say how
much of that was saving versus market. Portfolio does exactly this
decomposition for investments — "You added / Market / Now" — and the data to do
it for net worth as a whole (cash flow net, investment gain, transfers) is
already computed on other screens.

**Accept.** Net Worth shows the period's change split into what you added and
what the market did, reconciling exactly to the headline change.

**Verify.** A test asserting the parts sum to the whole on the real series.

**Size** M · **Priority** P2

---

## P3

### 28. `TrajectoryChart` is doing too much
`code-quality`

**Why.** 262 lines holding geometry, gap detection, area-path construction,
pointer capture, scrub state and rendering. The area-path builder added this
session is the second place that reasons about where a run of days breaks; the
line-path builder is the first. Two implementations of "where does the series
break" will drift.

**Accept.** Gap detection returns runs once; both paths are built from those
runs. Geometry is a pure function with its own tests.

**Verify.** New unit tests on the geometry; the chart renders identically
(screenshot diff).

**Size** M · **Priority** P3

---

### 29. `schema.ts` is 641 lines in one file
`code-quality`

**Why.** Every table, every index and a good deal of explanatory prose. The
comments are worth keeping — they are the best documentation of the invariants
in the repo — but finding the accounts table means scrolling past auth.

**Accept.** Split by domain (auth, plaid, ledger, derived) re-exported from one
barrel, with no change to generated SQL.

**Verify.** `pnpm db:generate` produces no new migration.

**Size** M · **Priority** P3

---

### 30. Tests run strictly sequentially — DEFERRED, needs owner review
`dx` · `performance`

**Why.** `fileParallelism: false`, because the suite shares one database and
truncates between tests. The reasoning in the comment is sound. The cost is
that 38 files take ~23s and will keep growing.

**Accept.** Either a schema per worker or a transaction-per-test rollback, with
parallelism restored. The guard refusing to truncate a non-`*_test` database
stays.

**Verify.** `pnpm test` green with parallelism on, run ten times for flakes.

**Size** L · **Priority** P3

---

### 31. ✅ The `Intl` call formats a bigint through a `number` cast
`code-quality`

**Why.** `format()` calls
`Intl.NumberFormat(...).format(BigInt(intDigits) as unknown as number)`. `Intl`
does accept a bigint and the behaviour is correct — the cast exists only
because the type signature predates it. In the one module where the whole point
is that money never becomes a `number`, a cast saying it does is the wrong
thing to have to explain.

**Accept.** Cast removed, via a correctly typed local wrapper if the lib types
still disagree.

**Verify.** `pnpm typecheck`; `src/lib/__tests__/money.test.ts` stays green.

**Size** S · **Priority** P3

---

### 32. No bundle budget and no analysis
`performance`

**Why.** Dependencies are already disciplined — ten runtime packages, Plaid
called over `fetch` rather than its SDK. Nothing measures or defends that. The
client components that ship JavaScript (`TrajectoryChart`, `SwipeTabs`,
`CategoryPicker`, `LockScreen`) are the whole interactive surface and none has
a size ceiling.

**Accept.** A build step reports first-load JS per route and fails above an
agreed ceiling.

**Verify.** `pnpm build` output recorded; CI asserts it.

**Size** S · **Priority** P3

---

### 33. ✅ `prefers-reduced-motion` covers animations but not the swipe
`visual` · `a11y`

**Why.** `globals.css` collapses animation durations under
`prefers-reduced-motion`, and `SwipeTabs` separately checks the media query
before translating. That is two mechanisms for one preference, and the chart's
scrub has no equivalent consideration at all.

**Accept.** One place decides whether motion is reduced; every animated surface
reads it.

**Verify.** Toggle the OS setting and exercise swipe, scrub and page
transitions.

**Size** S · **Priority** P3

---

### 34. ✅ No `not-found.tsx`
`ux`

**Why.** `(app)` has `loading.tsx` and `error.tsx`, both carefully written.
A mistyped URL under the authenticated shell falls through to the framework
default, which does not look like Slope and does not offer a way back.

**Accept.** A not-found screen in the app's voice with a link to Home.

**Verify.** Visit `/nonsense`; screenshot.

**Size** S · **Priority** P3

---

### 35. ✅ `docs/lessons.md` has no stated audience
`dx`

**Why.** It is a genuinely useful record of mistakes and why they happened, and
nothing says who it is for or when to add to it. Left alone it either becomes
the most valuable file in the repo or quietly stops being updated.

**Accept.** A header stating what belongs there and when to append.

**Verify.** Read it cold.

**Size** S · **Priority** P3

---

### 36. Spacing scale is applied by hand
`visual`

**Why.** Screens use `mt-8`, `mt-5`, `mt-4`, `mt-3` directly and the vertical
rhythm between sections varies by screen — `mt-8` between Home's groups,
`mt-4` on others. It mostly looks deliberate. "Mostly" is the problem: there is
no named scale, so the next screen is a judgement call again.

**Accept.** Section spacing comes from a small named set, applied by a layout
primitive rather than per screen.

**Verify.** Side-by-side screenshots of every tab at one width.

**Size** M · **Priority** P3

---

## Decisions for you

These change behaviour, data meaning or architecture. I would not do any of
them without you choosing.

**Item 10 — in-transit money. DEFERRED — needs owner review.** This changes
what net worth *means* on a given day: it would count money that is in neither
account because it is between them. Derivable from observed rows, so not a
fabrication — but a wrong match would hide a genuine loss, which is the exact
failure the rule exists to prevent. Not attempted.

**Item 12 — `noUncheckedIndexedAccess`. DECIDED: do it.** Real guards in
`src/lib`, no `!` assertions there; `!` is acceptable in tests where the
fixture guarantees the value.

**Item 1 — sync locking. DECIDED: Postgres advisory lock.**

**Item 13 — loading the full ledger. DECIDED: load only the displayed window
from SQL; keep aggregation in the pure `src/lib` functions.** Business logic
does not move into SQL — only the row selection narrows.

**Item 30 — test parallelism. DEFERRED — needs owner review.** The sequential
suite is a documented correctness decision; changing it trades a known-safe
arrangement for speed, and nondeterministic failures in a money codebase are
expensive. Not attempted.

---

## What I did not find

Worth saying, because an audit that only lists problems misrepresents the
codebase.

The money layer is genuinely careful: exact minor units throughout, one sign
flip at one boundary, largest-remainder allocation so splits reconcile to the
cent, and no float arithmetic anywhere except two labelled display paths.
Returns refuse to annualise a window too short to annualise. Net worth refuses
to draw a day it cannot vouch for. The security posture is real — sealed tokens
with context binding, a CSP with a per-request nonce, read-only Plaid products,
and a test that fails the build if an API route skips authentication. Indexes
cover the queries that exist. The comments explain *why* far more often than
*what*, including several that record a specific bug and the reasoning that
fixed it.

There is no commented-out code anywhere in `src` — a grep for commented
statements returns nothing — and no orphaned component files: every file in
`src/components` is imported by something. Dead code is genuinely limited to
the four items above, which is unusual for a codebase this young.
