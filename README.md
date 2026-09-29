# Slope

A self-hosted dashboard for my own finances. It connects to my banks and brokerages
through Plaid, stores everything in my own Postgres, and answers four questions:

- What am I worth?
- How are my investments actually performing?
- Where is my money going?
- What am I subscribed to?

It is single-user and read-only. It cannot move money, and it is not trying to be a
budgeting app.

## Why I built it

Every personal finance app I tried was wrong about something and confident about it.
Transfers between my own accounts counted as income. Deposits into a brokerage showed up
as investment gains. A chart would happily draw a line through months where the app had
no idea what my balance was.

The rule here is the opposite: **a wrong number is worse than a missing number.** Where
Slope can't derive something honestly it shows nothing and says why. The net-worth chart
only covers days where every account's balance is known, so connecting a new brokerage
shortens it — that's correct, not a bug. Returns aren't annualised over a window too
short to annualise. "Typical spending" needs six complete months before it appears.

## What it does

**Net worth** — every account summed daily, grouped so the headline reconciles against
the rows beneath it by eye. Cash balances are reconstructed backwards from transactions;
investment balances aren't, because a market move leaves no transaction behind.

**Portfolio** — value, and what the market did to it with deposits taken out, shown as a
ledger that sums exactly: started at, you added, market, now. Compared against the S&P 500
over the same days; an annual (money-weighted) rate appears only once there is a year of
history. The same view exists per account. Contributions are never counted as performance.

**Cash flow** — spending so far against a typical month, income against spending by month,
category breakdown with each category's own typical month. Transfers between my own
accounts net to zero, including a Zelle or Venmo to my own account at a bank Slope doesn't
see (recognised by my name, set in Settings) and a payment-app cash-out. A payment to
anyone else is not a transfer. Dinners over $100 prompt a split, so when friends pay me
back only my share counts as spending.

**Subscriptions** — recurring charges detected from cadence regularity rather than a
merchant list, so it finds the obscure ones and doesn't call my coffee habit a
subscription.

**Statement import** — CSV from Capital One, Chase, TD, Fidelity, or a generic
`Date, Description, Amount`, with duplicate detection against what Plaid already synced.

## Money handling

The things that silently produce wrong numbers, and what stops them:

- All money is `bigint` minor units with an explicit currency. No floats anywhere except
  the final formatting call.
- One sign convention: positive is money into the account. Plaid's inverted convention is
  flipped in exactly one file.
- Financial dates are `DATE` strings, never timestamps. A timezone decides what "this
  month" means, never what day a transaction happened on.
- Transfers between my own accounts are matched into pairs and excluded from both income
  and spending.

The full set is in [docs/engineering-principles.md](docs/engineering-principles.md).
The correctness tests for these are written before the UI that displays the number.

## Stack

Next.js (App Router) and React on TypeScript, Postgres via Drizzle, Tailwind. Plaid is
called through a small hand-rolled fetch + zod client rather than the SDK, so the surface
Slope depends on is only the nine endpoints it actually uses. Passkeys via WebAuthn with a
five-minute idle lock. Web push for notifications. Vitest for tests.

Business logic lives in `src/lib/` as pure functions with no framework coupling — the
hosting target should stay replaceable.

## Running it

Needs Node 22, pnpm, and Postgres.

```bash
pnpm install
cp .env.example .env.local     # fill in the values below
pnpm db:migrate
pnpm dev
```

`.env.example` lists what's required. The ones worth calling out:

| Variable | What it's for |
| --- | --- |
| `DATABASE_URL` | Postgres connection string |
| `SLOPE_ENCRYPTION_KEY` | 32 bytes, base64. Encrypts Plaid tokens at rest |
| `SLOPE_ORIGIN` / `SLOPE_RP_ID` | Must match where it's served; passkeys are bound to the domain |
| `PLAID_CLIENT_ID` / `PLAID_SECRET` | From the Plaid dashboard |
| `CRON_SECRET` | Authenticates the daily sync |

Without Plaid keys, `pnpm dev:seed` loads a realistic demo household (eleven months of
cash activity, investments connected six months ago) through the real classification
pass, and `pnpm dev:session` prints a session cookie for a browser without a passkey.
`pnpm dev:clear` removes it.

Helpers: `pnpm plaid:setup` walks through credentials, `pnpm push:keys` generates a VAPID
pair, `pnpm import:csv <file> --account <mask>` previews a statement import and needs
`--apply` to write anything.

On a phone, add it to the home screen — iOS only offers passkeys and notifications to an
installed PWA.

## Security

Plaid access tokens are AES-256-GCM encrypted at rest and only ever decrypted server-side.
Only read-only Plaid products are requested — no payment initiation, no account/routing
numbers. Sessions store a hash of the cookie token, not the token. There's a CSP with a
per-request nonce, and a test that fails the build if an API route or server action skips
authentication.

Moving the database to a new host deliberately leaves sessions and push subscriptions
behind; those are bound to the origin they were created on.

## Scope

Deliberately not here: AI features, financial advice, hard budgets, manually entered
assets, multi-user, light mode, analytics. A feature being easy to build isn't a reason
to build it.
