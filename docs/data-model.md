# Data model — draft 2 (2026-12-21)

The database comes before the Stripe adapter, and the model stays flexible so it can change as testers report back.
Draft 1 (below) is still the base; this section says what changed and why.

## Chosen: SQLite in Cloudflare Durable Objects (2026-12-21)

The goal: free until there's traction, with no slowdown. Neon Free sleeps after 5 idle minutes and its 100
compute-hours a month can't keep it awake; Supabase Free has no backups. So: **SQLite inside Durable Objects**, on
the Cloudflare account we already use. Free plan: 100k requests and 100k rows written a day, 5 GB in all (probably
1 GB per object; the docs disagree, to be measured), 30 days of point-in-time restore, real transactions.

**Built 2026-12-21:**
- `AppDO`: one object holds all the app's records and runs the API next to them. The Worker forwards every API
  request to it, so any number of Worker copies see one set of data. Records are worked on in memory and **only the
  kinds of record that changed are written after each request** (`db/persist.ts`): each kind (`app.bookings`,
  `app.messages`, `money.payouts`…) is one JSON value in the `_snap` table, in parts of at most 500 KB.
  **Why not one row per record:** Cloudflare counts every row read, the object starts again after about a minute
  idle, and each start reads everything. One row per record was ~12,400 reads per start, and one open tab
  checking the bell spent the free 5 million reads in about 7 hours (2026-12-22, the live API was down until the
  daily reset). Now a start reads ~51 rows; requests read none; a change writes ~2 rows (at most 12 seen). A record can gain a field without a
  migration (code gives new fields a default when an older row lacks one). Restarts and **deploys no longer wipe
  tester data**.
- `FeedbackDO`: tester feedback in its own database with real columns and numbered migrations (`feedback-sql.ts`).
- Team → Money → **Start the demo over**: fresh fictional records and test money for everyone; feedback is kept.
- Tests run the same code on Node's built-in SQLite (`test/sqlite-node.ts`): a second server on the same database
  has exactly the same records, money included; a read writes nothing; a message writes a handful of rows.

**What this means**
- One object handles requests one at a time: no races on the last class seat or a double payment, and plenty fast
  for testers and early users (Cloudflare's soft limit is about 1,000 requests a second per object).
- JSON rows are the flexible stage. As screens settle, the hot paths (search, bookings, money) move to real columns
  and indexes with numbered migrations, like feedback already has. Moving to Postgres at traction is a planned
  migration of these tables, not a rewrite of the screens.
- Distance search stays in code (bounding box and distance math); AI search later would use Cloudflare Vectorize.
- Free-plan ceilings to watch: 100k API requests a day and 100k rows written a day.

## Draft 3 — real tables (2026-12-22, for launch on Jan 8)

**Why.** The saved in-memory store is re-encoded on every request to find what changed, so each request costs
more as data grows, and memory is capped at 128 MB per object. Measured 2026-12-22: moving messages and
notifications out cut the saved store from 769 KB to 439 KB and a light request from 8.5 to 5.4 ms. Kinds that grow
move to real tables, read through indexes. Small reference data (cities, categories, venues, plans, profiles,
services) stays in the saved store for now and loads at start (~55 rows).

**Rules for every table**
- Money in integer cents, never floats. Statuses are `CHECK`ed lists. Times are ISO-8601 UTC text.
- Columns hold what we look things up or sort by, with an index for each lookup a screen makes. A `body` JSON
  column holds the rest, so a record can gain a field while testers report back (code gives a default when an older
  row lacks it). A field that's often searched moves from `body` to a column by migration.
- Schema changes are numbered migrations in `db/tables.ts` (`TABLE_MIGRATIONS`), run once at start, tested on
  Node's SQLite with the same SQL.
- No request scans a whole table. Team screens that need totals read running totals, not every row.
- Targets, each held by tests: a start reads under 100 rows; a request under ~50; the busy-day test stays under 25%
  of every free daily limit (`test/budget.test.ts`).
- The same SQL runs on Turso unchanged and needs only small changes for Postgres (types, `ON CONFLICT`), and the
  table interfaces are async, so moving later is a migration, not a rewrite.

**Done**
- `event` (tracking; append-only) and `upload` (photo bytes, by id, indexed by account), migration 1.
- `message` (indexed by conversation, kept in order) and `notification` (by account and time; a partial index on
  unread), migration 2. The inbox reads one row per conversation for its "last message".
- Money, migration 7 (`packages/api/src/db/money-tables.ts`): `payment`, `payout`, `dispute`, `payee`,
  `subscription`, `ledger_entry` + `ledger_line` + `ledger_balance`, `processor_event`, `money_meta` (the id
  counter). Lookup columns plus a `body` with the whole record. The money service asks a `MoneyStore` for what it
  needs (`packages/payments/src/store.ts`); the SQL one reads nothing at start, reads each lookup through an index,
  and writes back what a request changed in the host's transaction (`flush`). Ledger rows are refused any change or
  delete by triggers (lifted only by the demo reset), each entry is checked to sum to zero when written, and the
  running totals move in the same transaction. Money an older database kept in the saved store moves over once.
  Tested in `test/money-tables.test.ts`: totals match the lines and sum to zero; the triggers hold; a start reads
  the same rows with 1 or 12 paid bookings; the move-over.
- Bookings, conversations, reviews, busy days and emails, migration 8 (`db/records.ts`, specs in `store.ts`):
  `booking`, `thread`, `review`, `busy_day`, `account_email`. Lookup columns (each indexed) plus `body`; read
  through the indexes, written back at the end of the request like money. Search reads one day's busy rows once
  (not one query per profile); cards take ratings from each profile's own star total, moved as reviews arrive.
  `account_email` is keyed by the lowercased email and new rows are plain inserts, so the database refuses a
  second account with the same email even if the code forgot to check. Older saved records move over once.
  Tested in `test/records.test.ts` (start rows the same with 15 more bookings; a restart sees the same bookings,
  conversations, reviews, rating and busy days; the duplicate email is refused; deleting an account clears its rows).
- Reports and blocks, migration 10: `report` (looked up by `target` = kind:id, `reporter_account_id`, `status`) and
  `block` (`blocker_account_id`, `blocked_account_id`), same record layout. Reports from before other kinds existed
  move over once as profile reports. `message.hidden` marks a message the team removed; a hidden review (`hidden`
  in its body) leaves its profile's star total. Tested in `test/moderation.test.ts`.
- Migration safety: shipped migrations are frozen by fingerprint (`test/migrations.lock.json`); ids run 1, 2, 3…;
  a database at every earlier version, with rows in every table, upgrades without losing any; a migration that
  fails leaves nothing behind; `docs/schema.sql` is the schema the migrations make, so every change shows in review.
  After adding a migration: `npm run migrations:record`. Backup first: before a start runs new migrations, the
  Durable Object marks a point-in-time-recovery bookmark in `_backup_point` (Cloudflare keeps 30 days of history);
  Team → Health lists the points and restores to one (typed out; the answer carries an undo bookmark).

**Money, as planned** (built: see Done above; one transaction per request; the ledger can't be changed, only added to)
```sql
CREATE TABLE payment (id TEXT PRIMARY KEY, purpose TEXT NOT NULL CHECK (purpose IN ('booking','subscription','featured')),
  ref_id TEXT NOT NULL, payer_account_id TEXT NOT NULL, payee_profile_id TEXT,
  amount_cents INTEGER NOT NULL CHECK (amount_cents > 0), talent_cents INTEGER NOT NULL, revenue_cents INTEGER NOT NULL,
  trip_cents INTEGER NOT NULL, fee_cents INTEGER NOT NULL DEFAULT 0, refunded_cents INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL CHECK (status IN ('needs_bank_check','paid','failed','refunded','partly_refunded')),
  provider TEXT NOT NULL, provider_ref TEXT UNIQUE, livemode INTEGER NOT NULL, created_at TEXT NOT NULL,
  body TEXT NOT NULL);                       -- card summary, failure, split of refunds, description
CREATE INDEX payment_ref ON payment (ref_id);
CREATE INDEX payment_payer ON payment (payer_account_id, created_at);

CREATE TABLE payout (id TEXT PRIMARY KEY, payment_id TEXT NOT NULL REFERENCES payment, booking_id TEXT NOT NULL,
  profile_id TEXT NOT NULL, amount_cents INTEGER NOT NULL CHECK (amount_cents >= 0), label TEXT,
  status TEXT NOT NULL CHECK (status IN ('waiting_for_job','scheduled','on_hold','paid','cancelled')),
  release_at TEXT, hold_reason TEXT, held_from TEXT, provider_ref TEXT, paid_at TEXT,
  reversed_cents INTEGER NOT NULL DEFAULT 0, fee_cents INTEGER NOT NULL DEFAULT 0);
CREATE INDEX payout_due ON payout (release_at) WHERE status = 'scheduled';     -- the 72 h release clock
CREATE INDEX payout_booking ON payout (booking_id);
CREATE INDEX payout_profile ON payout (profile_id, status);

CREATE TABLE dispute (id TEXT PRIMARY KEY, payment_id TEXT NOT NULL REFERENCES payment, provider_ref TEXT UNIQUE,
  reason TEXT NOT NULL, amount_cents INTEGER NOT NULL, status TEXT NOT NULL CHECK (status IN ('open','won','lost')),
  opened_at TEXT NOT NULL, closed_at TEXT);
CREATE TABLE payee (profile_id TEXT PRIMARY KEY, provider_ref TEXT NOT NULL, ready INTEGER NOT NULL, bank_last4 TEXT);
CREATE TABLE subscription (id TEXT PRIMARY KEY, account_id TEXT NOT NULL, plan TEXT NOT NULL, price_cents INTEGER NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('incomplete','active','past_due','ended')), period_end TEXT NOT NULL,
  cancel_at_period_end INTEGER NOT NULL, body TEXT NOT NULL);                -- payment method, card summary
CREATE INDEX subscription_due ON subscription (period_end) WHERE status IN ('active','past_due');

-- The ledger: every movement of money, double-entry; lines of an entry sum to zero.
CREATE TABLE ledger_entry (id TEXT PRIMARY KEY, at TEXT NOT NULL, memo TEXT NOT NULL, ref_kind TEXT NOT NULL,
  ref_id TEXT NOT NULL, provider TEXT NOT NULL, provider_ref TEXT, livemode INTEGER NOT NULL);
CREATE INDEX ledger_entry_ref ON ledger_entry (ref_kind, ref_id);
CREATE TABLE ledger_line (entry_id TEXT NOT NULL REFERENCES ledger_entry, n INTEGER NOT NULL, account TEXT NOT NULL,
  amount_cents INTEGER NOT NULL, PRIMARY KEY (entry_id, n));
-- Running totals per ledger account, updated in the same transaction, so the team's money screen and the
-- "ledger matches processor" check read a few dozen rows, not every line ever written.
CREATE TABLE ledger_balance (account TEXT PRIMARY KEY, cents INTEGER NOT NULL);
-- Append-only, enforced by the database too:
CREATE TRIGGER ledger_entry_frozen BEFORE UPDATE ON ledger_entry BEGIN SELECT RAISE(ABORT, 'ledger is append-only'); END;
CREATE TRIGGER ledger_entry_kept   BEFORE DELETE ON ledger_entry BEGIN SELECT RAISE(ABORT, 'ledger is append-only'); END;
CREATE TRIGGER ledger_line_frozen  BEFORE UPDATE ON ledger_line  BEGIN SELECT RAISE(ABORT, 'ledger is append-only'); END;
CREATE TRIGGER ledger_line_kept    BEFORE DELETE ON ledger_line  BEGIN SELECT RAISE(ABORT, 'ledger is append-only'); END;

-- Each processor event (Stripe webhook) is handled once.
CREATE TABLE processor_event (id TEXT PRIMARY KEY, at TEXT NOT NULL);
```
The demo reset empties these with the triggers dropped and re-created, in one transaction. The fake processor's
own records stay in the saved store (test mode only).

**Bookings and the rest that grows** (built as `db/records.ts`: lookup columns plus `body`, not every column below)
```sql
CREATE TABLE booking (id TEXT PRIMARY KEY, status TEXT NOT NULL, kind TEXT NOT NULL,
  requester_account_id TEXT NOT NULL, provider_profile_id TEXT NOT NULL, service_id TEXT NOT NULL,
  package_id TEXT, class_id TEXT, thread_id TEXT NOT NULL, event_date TEXT NOT NULL, created_at TEXT NOT NULL,
  seed INTEGER NOT NULL DEFAULT 0, body TEXT NOT NULL);        -- price, venue/address, notes, lessons, trip, quantity
CREATE INDEX booking_requester ON booking (requester_account_id, event_date);
CREATE INDEX booking_provider ON booking (provider_profile_id, event_date);
CREATE INDEX booking_class ON booking (class_id) WHERE class_id IS NOT NULL;
CREATE TABLE thread (id TEXT PRIMARY KEY, profile_id TEXT NOT NULL, booking_id TEXT, body TEXT NOT NULL);
CREATE TABLE thread_member (thread_id TEXT NOT NULL, account_id TEXT NOT NULL, PRIMARY KEY (account_id, thread_id));
CREATE TABLE review (id TEXT PRIMARY KEY, profile_id TEXT NOT NULL, booking_id TEXT UNIQUE, at TEXT NOT NULL, body TEXT NOT NULL);
CREATE INDEX review_profile ON review (profile_id, at);
CREATE TABLE busy_day (profile_id TEXT NOT NULL, date TEXT NOT NULL, PRIMARY KEY (profile_id, date));
```
Comments, replies, applications and reports follow the same pattern (owner id + time indexed, rest in `body`).
Retention: read notifications older than 90 days are deleted; tracking events older than 13 months are
summarised by month.

**Order of work:** money (most important to get right) → bookings and threads → reviews and busy days → the rest.
Each step: migration, move-over from the saved store (tested), the busy-day test, the three walk-throughs.

## Earlier plan (Postgres; kept for when there's traction)

- **Postgres 19 on Neon**, region aws-us-east-1 (N. Virginia, nearest to Tampa), reached from the Worker through
  **Hyperdrive** with `pg` and **Drizzle** (node-postgres). Only Postgres here gives real transactions for the money
  ledger *and* text, distance and (later) vector search in one place. D1 has no interactive transactions (batches
  only) and no geo or vector search; Durable Objects can't be searched as a whole.
- Two Hyperdrive bindings on the same database: **cached** for public browsing and search (up to 60 s old is fine),
  **uncached** for sign-in, bookings, money, and any read right after a write.
- Distance with `cube` + `earthdistance` (no PostGIS needed for "within 40 miles"). Text search with `tsvector` +
  `pg_trgm` (typos, partial names). `pgvector` later for AI search.
- Tests run on **PGlite** (Postgres 19 in WebAssembly) under vitest, with the same migrations: tests use real SQL,
  no second fake to keep in step.
- Migrations with `drizzle-kit` (SQL files in the repo), run against Neon's direct URL, never through Hyperdrive.
- Neon Free to start (1 GB, 100 compute-hours a month, sleeps after 5 idle minutes and wakes in a few hundred ms).
  Before launch, Neon Launch (usage-based, about $2–50 a month at our size): no compute cut-off, 7-day restore.

## Staying flexible while testers report back

- **The API contract stays the boundary.** Screens talk to the same `/api` shapes; the database can change under it.
- **Columns for what has rules, `jsonb` for what's still moving.** Money, statuses, dates, ownership, seats: columns
  with constraints. Things testers will reshape (service attributes, lesson details, package extras, notification
  payloads, event props): `jsonb`, checked by the same zod schemas the API already uses. When one settles, it
  becomes a column in a small migration.
- **Small migrations, often.** Each is a reviewed SQL file. Adding is cheap; renaming and dropping go in two steps.
- **Readable ids** with a prefix: `bk_7f3k2q`, `pr_…`, `pay_…`. They show up in feedback, support and logs, so a
  person can tell what a note is about.
- **Status as text with a check list**, not Postgres enums: adding a status is one line.

## Environments, demo data and going live

- **Testing** database (now): the fictional Tampa people plus whatever testers create. **Production** (launch): a
  new, empty database; nothing is copied over. "Remove the demo data at go-live" is then just pointing the live site
  at production, with no risky deletes. `seed` stays on rows anyway.
- **Resetting the demo** empties the app tables and seeds again; it never touches feedback, which lives in its own
  schema (`feedback`). Seed dates are relative to the day of the reset.
- The **test clock** (moved ahead to see payouts happen) is a row in `setting`, per environment.
- Testers who sign up are real people with real emails in the testing database: kept to name and email, deleted on
  request, and wiped with the testing database after launch unless they move over.

## New or changed since draft 1

| Area | Tables | Notes |
| --- | --- | --- |
| Lessons | `service.kind` (`gig` \| `lesson`), `service.lesson` jsonb (level, ages, where), `package.lesson` jsonb (type, count, seats); `lesson_class` (profile, service, package, date, start_time, place, seats, status); `booking.class_id`, `quantity`, `lessons_total`, `lessons_done`, `next_lesson_at` | As built 2026-12-21. |
| Availability | `busy_day` (profile, date, reason) | One row per blocked day. Unique (profile, date) is what stops two gigs on one day. |
| Money | `payment`, `payout` (with `label` for lesson parts), `dispute`, `payee`, `subscription`, `ledger_entry` + `ledger_line`, `processor_event` | Ledger is append-only; a database check refuses an entry whose lines don't sum to zero. `processor_event` holds each Stripe webhook once (unique provider + event id), so a retried webhook can't pay twice. Replaces draft 1's `subscription`. |
| Messages and alerts | `notification` (account, kind, text, link, read) | As built. |
| Trust and safety | `verification` (phone, ID, Sunbiz), `report` (profile, reason, status) | As built. |
| Files | `upload` (owner, mime, R2 key) | Bytes in R2, not the database. |
| History | `activity` (who, what, which thing, when, details jsonb) | Every change of state: booking accepted, paid, lesson done, cancelled. Feeds tester feedback, support, and the proof of service Stripe asks for in a chargeback. |
| Feedback | `feedback.note`, `feedback.tester` | See `docs/feedback.md`. Survives demo resets. |
| Settings | `setting` (key, value jsonb) | Test clock, radius, cancellation rule numbers. |

## What a real database changes (the in-memory server got these for free)

- **Several copies of the server at once** (seen on the live site 2026-12-21): all state moves to the database, so
  every copy sees the same thing. Nothing important lives in Worker memory.
- **Races** now possible, each closed in the database, not in code:
  - Last seat in a class: take seats inside a transaction that locks the class row.
  - Two gigs on one day: the unique `busy_day` row, inserted when a booking is accepted.
  - Double pay or double payout: idempotency keys on payments and payouts; webhooks stored once.
  - One review per booking, one seat per person per class: unique indexes.
- **Every handler becomes async.** The 1,600-line fake server reads Maps directly; it moves to a repository layer
  route group by route group, with the 86 tests as the net (they keep passing at each step).
- **Cold start**: the first request after 5 idle minutes waits a few hundred ms while Neon wakes (Free plan).
- **Backups**: Free keeps 6 hours of restore; Launch keeps up to 7 days. Before real money, Launch.

---

# Data model — draft 1 (2026-11-21)

Postgres (Neon). The fake server implements the same shapes in memory. Money is integer cents, USD.
Times are `timestamptz`; event dates are local Tampa dates plus times. Every row has `id`, `created_at`,
`updated_at`; omitted below. `seed boolean` marks fictional demo rows (see "Real vs fictional").

## People and places

| Table | Key fields | Notes |
| --- | --- | --- |
| `account` | email, phone, display_name, avatar_key, home_point, home_city_id, is_admin | A person who logs in. Offers and hires with the same account. Owns any number of profiles. |
| `profile` | owner_account_id, kind (`person` \| `business`), handle, name, headline, about, languages (codes, at least one), home_city_id, area_id, point, status (`seed` \| `claimed` \| `active` \| `hidden`), verified_at | What people search and book. A business is a venue, agency, caterer or rental shop. One account can own several profiles (decided 2026-11-21). |
| `profile_member` | profile_id, account_id, role (`owner` \| `manager`) | Managers acting for talent or a venue. |
| `city` | name, slug, state, center (point), launched | For labels, browsing and seed data. Local vs Passport is decided by distance, not by city (see "Local radius and Passport"). |
| `area` | city_id, name, slug, center (point) | Ybor, South Tampa, Channelside, Seminole Heights, St. Pete. |
| `venue` | name, city_id, area_id, address, point, claimed_profile_id | Real places as places. A venue that joins gets a business profile and claims it. |

## What gets offered

| Table | Key fields | Notes |
| --- | --- | --- |
| `category` | parent_id, slug, name, group (`creative` \| `nightlife` \| `vendor`), sort, active | The tree. Admin-edited data, not code. |
| `category_attribute` | category_id, key, label, type (`enum` \| `bool` \| `number`), options | Filters per subcategory: wedding style, drone, genres. |
| `service` | profile_id, category_id, title, description, pricing_mode (`packages` \| `quote` \| `both`), from_cents, attributes jsonb | A profile has several services (one DJ can also shoot photos). |
| `package` | service_id, tier, name, price_cents, duration_min, includes text[], sort | Fiverr-style tiers. |
| `travel_policy` | profile_id, free_radius_mi, fee_per_mi_cents, flat_fee_cents, will_travel_city_ids, travel_mode (`client_covers` \| `self_covered`), self_covered_uplift_pct | the two travel ways: client pays the trip and the service is cheaper, or talent covers it and charges more. |
| `portfolio_item` | profile_id, service_id, media_kind (`photo` \| `video` \| `audio`), media_key (R2), caption, venue_id, taken_on, sort | |
| `portfolio_comment` | portfolio_item_id, author_account_id, body | |
| `deal` | profile_id, service_id, kind (`bundle` \| `percent_off` \| `member_only`), title, terms jsonb, starts_on, ends_on | "3 edits for the price of 2". |
| `rental_item` | profile_id, category_id, name, description, day_price_cents, deposit_cents, quantity, media_key | Gear owned by a rental-vendor profile, rented alone or added to a booking. A platform-owned or partner catalog can come later (decided 2026-11-21). |

## Booking and talking

| Table | Key fields | Notes |
| --- | --- | --- |
| `thread` | subject_profile_id, booking_id | One conversation; a chat that becomes a booking stays in it. |
| `thread_participant` | thread_id, account_id, last_read_at | |
| `message` | thread_id, author_account_id, body, kind (`text` \| `system`) | System messages: "Booking accepted". |
| `booking` | requester_account_id, provider_profile_id, service_id, package_id, request_kind (`package` \| `quote`), status, event_date, starts_at, ends_at, venue_id, address, city_id, notes, travel_choice (`client_covers` \| `self_covered` \| `none`) | Status flow below. |
| `booking_line` | booking_id, kind (`package` \| `quote` \| `travel_fee` \| `flight` \| `hotel` \| `rental` \| `deal_discount` \| `platform_fee`), label, amount_cents, ref_id | The money record. Fiverr-style: the requester pays a service fee on top (`platform_fee`, ~10% of the service lines), so talent always sees their full price. Flight and hotel lines carry our cut the same way (decided 2026-11-21). |
| `quote` | booking_id, amount_cents, message, expires_at, status | For quote requests; on accept it becomes `booking_line(kind=quote)`. |
| `travel_offer` | booking_id, origin_city_id, flight_cents, hotel_cents, nights, provider (`concourse`), cut_cents | Faked in the prototype. |

Booking status: `requested` → (`quoted` →) `accepted` → `confirmed` (paid, later) → `completed` → review open.
Side exits: `declined`, `cancelled`, `expired`.

## Trust

| Table | Key fields | Notes |
| --- | --- | --- |
| `review` | booking_id (unique), author_account_id, profile_id, stars 1–5, body | Only from a `completed` booking. The only source of stars. |
| `recommendation` | author_account_id, profile_id, body, venue_id, context | No stars. One per author per profile. |

## Community

| Table | Key fields | Notes |
| --- | --- | --- |
| `post` | category_id, city_id, author_account_id, as_profile_id, kind (`gig_call` \| `post` \| `question`), title, body, gig_date, budget_cents | One feed per category or subcategory and city. |
| `post_reply` | post_id, author_account_id, body | |
| `gig_application` | post_id, profile_id, message, status (`sent` \| `shortlisted` \| `declined` \| `booked`) | The "applications" the business tier sees. A booked application opens a booking. |

## Money features

| Table | Key fields | Notes |
| --- | --- | --- |
| `plan` | code (`passport` \| `business`), name, price_cents, period (`month`) | $30 / $99. |
| `subscription` | account_id, plan_code, status, current_period_end | Faked in the prototype; Stripe later. |
| `featured_slot` | profile_id, category_id, city_id, starts_on, ends_on, price_cents, position | Paid spots at the top of a subcategory. |
| `shortlist` / `shortlist_item` | account_id, name / shortlist_id, profile_id, note | Business tier. |

## Search, AI, measurement

| Table | Key fields | Notes |
| --- | --- | --- |
| `profile_search` | profile_id, tsv (tsvector), embedding (vector), point, city_id, min_price_cents, rating, review_count | Built from profile + services; feeds text, "near me", price and AI search. |
| `event` | frontend (`artist` \| `nightlife` \| `local` \| `pro` \| `linked`), session_id, account_id, invite_code, name, props jsonb, at | The funnel: `visit`, `search`, `profile_view`, `signup`, `booking_request`. |
| `invite_link` | code, frontend, label, created_by | One or more per front end. |

## Local radius and Passport

- You see what is near **where you are**. Local = profiles whose `point` is within `LOCAL_RADIUS_MI` of the
  viewer's location. Default **40 mi**, a setting (from Tampa that reaches St. Pete, Clearwater, Brandon, Lakeland's
  edge).
- Viewer location: the device's location if the person allows it, otherwise Cloudflare's IP location (`request.cf`,
  free, city-level). A logged-in account with no location falls back to `home_point`.
- Inside the radius: everything (full profiles, messages, booking, gig calls).
- Outside the radius: a short preview (top results, no contact, no booking). **Passport** unlocks full use anywhere.
- Passport works on both sides:
  - **Talent:** without Passport a profile shows up only within 40 mi of its own `point`. With Passport, talent
    can add other cities (`will_travel_city_ids`) and counts as **local there**: full contact and booking for viewers
    in those cities, and those viewers need nothing. Example: a Miami DJ with Passport who adds Tampa.
  - **Viewers:** beyond their radius they get the short preview. Passport lets them use other cities fully.
- `LOCAL_RADIUS_MI = 40` to start.
- Measured 2026-11-22: over a VPN, Cloudflare's IP location put this machine in Miami. Front ends must ask for
  device location and always show "near X · change"; the IP is only a first guess.
- The fake server takes a `?near=lat,lng` override so the demo can be "in" Tampa from anywhere.

## Real vs fictional

- `seed=true` on every fictional row. Seed profiles get `status=seed` and fictional names and AI photos.
- A real person joining gets a fresh `active` profile, or takes over a seed slot that is wiped first. Seed
  reviews, recommendations and bookings never move to a real profile.
- Real venues are `venue` rows with facts only (name, address). Nothing about a venue is invented beyond "an event
  happened there" in a fictional booking or portfolio caption.

## Open questions

All four answered 2026-11-21 (folded in above).
