# Payments — design

As of 2026-12-19. The research behind this was done 2026-12-19 and is summarized here with sources. Lines marked *(inferred)* are reasoning, not read.

## What we're building

- Bookings are paid through the site and **held until the job is done**, then paid out to the talent minus our
  fee. Never called "escrow" on the site.
- Our own **ledger** is the record of money. Each provider is an **adapter** behind our interfaces; Stripe first,
  a **fake provider** for the demo and tests. Switching providers = a new adapter.
- Testers walk the whole flow (sign up, pay, get paid, refund, dispute) against the fake provider with test cards.
  The real system can never be touched from test.

## Built so far (2026-12-20, test mode only)

- `packages/payments`: the ledger, the processor ports (`PaymentsPort`, `PayoutsPort`), the fake processor, the money
  service (hold, 72 h release, refunds before and after payout, problems, chargebacks, monthly plans, reconciliation)
  and the test/live guard. 19 tests. Nothing in it knows about Stripe; the Stripe adapter is the next adapter.
- The fake API uses it: a booking is confirmed only when paid (`/pay`), the 3155 card asks for a (fake) bank check,
  "done" starts the 72 h window, either side can cancel a paid booking (refund preview first), the client can report a
  problem, talent set up payouts with Stripe's test bank details, Passport/Business renew monthly and cancel at the end
  of the paid month, Featured is charged. The team's Money screen shows the ledger against the processor, holds,
  chargebacks (test: the team picks won or lost), and a clock to move test time forward. `MONEY_ENV=production` refuses
  to start the fake processor. 8 API tests on top.
- Differences from the plan above, on purpose for now: the card is charged when the client pays after acceptance
  (no authorize-at-request yet); Connect's $2/month per active account is not booked yet.
- Cancellation (gigs): each pro picks a preset in `packages/contract/src/cancel.ts` — Flexible (full refund until 2
  days before, then the pro keeps 50%), Moderate (7 days, 50%; the default) or Strict (14 days, 100%). The numbers
  live only there. A booking copies the pro's terms when the client pays (`cancelTerms`) and is settled by them, so
  changing a preset never touches a paid booking. When the client cancels, our service fee is kept, as Upwork keeps
  its marketplace fee (`REFUND_FEE_ON_CLIENT_CANCEL`); when the pro cancels, the client gets everything back. The
  terms are shown on the profile and in the pay dialog.
- Lessons (2026-12-21): a booking can be paid out in parts. A lesson pack is charged once; each lesson marked done
  splits its share off the held payout into its own 72 h payout (`partDone`), and the last lesson releases the rest, so
  rounding never strands cents. Refunds take from unpaid parts first, then reverse paid ones newest first; a problem
  or chargeback holds every unpaid part. In Stripe terms: several transfers in one `transfer_group`. The lesson
  cancellation rule (`LESSON_CANCEL_HOURS`, `lessonCancelRefund`) is a **placeholder**: lessons not given come back
  (our fee on them only if `REFUND_FEE_ON_CLIENT_CANCEL`); a student cancelling within 24 h of the next lesson pays for that lesson; the teacher
  cancelling gives everything back. A group class seat is a booking with no accept step; calling a class off refunds
  every paid seat in full.
- Still to build: Stripe adapter (needs Stripe test keys), webhooks endpoint, Postgres storage for the ledger (it lives
  in memory with the rest of the fake API and resets with it), daily reconciliation job, sales tax on rentals.

## Money flow (Stripe: Connect, separate charges and transfers, platform liable for losses)

1. Request → talent accepts → client pays. Card is authorized at request (valid ~7 days) and **captured when the
   talent accepts**; bookings are often weeks out, beyond any authorization window.
2. Money waits in the platform balance (platform payouts manual or delayed; ask Stripe for funds segregation).
3. Job done → after a 48–72 h window with no complaint, **transfer** to the talent (`source_transaction` = the
   charge, `transfer_group` = booking id).
4. Cancel before the job → refund by the cancellation rule. Refund after payout → reverse the transfer; if the
   talent's balance can't cover it, record a receivable and net it from their next payout.
5. Dispute (chargeback) → Stripe debits the platform; we decide whether to contest and recover from the talent.
- Subscriptions (Passport, Business) and Featured are plain platform charges: no transfer, own revenue accounts;
  access is granted from the provider's "paid" events, never from the checkout redirect.

US costs (2026): cards 2.9% + 30¢; Connect $2/month per paid-out talent + 0.25% + 25¢ per payout; disputes $15
(+$15 to contest); Identity $1.50; Billing 0.7% of subscription volume; 1099 e-file $2.99 + $1.49 state.

## Ledger

Append-only double-entry; amounts are integer cents; every line carries `provider`, `provider_ref`, `livemode`.
Accounts: `processor_clearing`, `talent_payable:{id}`, `talent_receivable:{id}`, `revenue:{commission|service_fee|
subscriptions|featured}`, `expense:{processor_fees|dispute_losses}`, `sales_tax_payable`.
Separate state machines: payment (pending → authorized → captured/held → released | voided | refunded),
transfer (pending → paid → reversed), dispute (open → won | lost); the booking's money state is derived.
Outbox: intent + ledger lines written in one transaction, then the provider call with an idempotency key from
that row. Webhooks: verify signature on the raw body, dedupe by event id, don't assume order, re-fetch the object,
answer 2xx fast and process from a queue. Daily reconciliation against the provider's balance transactions.

## Provider interfaces

- Payments: `createPayment` (amount, capture now or later, idempotency key) → client action (redirect / client
  secret / none), `capture`, `void`, `refund`, `getPayment`, `parseWebhook` → normalized events, `listSettlements`.
- Payees: `createPayee` → onboarding link, `getPayeeStatus` (can receive, what's missing), `transfer`,
  `reverseTransfer`.
- Billing (subscriptions) and Identity are separate ports.
- What can't be neutral (onboarding, checkout UI, 3DS, dispute evidence, auth windows) is exposed as capability
  flags, not hidden.

## Test mode, kept apart from the real system

- Fake provider: accepts **only** listed test numbers, picked from buttons (never a typed real card). Same numbers
  as Stripe's so testers learn one set: 4242 4242 4242 4242 succeeds; 4000 0000 0000 0002 declined;
  …9995 insufficient funds; 4000 0025 0000 3155 asks for a (fake) bank check; …0259 later disputed as fraud;
  …2685 later disputed as "not received". Fake talent onboarding and payouts; a team "advance the clock" control.
- Stripe sandboxes (not legacy test mode) for the Stripe adapter.
- Live gets its own Worker environment and its own Neon project. A boot check refuses to start on a key mismatch
  (live key outside production; test key or the fake provider in production). `livemode` checked on every event
  and row; separate webhook secrets; restricted keys; a visible TEST banner whenever money isn't real.

## Before the first real dollar (lawyer / CPA questions marked)

- **Lawyer: Florida money transmission.** Florida has no agent-of-payee exemption, and its definition covers an
  intermediary that can "unilaterally execute or indefinitely prevent a transaction" — a platform that holds and
  releases funds arguably fits. Get a written opinion; the terms should appoint us the talent's limited payment
  agent (payment to us discharges the client), with Stripe (licensed) holding the money.
- **Lawyer:** terms of service, talent agreement (release rules, our dispute decisions, clawback/offset), the
  cancellation schedule accepted and versioned at checkout, Identity consent, privacy.
- **CPA:** with the platform collecting fees, the platform files 1099s (Stripe's tool); which form applies.
  Florida sales tax: services mostly untaxed, **equipment rentals taxed** (6% + Hillsborough surtax) and a Tampa
  marketplace likely must collect it; memberships' taxability.
- Entity (LLC advised), EIN, bank account; Stripe account in the company's name; Connect marketplace,
  "you handle pricing", loss liability acknowledged; payouts manual/delayed; Radar/3DS; 2FA.
- Ledger, outbox, reconciliation, idempotent webhooks tested out of order, alerts on disputes and failed payouts,
  refund/reversal/clawback paths tested, a cash buffer for negative balances.

Sources: docs.stripe.com (connect/marketplace/tasks/create, connect/accounts-v2, connect/separate-charges-and-
transfers, connect/funds-segregation, payments/place-a-hold-on-a-payment-method, payments/extended-authorization,
connect/disputes, connect/tax-reporting, webhooks, testing, connect/testing, test-mode-sandboxes-comparison),
stripe.com/pricing and /connect/pricing, Florida Statutes ch. 560 and §212.05965, IRS 1099-K FAQ, Square Books,
Stripe's ledger post, Modern Treasury, Medusa payment providers, Saleor transactions, Hyperswitch split payments,
Sharetribe payments overview.
