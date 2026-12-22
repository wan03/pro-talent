# Team playbook

What the team does when something goes wrong, and with which tool. Everything under **Team** in the app is
logged (Team → Team log): who did what, when.

Response times are *proposed* until support is settled (who answers, how fast: launch plan OPS-4).

| Tab | For |
|---|---|
| Reports | Reported profiles, messages, reviews and photos |
| People | Finding an account; signing it out, pausing sign-in, setting its email; hiding a profile |
| Money | Payments, payouts on hold, refunds, chargebacks |
| Health | Daily limits, backup points, emails |
| Team log | What the team did |

## Never

- Never ask anyone for a sign-in code. Codes are only typed into the site.
- Never give one person's email, phone or address to the other side.
- Never arrange payment outside the site, and never move money by hand. Refunds go through Team → Money.

## A report

People report profiles, messages sent to them, reviews and photos. When three different people report the same
thing, it hides itself until the team decides. *Proposed:* look within a day, and within an hour for "Safety
concern or scam".

1. Open **Team → Reports**. Each card shows the reported words or photo, the reason, the reporter's note and how
   many people reported it.
2. Open the profile when there is one (messages have none: only the two people in the conversation see them).
3. Decide:
   - **Against the rules:** take it down ("Hide the profile", "Remove the message", "Remove the review",
     "Take the photo down"). The owner is told that the team decided, and never who reported it. A removed
     review no longer counts toward the stars.
   - **Fine:** "It's fine". If three reports had hidden it, it comes back.
4. One decision settles every open report on that thing.
5. A pattern from one person (several removed messages, a scam seen elsewhere): **Team → People**, find them, and
   **Hide…** their profile with a reason. They are told the reason. **Show again** undoes it.
6. "Safety concern" about a meeting in person: if someone is in danger, they call 911. The team doesn't judge
   that.

## A refund request

Before the event, people cancel through the booking page. The terms the talent picked (Flexible, Moderate or Strict)
decide the refund. Both sides can also agree on other terms with "Ask to cancel on other terms". The team only
steps in when they can't agree.

After the event, the client has 72 hours to **report a problem** on the booking. That holds the talent's pay and
tells the team (a notification that links to Team → Money).

1. Read the booking's conversation. The client's note is the last message, after "reported a problem".
2. Ask both sides in that same conversation, so it stays on the booking. *Proposed:* a decision within 3 days.
3. In **Team → Money → On hold**, pick one:
   - **Pay the talent**: the job was done.
   - **Refund part…**: the job was partly done. Type the amount. Our fee and the trip fee come back in the same
     share as the whole, and the rest comes out of the talent's pay. The rest stays on hold: then press **Pay the
     talent**.
   - **Refund the client in full**: the job wasn't done.
4. Both sides get a notification. The refund shows on the payment in Team → Money.

If the talent was already paid (the 72 hours passed), a refund takes the talent's share back from their payouts.
Do that only when the talent agrees, or after a chargeback is lost.

## A no-show

- **The talent didn't come.** The client reports a problem within 72 hours. Refund in full (above). Then look at
  the talent in Team → People. If it happened before, or they don't answer, hide the profile with the reason.
- **The client didn't come.** Nothing to do. The talent is paid 72 hours after the event, as usual. If the client
  reports a problem anyway, read the conversation before deciding.
- **Neither can prove it.** Ask both for anything they have (messages, photos at the venue, the venue's word),
  then decide. A split is allowed (**Refund part…**).

## A chargeback (dispute)

When a card's owner disputes a payment with their bank, the talent's pay for that booking is held automatically
and the payment shows under **Team → Money → Chargebacks**.

- **Test mode:** the team plays the bank's part ("won" / "lost") to see what happens.
- **Live (with Stripe):** answer in Stripe's dashboard before the deadline it shows. Send the
  booking page, the conversation, and the talent's confirmation that it was done. The outcome comes back to the
  app by itself.
  - **Won:** the talent is paid.
  - **Lost:** the bank took the money back. If the talent wasn't paid yet, press **Keep the talent's share to
    cover it**. If the talent was paid, decide with the business owner whether to ask the talent for it.

## A hacked account

Signs: someone writes that they can't sign in and didn't change their email, that messages went out they didn't
write, or that their payout details changed.

1. **Stop it first.** In **Team → People**, find the account by the email they wrote from (or their name or
   handle). Press **Pause sign-in…** and note why. Every device is signed out, and nobody can sign in until the
   pause is lifted. Their bookings and profiles carry on.
2. **Check it's the owner** before giving anything back. If the email was changed, the old address got a "Your
   TampaTalent email was changed" email: ask them to forward it from that address. Also ask for two things only the
   owner knows, and check them in the app: a recent booking's date and amount, or the name of a profile and the
   month it was made. Never ask for a code.
3. **Give it back.** If the email was changed, press **Set their email…**, enter the owner's address and type
   CHANGE. The old address gets a note, and every device is signed out again. Then **Let them sign in again**.
   They sign in with a code sent to their own address.
4. **Clean up** with them:
   - messages sent while it wasn't theirs (tell the people they went to);
   - profile edits;
   - bookings accepted or cancelled;
   - payout details (in Stripe's dashboard once payouts are live; until then, test mode only).
   Use **Sign out everywhere** if they're unsure where else they're signed in.

## Putting the database back

Before the app changes its tables, it marks a backup point. **Team → Health → Backup points** lists them.
**Restore to here…** puts everything back to that moment, and everything since is lost: bookings, messages,
payments and accounts. Typing RESTORE does it, and the answer is a code that undoes the restore. Do it only with
the repository owner, after a bad release, and write down the undo code. The full steps are in [runbooks.md](runbooks.md).
