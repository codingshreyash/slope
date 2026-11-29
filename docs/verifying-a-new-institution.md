# Verifying a new institution

Written when Plaid was first wired up, and kept because the checks are the
ones worth running whenever a new institution is connected — a bank that
behaves unlike the others is the normal case, not the exception.

A connection is only proven once it has run against the real thing. The
automated suite proves the logic; this proves the integration. Work through it
in order and write down what you find — including discrepancies. A recorded
discrepancy is worth more than a clean checklist that hid one.

## 0. Before you start

You need Plaid API credentials. Sandbox is enough for steps 1–6 and lets you
exercise every failure mode; a **real** institution needs Production access.

```bash
pnpm plaid:setup
```

It prompts for the client ID and secret, hides the secret as you type, and
verifies both against Plaid before writing anything to `.env.local`. Wrong keys
fail here with a reason rather than silently later, inside Link.

Restart `pnpm dev` afterwards so the new environment is picked up. The Accounts
page shows a warning while the credentials are unset, so you will know
immediately if they did not load.

If you seeded demo data while building, clear it first — otherwise you will be
verifying fiction:

```bash
pnpm dev:clear
```

## 1. Link a connection

1. Open Slope, go to **More → Accounts**.
2. Tap **Connect account**. Plaid Link opens.
3. In Sandbox, use `user_good` / `pass_good` and pick any institution.
4. Link closes and the page refreshes with the institution listed.

**Expect:** institution name, `Connected`, a sync timestamp, and one row per
account with a balance.

**If it fails:** the error appears under the button. `PLAID_CLIENT_ID and
PLAID_SECRET are not set` means the env did not load. `INVALID_API_KEYS` means
the credentials do not match `PLAID_ENV`.

## 2. Confirm the access token never reached the browser

This is the security claim that matters most, so check it rather than trusting it.

1. DevTools → Network → the `/api/plaid/exchange` response. It should contain
   `{ ok: true, result: {...} }` and no token.
2. DevTools → Application → Local Storage, Session Storage, Cookies. No Plaid
   token anywhere.
3. In the database, the stored token is ciphertext:

```bash
docker exec slope-db psql -U slope -d slope -c "select left(access_token, 24) from plaid_items;"
```

**Expect:** every row starts with `v1.` followed by base64url. If you see
`access-sandbox-…` in plaintext, stop and fix it before going further.

## 3. Verify balances against the institution

Open your bank's own app or website side by side.

For each account, compare Slope's balance to the institution's. Note that:

- A **credit card** shows the amount owed as a positive number. That is
  deliberate — see the note at the bottom of the Accounts page.
- **Available** and **current** differ when charges are pending. Slope shows
  available only when it differs.
- An **investment account balance** may include uninvested cash, so it can
  exceed the sum of holdings. That is not a bug; see step 6.

**Write down** any account whose balance does not match, and by how much.

## 4. Verify transactions

Go to **More → Transactions**. Compare the newest ten against the institution.

Check specifically:

- **Sign.** A purchase is negative. A deposit or refund is positive and green.
  If a purchase shows positive, the sign flip in `lib/plaid/normalize.ts` is
  wrong and every downstream number will be too.
- **Date.** Matches the institution's posted date, not shifted by a day.
- **Amount.** Exact to the cent.
- **Pending.** Anything the institution shows as pending is flagged.

## 5. Sync twice and confirm no duplicates

This is the acceptance test.

1. Note the transaction count:

```bash
docker exec slope-db psql -U slope -d slope -c "select count(*) from transactions;"
```

2. Tap **Sync** on the institution. The button reports what changed.
3. Tap **Sync** again immediately.
4. Re-run the count.

**Expect:** the second sync reports `0 new`, and the count is unchanged. If it
grows, synchronization is not idempotent — that is a stop-everything bug.

Also confirm no duplicate provider ids exist at all:

```bash
docker exec slope-db psql -U slope -d slope -c \
  "select provider_transaction_id, count(*) from transactions group by 1 having count(*) > 1;"
```

**Expect:** zero rows.

## 6. Verify holdings (investment accounts only)

Go to **Portfolio**. For each account, compare against the brokerage:

- Every position you hold appears.
- Share counts match, including fractional shares.
- Per-position value matches the brokerage's own mark.
- The account total equals the sum of positions.

**Expect a difference** between the Portfolio total and the Accounts balance if
the account holds uninvested cash. Note the amount and check it equals the cash
balance the brokerage reports. If it does not, write down the gap.

## 7. Exercise the failure paths

In Sandbox you can force an expired login:

```bash
curl -s -X POST https://sandbox.plaid.com/sandbox/item/reset_login \
  -H 'Content-Type: application/json' \
  -d '{"client_id":"'"$PLAID_CLIENT_ID"'","secret":"'"$PLAID_SECRET"'","access_token":"<token>"}'
```

Then tap Sync.

**Expect:** the institution shows `Reconnect required` with the error code, and
the button becomes **Reconnect**. Tapping it opens Link in update mode; after
re-authenticating, the status returns to `Connected` and no accounts are
duplicated.

## 8. Check the logs

```bash
# in the terminal running pnpm dev
```

**Expect:** no access tokens, no balances, no merchant names, no connection
strings. Errors should name a code and nothing else.

## What this does not cover

Deliberately absent, and not a gap to report:

- **Webhooks.** `/transactions/sync` with a stored cursor makes them
  unnecessary for a manually-synced personal deployment. Adding one would mean
  a public endpoint, JWT verification, and a replay window — real attack
  surface for no capability Slope needs.
- **Scheduled sync.** Covered by the daily cron, not by this.
- **Slope's own categories, rules, splits, transfer detection, net worth,
  returns.** Phases 2 and 5.

## A faster path when Link's UI is in the way

Sandbox can mint a public token directly, skipping the Link dialog entirely:

```bash
CID=$(grep '^PLAID_CLIENT_ID=' .env.local | sed 's/.*="\(.*\)"/\1/')
SEC=$(grep '^PLAID_SECRET=' .env.local | sed 's/.*="\(.*\)"/\1/')
curl -s -X POST https://sandbox.plaid.com/sandbox/public_token/create \
  -H 'Content-Type: application/json' \
  -d "{\"client_id\":\"$CID\",\"secret\":\"$SEC\",\"institution_id\":\"ins_109508\",\"initial_products\":[\"transactions\",\"investments\"]}"
```

Then POST the `public_token` to Slope's own exchange endpoint with a session cookie
(`pnpm dev:session` mints one) and an `Origin` header. This exercises everything
Slope owns and skips only Plaid's hosted UI — useful for repeated runs, and the
only practical route under browser automation.

## Recording results

Record findings alongside the plan. For each
discrepancy: the account, what Slope showed, what the institution showed, and
whether the cause is known.
