# Deploying Slope

Target: Vercel + Neon (decision D8). Everything here is a step only you can
take, because each one needs an account or a secret.

## Before you start

An existing local instance holds **your transactions, linked institutions, holdings, and account snapshots**. The snapshots matter most: an investment balance cannot be
reconstructed after the fact, so every day of net-worth history is a day Slope
observed and can never observe again. The steps below move that data rather
than starting empty.

## 1. Create the database

Make a Neon project and copy its pooled connection string. It must include
`?sslmode=require`.

## 2. Copy your data across

```bash
TARGET_DATABASE_URL='postgresql://...neon.tech/slope?sslmode=require' pnpm deploy:data
```

It refuses to run if the target already holds tables, and compares row counts
table by table afterwards.

## 3. Push to GitHub

```bash
gh repo create slope --private --source=. --push
```

Private. `.env.local` is gitignored, but the repository still describes exactly
how your money is organised.

## 4. Deploy

```bash
vercel login
vercel link
vercel --prod
```

The first deploy will fail to boot until step 5 — env validation is fail-fast by
design.

## Database changes on deploy

Production deploys apply migrations automatically. Vercel runs the
`vercel-build` script instead of `build`, which runs `scripts/vercel-migrate.mts`
and then `next build`:

- **Production only.** Preview deploys skip it, so an unmerged branch never
  changes the real database, even if previews share its URL.
- **Fails closed.** If a migration fails, the build fails and the deployment
  already live keeps serving.
- **Direct connection when available.** It uses `DATABASE_URL_UNPOOLED` (set by
  Vercel's Neon integration) in preference to the pooled `DATABASE_URL`.
- `pnpm build` on your machine is unchanged and needs no database.

Because the old deployment keeps serving until the new one is promoted, every
migration must be safe for the previous code: add columns and tables freely,
but rename or drop only in a later deploy, once nothing reads the old shape.

To apply migrations by hand (for example before a CLI deploy):

```bash
DATABASE_URL='<production url>' pnpm db:migrate
```

## 5. Environment variables

Set these in the Vercel project (Settings → Environment Variables). Take the
values from your `.env.local`; they should never pass through a chat window or a
shell history.

| Variable | Value |
|---|---|
| `DATABASE_URL` | The Neon pooled URL from step 1 |
| `SLOPE_ENCRYPTION_KEY` | **The same key as `.env.local`** |
| `SLOPE_TZ` | `America/New_York` |
| `SLOPE_ORIGIN` | `https://your-app.vercel.app` — exact, no trailing slash |
| `SLOPE_RP_ID` | `your-app.vercel.app` — hostname only, no scheme |
| `PLAID_CLIENT_ID` | From `.env.local` |
| `PLAID_SECRET` | From `.env.local` |
| `PLAID_ENV` | `production` |
| `CRON_SECRET` | From `.env.local` |
| `SLOPE_VAPID_PUBLIC_KEY` | `pnpm push:keys` |
| `SLOPE_VAPID_PRIVATE_KEY` | Same run |

**The encryption key must match.** With a different key the Plaid tokens that
came across are unreadable and every institution has to be linked again.

`SLOPE_ORIGIN` and `SLOPE_RP_ID` must match the domain exactly. They are checked
on every request and on every passkey ceremony; a mismatch fails closed.

## 6. Create a passkey on the new domain

Open the deployed URL. It will offer setup, **even though your local passkey
exists** — a passkey is bound to the domain that created it, so `localhost` and
the deployed host need separate ones. Your local passkey keeps working locally.

## 7. Confirm it works

- Sign in with the new passkey
- **More → Accounts → Sync** — the Plaid tokens should work unchanged, which
  proves the encryption key came across correctly
- Home should show the same net worth, and the trajectory should still have the
  snapshots from before the move
- Add Slope to your home screen, then **More → Notifications → Enable on this
  device**. Push needs HTTPS and an installed PWA, which is why it could never
  be tested on localhost.

## 8. The daily job

`vercel.json` schedules `/api/cron/daily` for 09:00 UTC. Confirm it ran the next
day: More → Accounts should show a fresh sync time.

This job is what makes the net-worth chart fill in. **A missed day is a
permanent gap** — an investment balance recorded nowhere cannot be recovered
later.

## OAuth institutions

Large banks (Chase, Wells Fargo, Schwab) redirect to their own site during Link.
Register `https://your-app.vercel.app/accounts` in the Plaid dashboard under
Developers → API, then set `PLAID_REDIRECT_URI` to the same value. This is now
possible for the first time; localhost could never satisfy it.

## Signing in after a move

A passkey is bound to the domain it was created on. Copy the database to a new
host — or put Slope behind a custom domain — and the owner arrives with a
credential that cannot work there, on a deployment that already holds real
balances.

Slope treats that as adoption, not first-run setup. `/setup` asks for
`SLOPE_CLAIM_SECRET` and attaches the new passkey to the owner who already
exists; it never creates a second user, because every account and transaction
belongs to the first one. Set the variable before the deployment is reachable:

```
node -e "console.log(require('crypto').randomBytes(24).toString('base64url'))" \
  | vercel env add SLOPE_CLAIM_SECRET production --sensitive
```

Without it, that path is refused outright. An empty deployment has nothing to
protect and still claims in one tap.

Credentials from the old domain are left alone and keep working there.

## Known limits of this deployment

- **Rate limiting is in-process.** Vercel may run several instances, in which
  case the limits bound each one rather than the deployment. See the threat
  model.
- **The cron reads cached balances, not live ones.** Asking multiple institutions
  for live balances can approach or exceed the 60-second serverless budget — a
  single slow institution can take over 30 seconds — causing the job to time
  out and record nothing. It now calls `/accounts/get` and finishes in a few
  seconds. The figures are hours old at worst, and a missed run leaves a
  permanent hole in the net-worth chart, so stale beats absent here.
- **Manual sync still fetches live and is allowed 300 seconds.** Someone tapped
  the button and is waiting for a current number, so it pays the full cost. If
  Vercel's plan ever caps below that, sync one institution per request rather
  than silently falling back to cached figures on a screen that says otherwise.

## Where backups go

`pnpm backup` writes to `~/.slope-backups` — outside the repository, mode
0700. A dump is every balance and every transaction in one readable file, and
inside the working tree it is one `git add -f`, one editor search or one
folder sync away from somewhere it should not be; `.gitignore` only prevents
the first of those. Set `SLOPE_BACKUP_DIR` to put it elsewhere.
