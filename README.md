# TampaTalent

A local marketplace for Tampa Bay talent: photographers, DJs, musicians, venues, food trucks, rentals. People
search in plain English or Spanish, book a date, pay through the site (held until the job is done), message, and
review. Talent can also offer lessons: single lessons, packs, and group classes.

Status: in testing, with made-up people and Stripe test cards. Nothing real is charged.

## Layout

| Path | What |
|---|---|
| `apps/pro` | TampaTalent Pro, the front end in use (Preact + Vite). `apps/artist`, `nightlife`, `local`, `linked` are earlier front ends kept in the repo, not deployed. |
| `packages/ui` | Screens and components shared by the front ends. |
| `packages/contract` | The API contract: types, zod schemas, the local-radius rule and prices. |
| `packages/api` | The API (Hono on Cloudflare Workers). Data in SQLite inside a Durable Object; seed data for testing. |
| `packages/payments` | Our own ledger and the payment-provider interface, with a fake processor for tests and test mode. |
| `packages/gate` | The Worker in front of each front end: built files, `/api/*` to the API, share-link previews. |
| `assets/photos` | Seed profile photos (AI-generated, fictional people). |
| `docs` | `api.md`, `data-model.md`, `payments.md`, `feedback.md`: how the app works. |
| `scripts/check-public.mjs` | Keeps the repo fit to be public (below). |

## Run it

Node 22.

```sh
npm install
npm run dev:api      # the API on http://localhost:8787 (local Durable Objects)
npm run dev:pro      # Pro on Vite's dev server, /api proxied to the API
npm test             # unit and API tests, including the busy-day storage budget
npm run typecheck
npm run check:prod   # the production build carries no demo parts
npm run check:a11y   # axe on every screen, desktop light and phone dark (needs the API, the Pro gate on :8796 and Chrome)
```

Browser tests (`e2e/`): sign-in, talent onboarding, money from booking to payout, cancelling a paid booking, a lesson
pack, your data (change email, download, delete), reports and blocking, and the team's People and Money tools, then axe
on every screen.
They start their own API and Pro gate on fresh demo data, so stop `dev:api` first (`npm run build:pro` before):

```sh
npm run e2e                  # all of it, about 4 minutes (sign-in waits out the one-code-a-minute limit)
npm run e2e -- money         # one flow: money, cancel, lessons, onboarding, your-data, reports, team-people, sign-in
E2E_BASE=http://localhost:8796 npm run e2e -- money   # against a stack already running
```

CI (`.github/workflows/ci.yml`) runs all of the above on every push and pull request.

Releases go through GitHub: Actions → *Deploy* → `staging`, then `production` (the repository owner approves it there). Both run every
check and then `scripts/deploy.mjs`, which tags each Worker version with the commit. `node scripts/deploy.mjs staging
--dry-run` bundles both Workers without uploading. Rollback and the steps around a release are in `docs/runbooks.md`;
the first live day is `docs/launch-day.md`.
The older `npm run deploy:api` / `deploy:pro` still deploy the shared test site.

## Public repo

This code is written to be public. So:

- **No protection relies on the code being unknown.** Every check is on the server, against a session, a role or
  an owner.
- **Nothing private in the repo:** no secrets or hashes of secrets in config (Wrangler secrets instead), no API keys,
  no links to private sessions or documents, no paths on anyone's machine, no private tool names or ids, no real
  email addresses (tests use `example.com`).
- **Seed data is made up.** Real venues and neighbourhoods are public facts; the people, prices and reviews are
  fictional, and so are their photos.

`git config core.hooksPath .githooks` turns on the checks: each commit's added lines and message go through
`scripts/check-public.mjs`. `node scripts/check-public.mjs --all` checks the whole tree.

## Seed photos

`assets/photos` and `packages/api/src/seed/photos.ts` are produced by a photo generator that is a
development tool, not part of the app, and is kept outside this repo. The app only reads the files.

## License

GNU Affero General Public License, version 3 or later (AGPL-3.0-or-later): see `LICENSE`. Anyone may use, change
and share this code. Anyone who runs a changed copy as a website must offer its users that copy's source code
under the same license, so the code stays free and open. Copyright (C) 2026 the TampaTalent authors.
