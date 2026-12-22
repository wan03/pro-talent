# Personal data: what we keep, where, and for how long

The map behind the privacy policy, account deletion and "download my data". Every place the app stores something
about a person is listed here; a new place gets a row before it ships. "Kept" is the rule we hold ourselves to;
rows marked *proposed* wait for the policy to be agreed and a lawyer to read it.

Storage today: one Cloudflare Durable Object (SQLite) per environment holds everything, part as a snapshot of the
store and part in real tables (`event`, `upload`, `message`, `notification`, `session`, `audit`). Tester feedback is
in its own store. Card and bank numbers never reach us: the payment processor holds them; we keep what it returns.

| Data | Whose | Where | Who can see it | Kept |
|---|---|---|---|---|
| Display name, email | Every account | Store: `accounts` | The person; the team (Team → People, to help the owner: every look-up and change is in the team log) | While the account exists |
| Sign-in paused (when, and the team's note why) | An account the team paused (a hacked account) | Store: `accounts` | The team | Until the team lifts it |
| Home point (lat/lng, from the device or the city picked) | Every account | Store: `accounts.homePoint` | Nobody but the server: used to measure distance | While the account exists; cleared on request |
| Approximate location from the IP address | Visitors | Not stored: read per request from Cloudflare | — | Not kept |
| Profile: name, headline, about, photo, prices, area | Talent | Store: `profiles`, `services`, `portfolio`, `upload` table | Public (that's the point) | While the profile exists |
| Profile point | Talent | Store: `profiles.point` | Nobody: the API sends the area name and a distance. The point is the area's center, never an address | While the profile exists |
| Photos uploaded | Talent, testers | `upload` table (bytes) | Public when used on a profile | While used; *proposed:* unused uploads deleted after 30 days |
| Photo metadata (camera, GPS, text) | Talent | Not kept | — | Removed before storing: the browser redraws each photo, and the server strips EXIF, XMP, IPTC and text chunks from any upload (`packages/api/src/images.ts`) |
| Verification: phone, ID check result, business number | Talent | Store: `verifications` | The person; the team | *Proposed:* phone and business number while verified; the ID check keeps only the result |
| Bookings: date, place or venue, notes, price | Client and talent | `booking` table | The two people on the booking; the team | 7 years (money records: tax and disputes), *proposed* |
| Messages | Participants | `message` table (`hidden` marks one the team removed after a report: its words stay for disputes but are no longer shown) | The people in the conversation. The team sees a reported message's words (up to 500 characters) in the report queue, and nothing else of the conversation | *Proposed:* while either account exists, then 2 years for disputes |
| Reviews, recommendations, comments, gig posts and replies | Their authors | `review` table; the rest in the store | Public | While the author's account exists; anonymised after deletion |
| Reports (about a profile, a message, a review or a photo) | The reporter | `report` table: what was reported, whose it is, who reported it, the reason and note | The team. The reported person is never told who reported them | *Proposed:* 2 years after closed |
| Blocks | The person who blocked | `block` table: who blocked whom, and when | The person who blocked (Settings, and their data download). The blocked person isn't told; they only find they can't message or send requests | Until undone, or either account is deleted |
| Notifications | Every account | `notification` table | The person | *Proposed:* 90 days |
| Shortlists and their notes | Business accounts | Store: `shortlists` | The person | While the account exists |
| Payments: amount, status, card brand and last 4, processor ids | Clients | Money ledger and payment records | The payer; the team | 7 years (tax), required |
| Payouts: amount, bank last 4, processor account id | Talent | Money records, `payees` | The talent; the team | 7 years (tax, 1099s), required |
| Sign-in codes (hash of the code only) | Anyone signing in | `sign_in_code` table | Nobody | Until used, or replaced by the next code; dead after 10 minutes or 5 wrong tries |
| Emails not yet sent (outbox: to, subject, text, with the code) | Anyone signing in | `outbox` table | The team | Only while no email service is connected; production refuses it. *Proposed:* cleared after 7 days |
| Rate-limit counters: network address (sign-in codes, feedback) or account id (messages, new conversations, bookings, uploads, reports, posts), and a count | Anyone using those | `rate_limit` table | Nobody (checked by the server only) | 2 days, then deleted (swept hourly) |
| Sign-in sessions (hash of the token only) | Every account | `session` table | Nobody (a hash can't sign anyone in) | 30 days, then useless; *proposed:* deleted when expired |
| Visits and funnel events: random visit id, screen names, invite code, account id when signed in | Visitors | `event` table | The team, as counts | *Proposed:* 13 months, then counts only |
| Team actions | Team | `audit` table (append-only) | The team | Kept for the life of the service |
| Tester feedback: text, voice note, screenshot, device, recent steps, a copy of the screen's data | Testers | Feedback store | The team | *Proposed:* 90 days after it's closed. Screenshots and copies can show other people's data: team-only, never exported |
| Server logs | Visitors | Cloudflare Workers logs | The team | 7 days on the free plan (Cloudflare's limit since Dec 1, 2026) |

## Rules that follow

- **Delete my account** (`POST /api/me/delete`, `packages/api/src/routes/account.ts`) waits while a paid booking is
  open, a payout is on its way, or a chargeback is open, and says which. Then it: cancels unpaid requests (the other
  side is told); ends plans; takes profiles down (name, handle, headline, about, photo, exact point, verification,
  portfolio and the comments on it, deals, rentals, unavailable days, gig applications, spots in others' shortlists);
  deletes uploads, notifications, shortlists and sessions; drops the account id from visit events; and leaves a
  nameless placeholder account (no email, no home point) that bookings, messages and money records point at. Reviews,
  recommendations and gig posts they wrote stay as "Deleted account". The email can join again as a new account.
  Team accounts are removed by the team.
- **Download my data** (`GET /api/me/export`) is one JSON file: account, profiles with everything on them, bookings
  on both sides, conversations, what they wrote, notifications, uploads (links), payments, payouts and plans. Other
  people's emails, internal ids for authors, and token or code hashes are never in it.
- **Change email** sends a code to the new address; it changes only when the code comes back, and the old address is
  told. Whether another account uses the new email is only said after the code proves the inbox is theirs.
- **Never in logs:** message bodies, emails, card or bank details, tokens. Errors sent to error tracking strip them.
- **Minors:** sign-up is 18+; lessons for under-18s are booked by a parent or guardian (decision pending).
