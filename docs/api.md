# API (fake server today, real backend later — same shapes)

Types: `packages/contract/src/types.ts`. Request checks: `schemas.ts`. Pricing: `pricing.ts`. Local rule: `geo.ts`.
Run locally: `npm run dev:api` (port 8787). Tests: `npm test`.

Viewer location, first match wins: `?near=lat,lng` (demo override) → `x-viewer-point` header (device) →
Cloudflare IP location → account home → Tampa. Demo login: `POST /api/demo/login/:id` (cookie) or `x-demo-account`.
Front ends send device location as `x-viewer-point`; `?near=tampa|ybor|stpete|miami|orlando|lat,lng` on a page sets it for demo links.

| Method | Path | What |
| --- | --- | --- |
| GET | /api/meta, /api/categories, /api/cities, /api/areas, /api/venues | Reference data |
| GET | /api/me | Account, its profiles, where the viewer is |
| POST | /api/auth/code {email} | Email a 6-digit code (10 min, 5 tries; 1 a minute, 5 an hour per email). Same answer whether or not the account exists |
| POST | /api/auth/verify {email,code,signup?} | Sign in; new people send `signup` {displayName,frontend,adult:true,offer?} (409 `needs_signup` without it). Sets the `tt_s` session cookie (30 days, HttpOnly, Secure, Lax) |
| POST | /api/auth/signout · /api/auth/signout-everywhere | End this session · every session of the account |
| GET | /api/admin/outbox | Team: emails kept instead of sent while no email service is connected |
| GET | /api/admin/mail | Team: live or outbox, and each service's emails today against its free limit (warns at 80%) |
| POST | /api/me/profiles | Add another profile to your account |
| PATCH | /api/me/profiles/:handle {name?,headline?,about?,areaSlug?,avatarUrl?,travel?} | Edit your profile (owner only); returns the full profile |
| POST/PUT/DELETE | /api/me/profiles/:handle/services[/:id] | Add, replace or remove a service with up to 3 packages (basic/standard/premium keep their ids) |
| POST | /api/me/profiles/:handle/portfolio {mediaUrl,caption,mediaKind?,venueId?} | Add a work piece (max 24) |
| PATCH/DELETE | /api/me/portfolio/:id {caption?,venueId?,position?} | Edit, reorder or remove a work piece |
| POST/GET | /api/uploads {dataUrl} · /api/uploads/:id | Prototype picture upload (in memory; the real backend uses R2). Media URLs must be ours |
| GET | /api/demo/accounts · POST /api/demo/login/:id · /api/demo/logout | Demo personas |
| GET | /api/search?q&category&maxPrice&area&attr.KEY&sort&preview=1 | Search; `access` = local or preview |
| POST | /api/ai-search {query} | Plain-English search (scripted rules now) |
| GET | /api/profiles/:handle | Full profile, or a preview outside the radius |
| GET | /api/profiles/:handle/reviews | Verified reviews + recommendations |
| POST | /api/profiles/:handle/recommendations | Leave a recommendation (no stars) |
| POST | /api/profiles/:handle/threads | Start a conversation |
| GET | /api/featured?category · /api/deals · /api/rentals | Money features |
| POST | /api/bookings/preview | Price breakdown, no login needed |
| POST | /api/bookings · GET /api/bookings · GET /api/bookings/:id | Request and list bookings |
| POST | /api/bookings/:id/(accept\|decline\|quote\|accept-quote\|complete\|cancel\|review) | Booking flow (confirming is paying: /pay) |
| GET/POST | /api/threads · /api/threads/:id/messages | Messages |
| GET/POST | /api/feed?category&kind · /api/feed/:id/apply · /api/feed/:id/applications | Community, gig calls; posts carry `mine`. Applications: the post's author only, with Business |
| POST | /api/applications/:id/status {status: sent\|shortlisted\|declined} | Sort applicants (author, Business) |
| GET · POST/PUT/DELETE · DELETE | /api/shortlists · /api/shortlists/:name/:handle {note} · /api/shortlists/:name | Business tier: lists, add, note, remove, delete list |
| POST/DELETE | /api/subscriptions | Passport / Business (simulated) |
| POST | /api/events · GET /api/events/funnel | Funnel by front end |
| GET | /api/work?category&limit | Work pieces with a picture from bookable talent, interleaved by profile (artist front end) |
| GET | /api/venues/:id | A real venue: facts only, plus talent who posted work from it and recommendations naming it |
| GET | /api/recommendations?area&limit | Recent recommendations near the viewer, by neighborhood |
| GET/POST | /api/feed/:id/replies {body} | Replies on a post; posting needs an account |
| GET | /api/search … &around=lat,lng · &travelsTo=cityId | Based near a place (viewer stays put, so access is unchanged) · counts as local in a city with Passport |
| GET/POST · DELETE | /api/portfolio/:id/comments {body} · /api/comments/:id | Comments on a work piece; posting needs an account; the author or the work's owner removes one |
| POST · DELETE | /api/me/profiles/:handle/deals {kind,serviceId?,buy/pay or pct,endsOn?} · /api/me/deals/:id | Talent's own deals (max 3; title written from the terms) |
| POST · PUT/DELETE | /api/me/profiles/:handle/rentals {categoryId,name,description,dayPriceCents,depositCents,quantity} · /api/me/rentals/:id | Gear to rent, in rental/decor categories; not removable while in an open booking |
| GET/POST · DELETE | /api/me/profiles/:handle/featured {categoryId,weeks} · …/featured/:categoryId | Featured spots: 3 per subcategory and city, $25/week idea, simulated (chargedCents 0) |
| GET · POST | /api/notifications · /api/notifications/read {ids?} | Your notifications (newest 50, unread count); mark some or all read |
| GET · POST | /api/admin/results · /api/admin/invites {frontend,label} | Team only: funnel per front end and per invite link (sessions; talent sign-ups per 100 visits); make an invite link |
| GET | /api/events/funnel | Same funnel per front end (FunnelRow) |
| GET · PUT | /api/profiles/:handle/availability · /api/me/profiles/:handle/availability {busy: dates} | Busy days (public: busy only; owner: also manual and booked); replace your marked future days |
| POST | /api/bookings/:id/decline {markBusy?} | Decline, and optionally block that day; a request on a busy day gets 409 date_busy; preview returns dateBusy |
| POST | /api/profiles/:handle/report {reason,note} | Report a profile (signed in, not your own; one open report each); 3 people hide it until reviewed |
| GET · POST | /api/admin/reports · /api/admin/reports/:id {action: hide\|dismiss} | Team: reports, open first; one decision settles every open report on the profile |
| POST · PATCH | /api/admin/categories {parentId,name,group?} · /api/admin/categories/:id {name?,active?,sort?} | Team: add, rename, turn a branch off/on; categories carry `active` |
| GET · POST | /api/me/profiles/:handle/verification · …/phone {phone} · …/phone/confirm {code} · …/id · …/business {number} · …/submit | Get verified: phone code (prototype returns demoCode), ID check (simulated), Sunbiz number, send for review |
| GET · POST | /api/admin/verifications · /api/admin/verifications/:handle {action: approve\|reject, note?} | Team: waiting requests; approve gives the badge |
| GET | /api/search … &date=YYYY-MM-DD · &verified=1 · &deal=1 | Free that day (busy talent left out) · verified only · has a deal |
| POST | /api/ai-search {query} | Now also reads a day, sort, verified, deal, another city, Spanish; `interpreted` carries date, sort, verified, hasDeal, cityId |
| GET | /api/search … &lang=es | Works in that language (codes in `LANGUAGES`); an unknown code is 400 `bad_language`. Old `attr.spanish=true` links mean `lang=es`. Cards carry `languages`. AI search reads "speaks Spanish", "que hable español" and the like into `interpreted.lang` |
| PATCH | /api/me/profiles/:handle {languages} | One or more language codes; sign-up's `offer.languages` the same (default English) |
