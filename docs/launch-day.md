# Launch day

The order of the day the live site opens, and what must be true before it does. The live site starts empty: the
production database gets the cities, areas and categories and nobody else (`buildBase`). It runs no demo code
(`npm run check:prod` proves it before every deploy). For a release in general, see *Releasing* in
`docs/runbooks.md`; this page is only what's special about the first one.

## Must be true first (by the day before)

The live API refuses to run without the first three, on purpose: every request fails until they're in. So they are
not optional, and a deploy without them shows up at once.

| # | What | Why it can't wait | How we know it's done |
|---|------|-------------------|-----------------------|
| 1 | **Email connected**: `MAIL_PROVIDER=live`, `RESEND_API_KEY`, `BREVO_API_KEY`, `MAIL_FROM` on the domain | Sign-in is by emailed code; the live site refuses the test outbox | A team member signs in on the live site and the code arrives |
| 2 | **Stripe live**: the live secret (or restricted) key and the webhook signing secret, the webhook pointed at the live site | The live API refuses the test processor | The $1 check below |
| 3 | **`MONEY_ENV=production`** (already in `packages/api/wrangler.jsonc`) | Picks live money | `wrangler.jsonc`, and Team → Money says live |
| 4 | **The domain** on the production site Worker; `PUBLIC_URL` (links in emails) and the repository variable `PRODUCTION_URL` set to it | Email links and the after-deploy check use it | The deploy's own check says the site answers |
| 5 | **`TEAM_EMAILS`**: the team's sign-in emails, comma-separated | Who gets Team screens and alerts | Each team member signs in and sees Team |
| 6 | **Legal pages filled in**: company name, address, contact email, copyright agent; a lawyer has read them | Stripe and the law ask for them | `/#/legal/*` shows no blanks |
| 7 | **The rehearsal passed on staging**: wipe, the busy-day script, the payments walk-through on Stripe test mode, a restore, a rollback | Each runbook tried for real once | Its notes, with dates |
| 8 | **CI green on the release commit**, and the GitHub `production` environment requires the repository owner's approval | Nothing reaches production unchecked | The Actions tab |

Secrets go in from a machine signed in to Cloudflare, never into the repository:

```sh
cd packages/api
npx wrangler secret put RESEND_API_KEY --env production   # and BREVO_API_KEY, the Stripe key and webhook secret
npx wrangler secret list --env production                 # names only: check every one is there
```

## The day

1. **Deploy.** Actions → *Deploy* → `production`, from the release commit; approve it. The workflow checks the site
   answers.
2. **Look at it empty.** Search shows no talent. Team → Health shows today's usage near zero, and Alerts shows nothing.
   `/robots.txt` allows search engines, and `/sitemap.xml` answers.
3. **The team signs in** with emailed codes and sees Team.
4. **The $1 check (real money, both ways).** Team member A makes a test profile with a $1 package. Team member B books
   it and pays with their own card, and A accepts and marks it done. In Team → Money the team refunds it in full.
   Then:
   - Team → Money → *Ledger vs processor* says they agree;
   - the Stripe dashboard shows the charge and the refund;
   - B's card statement shows both, within days.
   Then hide the test profile (Team → People → find A → *Hide…*). If any part fails, stop here: payments stay
   closed until it's understood (*Stripe webhooks failing* and *A payment stuck* in `docs/runbooks.md`).
5. **Real profiles in.** Send each performer an invite link (Team → Results → *Invite links*). They join on their phones with their own
   photos and prices. Team → Results → *Onboarding* shows who is bookable and where people get stuck; help the stuck
   ones the same day.
6. **Open the doors.** Share profile links (`/p/<handle>`) and the home page.
7. **The first hours.** Watch:
   - Team → Health: the usage percentages, the Alerts list, the backup points;
   - Team → Money: payments, and ledger against processor;
   - Team → Reports.

   For the Worker's own errors, run `npx wrangler tail --env production` in `packages/api`.

   Roll back first and investigate after (*A bad deploy*) if any of these happen:
   - sign-in fails;
   - a payment fails that should have worked;
   - the error alert fires.
8. **End of day.** Note what happened, what people asked, and what broke, while it's fresh.

## Open decisions

- **If live payments aren't ready in time.** The plan's gate: real charges on launch day only if the Stripe live
  account is done by Jan 2. If it isn't, the site can't open as built, because the live API refuses to run without
  Stripe. The owners decide between: opening with booking requests and messages while payment says "opens soon" (a
  switch to build), opening on a later day, or something else.
- **Error tracking** (Sentry) and an outside **"site is down"** check are the repository owner's call (OPS-1, OPS-2). Until then, the
  first hours rely on the in-app alerts and `wrangler tail`.

*Tried:* not yet. The parts each have their own tests and runbooks; the whole day gets its rehearsal on staging
(must-have 7).
