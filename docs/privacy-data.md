# Personal data: what we keep, where, and for how long

The map behind the privacy policy, account deletion and "download my data". Every place the app stores something
about a person is listed here; a new place gets a row before it ships. "Kept" is the rule we hold ourselves to;
rows marked *proposed* wait for the policy to be agreed and a lawyer to read it.

Storage today: one Cloudflare Durable Object (SQLite) per environment holds everything, part as a snapshot of the
store and part in real tables (`event`, `upload`, `message`, `notification`, `session`, `audit`). Tester feedback is
in its own store. Card and bank numbers never reach us: the payment processor holds them; we keep what it returns.

| Data | Whose | Where | Who can see it | Kept |
|---|---|---|---|---|
| Display name, email | Every account | Store: `accounts` | The person; the team | While the account exists |
| Home point (lat/lng, from the device or the city picked) | Every account | Store: `accounts.homePoint` | Nobody but the server: used to measure distance | While the account exists; cleared on request |
| Approximate location from the IP address | Visitors | Not stored: read per request from Cloudflare | — | Not kept |
| Profile: name, headline, about, photo, prices, area | Talent | Store: `profiles`, `services`, `portfolio`, `upload` table | Public (that's the point) | While the profile exists |
| Profile point | Talent | Store: `profiles.point` | Nobody: the API sends the area name and a distance. The point is the area's center, never an address | While the profile exists |
| Photos uploaded | Talent, testers | `upload` table (bytes) | Public when used on a profile | While used; *proposed:* unused uploads deleted after 30 days |
| Photo metadata (camera, GPS, text) | Talent | Not kept | — | Removed before storing: the browser redraws each photo, and the server strips EXIF, XMP, IPTC and text chunks from any upload (`packages/api/src/images.ts`) |
| Verification: phone, ID check result, business number | Talent | Store: `verifications` | The person; the team | *Proposed:* phone and business number while verified; the ID check keeps only the result |
| Bookings: date, place or venue, notes, price | Client and talent | Store: `bookings` | The two people on the booking; the team | 7 years (money records: tax and disputes), *proposed* |
| Messages | Participants | `message` table | The people in the conversation. No team screen reads them today; one for reports and disputes would be logged in `audit` | *Proposed:* while either account exists, then 2 years for disputes |
| Reviews, recommendations, comments, gig posts and replies | Their authors | Store | Public | While the author's account exists; anonymised after deletion |
| Reports about a profile | The reporter | Store: `reports` | The team | *Proposed:* 2 years after closed |
| Notifications | Every account | `notification` table | The person | *Proposed:* 90 days |
| Shortlists and their notes | Business accounts | Store: `shortlists` | The person | While the account exists |
| Payments: amount, status, card brand and last 4, processor ids | Clients | Money ledger and payment records | The payer; the team | 7 years (tax), required |
| Payouts: amount, bank last 4, processor account id | Talent | Money records, `payees` | The talent; the team | 7 years (tax, 1099s), required |
| Sign-in codes (hash of the code only) | Anyone signing in | `sign_in_code` table | Nobody | Until used, or replaced by the next code; dead after 10 minutes or 5 wrong tries |
| Emails not yet sent (outbox: to, subject, text, with the code) | Anyone signing in | `outbox` table | The team | Only while no email service is connected; production refuses it. *Proposed:* cleared after 7 days |
| Sign-in sessions (hash of the token only) | Every account | `session` table | Nobody (a hash can't sign anyone in) | 30 days, then useless; *proposed:* deleted when expired |
| Visits and funnel events: random visit id, screen names, invite code, account id when signed in | Visitors | `event` table | The team, as counts | *Proposed:* 13 months, then counts only |
| Team actions | Team | `audit` table (append-only) | The team | Kept for the life of the service |
| Tester feedback: text, voice note, screenshot, device, recent steps, a copy of the screen's data | Testers | Feedback store | The team | *Proposed:* 90 days after it's closed. Screenshots and copies can show other people's data: team-only, never exported |
| Server logs | Visitors | Cloudflare Workers logs | The team | 7 days on the free plan (Cloudflare's limit since Dec 1, 2026) |

## Rules that follow

- **Delete my account** (ID-5) removes the rows marked "while the account exists" and anonymises authored public
  content; money records stay for the period the law requires, with the name replaced.
- **Download my data** (ID-5) exports every row above that the person can see.
- **Never in logs:** message bodies, emails, card or bank details, tokens. Errors sent to error tracking strip them.
- **Minors:** sign-up is 18+; lessons for under-18s are booked by a parent or guardian (decision pending).
