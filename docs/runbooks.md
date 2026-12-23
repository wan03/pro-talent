# Runbooks

What to do, step by step, when something goes wrong with the running site. For what the team does with people
(reports, refunds, no-shows, hacked accounts), see [playbook.md](playbook.md).

Who: steps marked **(Cloudflare)** need someone signed in to the Cloudflare account. Steps marked **(team)** need a
team account in the app.

The two Workers:

| Worker | Code | What breaks without it |
|---|---|---|
| `tampa-talent-api-prod` | `packages/api` | Everything that loads or saves |
| `tampa-talent-pro-prod` | `apps/pro` + `packages/gate` | The site itself (pages, profile links, robots, sitemap) |

Staging is the same with `-staging`. Every Wrangler command below takes `--env production` (or `--env staging`)
and runs in the folder of the Worker it acts on.

Each runbook says how far it has been tried: here (local stack and tests), on staging, or not yet.

---

## Paused for the day

**What people see:** "TampaTalent is paused for today. It's back at 7:00 PM (Tuesday)…". The page checks again by
itself, every five minutes and once the time comes, and opens on its own.

**Why:** the site runs on Cloudflare's free plan, which allows a set number of database requests and rows read and
written per day. Past it, Cloudflare refuses until 00:00 UTC (7 PM Eastern, 8 PM in summer). The API answers 503
`paused` with that time (`packages/api/src/paused.ts`). Nothing saved is lost.

1. **Confirm it.** Open the site; the paused page names the time. The team screens are paused too, so the numbers
   are in the Cloudflare dashboard **(Cloudflare)**: Workers & Pages → `tampa-talent-api-prod` → Metrics, and
   Storage & databases → Durable Objects.
2. **Decide:**
   - **Wait.** It comes back by itself at 00:00 UTC.
   - **Pay to lift it now.** The Workers Paid plan (from US$5 a month) has no daily cut-off: past what's included,
     usage is billed instead. Switching takes effect at once. This is the Cloudflare account owner's call.
3. **Afterwards:** next day, Team → Health → *Last 30 days* shows which number ran out (requests, starts, rows
   read, rows written). Find what drove it: a crawler, a loop in the app, a busy day.
4. **Before next time:** every team account is alerted, in the app and by email, at 50% and 80% of each limit (Team →
   Health → *Alerts*). The 80% alert is the one to act on: once the site is paused, the database can't run, so a
   "used up" alert may not get out.

*Tried:* here. The 503 and its time are tested (`paused.test.ts`). In the browser, with the API answering
`paused`: the page and its wording, axe clean on a desktop and a phone, and it opened by itself when the time came.

## Releasing

How a release goes, so a bad one is quick to spot and undo:

1. **Staging first.** On GitHub: Actions → *Deploy* → Run workflow → `staging`, from `main`. It runs every CI check,
   then `scripts/deploy.mjs`: builds, checks the production bundle has no demo parts, deploys the API and then the
   site, each version tagged with the commit (`wrangler deployments list` shows it), and checks the site answers.
   Walk the change on staging.
2. **Then production,** the same way with `production`. It waits for the repository owner's approval in GitHub before it runs.
   Production deploys only from CI: the script refuses one from a laptop.
3. **Database changes** run when the new API first starts, after the database marks a restore point (Team → Health →
   Backups shows it), so there is always a point from just before the change.
4. **Ship a Durable Object class change alone** (see below): a rollback can't cross one.

The workflow needs, in the repository's Actions settings: the secrets `CLOUDFLARE_API_TOKEN` (a token allowed to
edit Workers) and `CLOUDFLARE_ACCOUNT_ID`, and the variables `STAGING_URL` and `PRODUCTION_URL` for the live check.
Staging can also be deployed from a signed-in machine: `SITE_URL=<staging address> node scripts/deploy.mjs staging`.

*Tried:* here, as a dry run (`node scripts/deploy.mjs staging --dry-run`, the same for production): both Workers
bundle, the production API has no demo parts, and the script refuses uncommitted changes and production outside
CI. *For real:* staging deployed from a machine on 2026-12-23, tagged with its commit; the site and `/api/meta`
answered. Through GitHub: waits on the secrets above.

## A bad deploy

**Signs:** right after a deploy, pages fail or errors jump, a main path breaks (sign-in, booking, paying), or people
write in.

1. **Roll back first, investigate after (Cloudflare).** In the broken Worker's folder:
   ```sh
   npx wrangler deployments list --env production    # the last 10, newest first: version ids, each tagged with its commit
   npx wrangler rollback <version-id> --env production --message "why"   # the version before the bad one
   ```
   Or in the dashboard: Workers & Pages → the Worker → Deployments → ⋯ → Rollback. It reaches every request within
   about half a minute; until then some requests still get the newer version, so check twice before deciding it
   didn't help. If only the site broke, roll back `tampa-talent-pro-prod`; if loading or saving broke, the API.
2. **Data isn't rolled back, and that's safe here.** Cloudflare rolls back the code, never the database. The older
   code then runs on tables the newer one may have added to. That works because every migration only adds tables,
   indexes and columns a row can leave out. The code ignores migrations it doesn't know, and two tests in
   `migrations.test.ts` ("a rollback stays safe") enforce both. If a release ever has to remove or rename
   something, it needs its own plan, written before it ships.
3. **A rollback can't cross a Durable Object class change** (adding, renaming or deleting a class in
   `wrangler.jsonc`). Ship those alone, never with other changes.
4. **If the bad release damaged data,** rolling back the code doesn't repair it. Go to *Putting the database back*.
5. **Then:** find the cause, fix it, test on staging (`npm test`, `npm run check:prod`, `npm run check:a11y`), and
   deploy the fix. A rollback is undone by the next deploy, so that next deploy must carry the fix.

*Tried on staging (2026-12-23):* the API rolled back one version and forward again with `wrangler rollback`; each
took 10 to 30 seconds to reach every request, checked by a field only the newer version returns. The rollback-safety
tests run in `npm test`.

## Putting the database back

For data a release or a mistake damaged. Everything after the chosen moment is lost: accounts, bookings, messages,
payments, reviews. Only with the repository owner.

1. **Pick the moment (team).** Team → Health → *Backup points* lists the point marked before each migration.
   Durable Objects keep 30 days of history, so any time in the last 30 days can be chosen.
2. **Restore (team).** *Restore to here…*, type RESTORE. The answer carries an **undo code**: write it down. The
   database restarts on the old state within a second.
3. **Money doesn't go back.** Payments and refunds made in Stripe after that moment still happened. Compare Team →
   Money → *Ledger vs processor*, then list the payments made since in the Stripe dashboard. Record or refund each
   one; never by guesswork.
4. **Tell people** whose bookings or messages were lost (the support address, OPS-4).
5. **Changed your mind?** Restore again with the undo code. It goes back to just before the restore.

*Tried on staging (2026-12-23):* a setting changed, then a restore to a time a few seconds before it: the change was
gone within 5 seconds, sessions kept working. Then the undo code: the change was back. Tester feedback lives in its
own database and isn't touched by a restore. Locally, Cloudflare's emulator refuses restores with the plain error.

## Stripe webhooks failing

*Applies once payments run on Stripe (PAY-2).* Stripe tells the app when a payment succeeds, fails or is disputed
by calling a webhook. If those calls fail, the app's ledger falls behind Stripe.

**Signs:** an alert ("The ledger and the payment processor disagree"), from the nightly check or the one that runs
with traffic. Team → Money → *Ledger vs processor* shows a difference. The Stripe dashboard → Developers → Webhooks
shows failed deliveries for the endpoint. People say they paid but the booking says they didn't.

1. **Nothing is lost yet.** In live mode Stripe retries each event for up to three days, with growing gaps.
2. **Find why (Cloudflare, Stripe):**
   - Is the API up? (See *Paused for the day* and *A bad deploy*.)
   - Was the webhook signing secret rotated in Stripe but not in the Worker? If so, put the new one in with
     `npx wrangler secret put <name> --env production` (the secret's name is set when PAY-2 is built).
   - Does the endpoint's URL match the live domain?
3. **Fix, then catch up.** After the fix, Stripe's own retries deliver the rest. To hurry one along: *Resend* on the
   event in the dashboard (up to 15 days old), or `stripe events resend <event_id> --webhook-endpoint=<endpoint_id>`
   (up to 30 days). The app handles each event once, so a resend or a retry never pays or refunds twice.
4. **Check:** *Ledger vs processor* matches again.

*Tried:* not yet. Waits on PAY-2 (the Stripe adapter and its webhook endpoint), which waits on Stripe test keys.

## A payment stuck

Where money can wait, and what moves it:

| Where | Seen in | What moves it |
|---|---|---|
| The client hasn't finished their bank's check | Team → Money → Payments: *Waiting for the bank* | The client finishes it on the payment page. If they gave up, the booking stays unpaid and the client can cancel it for free. Nothing was charged. |
| Pay is due but the talent has no bank account | Team → Money → Payouts; the talent's *Get paid* tab | The talent adds their bank account. What's waiting goes out as soon as they do. |
| Pay is on hold (a problem was reported) | Team → Money → *On hold* | The team decides (playbook: *A refund request*). |
| Pay is on hold (a chargeback) | Team → Money → *Chargebacks* | The bank decides (playbook: *A chargeback*). |
| The ledger and the processor disagree | Team → Money → *Ledger vs processor* | See *Stripe webhooks failing*. Never move money by hand to make the numbers match. |

*Tried:* here, with the test processor: a held payment partly refunded and released (TS-3), the bank check and
chargebacks (PAY-1 tests). With Stripe: waits on PAY-2.

## An account taken over

Follow the playbook (*A hacked account*). In short (team): Team → People → find them → **Pause sign-in…** (this
signs out every device), check it's really the owner, **Set their email…**, then **Let them sign in again**.

If many accounts are hit at once (a leaked list, a bug):
1. Pause the worst-hit accounts the same way.
2. If the cause is in the code, roll back (*A bad deploy*).
3. The team writes to the people affected. Within 30 days of discovery, check what Florida's data-breach law
   (§ 501.171) asks of us. That's the business owner's call, with a lawyer, not the team's.

*Tried:* here. Pause, set email and lift the pause are tested (`people.test.ts`) and walked in the browser (TS-3).
