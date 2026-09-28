# Engineering principles

The rules Slope is built to. Read this before changing anything structural.

---

## The bar

This is financial software I intend to trust unattended. The standard is not "it works on
my machine" — it's "I trust this enough to stop checking whether it still works."

A wrong number is worse than a missing number. Every time there's a choice between showing
something approximate and showing nothing, show nothing and say why.

## Non-negotiable invariants

These are the ones that produce silently wrong money if violated.

1. **No floats for money.** All monetary values are `bigint` minor units with an explicit
   currency. Arithmetic happens only in `lib/money.ts`. No `parseFloat`, no `Number(amount)`,
   no `toFixed` math. Formatting is the only place a float may appear, at the very edge.

2. **One sign convention.** Internally, positive = money into the account, negative = out.
   Plaid's inverted convention is flipped exactly once, in `lib/plaid/normalize.ts`.
   Nowhere else negates an amount.

3. **Financial dates are `DATE`, not timestamps.** Plaid's `date` is already the resolved
   financial date and is stored verbatim. `SLOPE_TZ` governs what "this month" means when
   Slope aggregates — not what day a transaction happened on.

4. **Never fabricate history.** No interpolation, no zero-fill, no extending a chart because
   it looks short. `history_valid_from` gates what can be displayed. If one account can't be
   reconstructed, the whole net-worth chart shortens. That's correct.

5. **Contributions are not returns.** A deposit into an investment account never appears as
   investment performance. Ambiguous inflows are classified as contributions — understating
   gains is the safe failure direction.

6. **Transfers are neither income nor spending.** Money moving between the owner's own
   accounts nets to zero in every cash-flow calculation.

7. **Secrets stay server-side.** Plaid access tokens are AES-256-GCM encrypted at rest,
   decrypted only in server code, and never appear in a response body, a log line, or a
   client component. `PLAID_SECRET`, DB credentials, and `SLOPE_ENCRYPTION_KEY` likewise.

8. **Slope cannot move money.** Read-only Plaid products only — `transactions` and
   `investments`. No payment initiation, no transfers, no auth/routing-number access.

## Testing posture

Correctness tests are written **before** the UI that displays the number — not after.
This list is the acceptance gate, not a follow-up chore:
net worth reconciliation, transfers, contributions, pending→posted, resync idempotency,
CSV double-import, split reconciliation, exclusions, subscription false-positives,
timezone boundaries, currency mixing.

## Design constraints

- Dark mode only. Palette and type scale live as CSS tokens in `src/app/globals.css` —
  use the tokens, never raw hex.
- Brand purple is `#7C6CF2`. Text on a brand surface uses `text-on-brand`,
  never a hardcoded colour — that token carries the contrast decision.
- Color is information, not decoration. Not every positive number is green.
- Tabular numerals for all financial values.
- Charts are minimal and subordinate to the number: no axes, grids, legends, or tick labels.
- No emojis, no gamification, no motivational copy, no AI sparkle icons, no health score.
- Insights are conditional. If nothing genuine exists, render nothing.

## Scope discipline

Before adding anything, ask: does this help answer *Where am I? What changed? Where am I
heading?* If not, it doesn't belong. A feature being easy to build is not a reason to build it.

Explicitly out of scope for V1: AI/LLM anything, financial advice, hard budgets, manual
assets, multi-user, light mode, analytics, session replay.

## Conventions

- `pnpm` only. Node 22.
- Business logic lives in `src/lib/` as pure functions with no framework or hosting coupling —
  the deployment target must stay replaceable.
- Server-only modules import `server-only`. Client components are the exception, not the default.
- Commits: `feat:` `fix:` `chore:` `test:` `docs:` `refactor:`, lowercase, imperative, one
  logical change each.
