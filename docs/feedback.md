# Tester feedback — design draft 1 (2026-12-21)

Goal: make it very easy for testers to leave a comment and a review anywhere, and send enough context with it
(where they are, what they're doing) that the observation makes sense to us later.

**Built 2026-12-21** (local, not deployed): everything below except a reply to testers. Voice notes yes;
ask "How was that?" after key moments. Notes are kept in memory until the database exists, so this goes live with
the database (on the live site today, several server copies would each keep their own notes).

## What a tester does

1. Taps **Feedback**. It's always there: a link in the black prototype bar on top, and a small tab on the right
   edge that stays visible inside dialogs (pay, cancel) and above the phone's book-bar.
2. A small panel opens over the screen they're on. Nothing they were doing is lost.
   - **How is this part?** Five faces, one tap, optional. This is the "review". It's about this screen or step,
     not about a talent.
   - **What kind?** Bug · Confusing · Idea · Like it. Optional, one tap.
   - **What happened?** A text box. It's the only thing that matters; everything else is optional. On a phone it
     can be a voice note instead (see questions).
   - **Point at it** (optional): tap the thing on the page you mean. It gets outlined in the screenshot, and we
     record which element it was.
   - **Screenshot**: on by default, with a preview and a switch to leave it out. Card fields and message text are
     blurred before it's taken.
   - **What we'll send with it**: a short list in plain words, opened with a tap ("This page, who you're signed in
     as, your last 20 steps, any errors"). No surprises.
3. Send. "Thanks — we read every one." The panel closes and they carry on.

The first time, it asks for their first name (kept in the browser), so we can tell testers apart without accounts.

## The context we attach, so a note makes sense later

A note like "this is confusing" is only useful if we know what "this" was. Each note carries four layers.

**1. Where they are, in words** — each screen declares it, so it reads like a sentence, not a URL:
> Booking page · DJ Mango · Pack of 5 · Paid and confirmed · 1 of 5 lessons done · viewing as the student

- Screen name and the address (route and query).
- The things on screen by id: profile handle, service, package, booking, class, gig call.
- The state that matters on that screen: booking status, payment state, lessons done, seats left, step of the
  booking form, which tab of the editor, filters in search.

**2. Who they are at that moment**
- Tester name, a random tester id (kept in the browser), and the session.
- The demo person they're viewing as (persona switcher) and which side: hiring, talent, team.
- Plans they have on (Passport, Business), the location they're "in" (near Tampa or elsewhere).

**3. What they did just before** — the trail, newest last, kept in memory in the browser:
- The last 30 steps: pages opened, buttons pressed (by their label), forms sent (by field names, never the values),
  persona switches.
- The last 30 calls to the server: method, path, status, error code, how long it took. No bodies.
- Every error they saw on screen ("The card was declined…") and every page error, with the time.
- How long they had been on this screen and in the whole visit.

**4. The facts around it** — taken on the server the moment the note arrives:
- A copy of the things on screen as the server sees them then (the booking, its money, the class). The demo data
  resets on every restart, so without this copy "booking bk-rt" means nothing a day later.
- The test clock (how far it was moved ahead), the version of the app (commit and deploy time).
- Device and browser, screen size, phone or desktop, light or dark mode, language.

What we never take: what they typed in forms or messages, card numbers, passwords, keystrokes, other tabs, a video
of their visit (see questions).

## Where the notes go, and how we read them

- Stored in the database, **apart from the demo data**: resetting the demo never deletes feedback.
- A **Team: feedback** screen in the app for the team: newest first; filter by kind, face, screen, tester;
  each note shows the sentence of where, the screenshot with the outline, the trail as a timeline, the server copy,
  and an "open this screen" link. Status per note: new → seen → fixed / won't fix / need to talk, with a short
  team comment.
- **Export** to Markdown (`npm run feedback:export`), grouped by screen, so a build session can read all of them at
  once and turn them into fixes.
- A count on the team menu ("Feedback · 3 new").

## How it's built (short)

- One `FeedbackButton` in the shared shell, so every screen and every front end has it.
- A `useWhere({ screen, label, ids, state })` hook each screen calls once; screens that don't call it still send
  the route, the trail and the rest.
- The trail hooks into what exists: the router's `hashchange`, the one `api()` call function, `say()` (errors shown),
  `track()` (funnel events), and `window.onerror`.
- Screenshot in the browser (an html-to-image library, no server work), with blur on marked fields.
- `POST /api/feedback`, open to anyone (no sign-in now), rate-limited, size-capped; screenshots to R2 (or the
  database while it's small).

## Decided (2026-12-21)

- **Voice notes: yes.** Up to 2 minutes, recorded in the browser, kept with the note. Transcribing them is later.
- **Ask after key moments: yes.** Once per tester per moment, at most one ask every 2 minutes, gone after 25 s:
  booking or lesson request sent, paid (booking or class seat), lesson or job marked done, cancelled, review left,
  joined, service or lessons saved, gig call posted.

## Built (code map)

- `packages/ui/src/trail.ts`: the trail (pages, presses, choices, form sends by field name, server calls, errors),
  kept in session storage so a reload keeps it; `setWhere`/`currentWhere`.
- `packages/ui/src/feedback.tsx`: `FeedbackRoot` (tab on the right edge, link in the prototype bar, Alt+Shift+F),
  the panel, point-at picker, voice note, screenshot (`modern-screenshot`, typed fields masked, `data-private`
  blurred, message bubbles are private), `useWhere`, `moment()`.
- `packages/ui/src/feedback-team.tsx`: Team → Feedback (filters, timeline, picture, voice, server copy, status,
  team note, "All as text").
- `packages/fake-api/src/feedback.ts`: `FeedbackStore` (memory now, database next), Markdown export.
  Routes: `POST /api/feedback`, `GET /api/admin/feedback[?format=md]`, `PATCH /api/admin/feedback/:id`,
  `GET /api/admin/feedback/:id/screenshot|voice`. 40 notes per tester per hour.
- Screens describing themselves: search, profile, booking form, booking page, editor. Others are named from the
  address.

## Still open

- Session replay (a recording of the whole visit): left out; heavy and more private.
- Replying to a tester ("fixed, try again"): later.
