// What any payment processor must do for us. Stripe is the first real one; the fake one runs the demo and tests.
// Switching processors means writing one more adapter against these interfaces; the ledger and the site don't change.
import type { Cents } from './ledger.ts';

/**
 * How the payer pays. The fake processor takes only a listed test card, picked from buttons on the site; a real one
 * takes a token its own card form made in the browser (we never see card numbers).
 */
export type MethodInput = { kind: 'test_card'; card: TestCardNumber } | { kind: 'token'; token: string };

export interface CardSummary { brand: string; last4: string }

export type ProviderPaymentStatus = 'succeeded' | 'requires_action' | 'failed' | 'refunded' | 'partially_refunded';
export interface ProviderPayment {
  ref: string; status: ProviderPaymentStatus; amountCents: Cents; refundedCents: Cents;
  /** The processor's own fee on this payment, known once it succeeds. */
  feeCents: Cents;
  card: CardSummary | null;
  failure: { code: string; message: string } | null;
}

/** Things the processor tells us later (webhooks). Ids are unique: handle each once, in any order. */
export type ProviderEvent =
  | { id: string; type: 'dispute.opened'; paymentRef: string; disputeRef: string; amountCents: Cents; reason: string; feeCents: Cents }
  | { id: string; type: 'dispute.closed'; disputeRef: string; outcome: 'won' | 'lost' };

export interface Capabilities {
  /** Hold a card now, take the money later; and for how long a hold lasts. */
  manualCapture: boolean; authWindowDays: number;
  /** The payer's bank may ask them to confirm (3-D Secure). */
  bankCheck: boolean;
  /** Payees sign up on the processor's own pages. */
  hostedOnboarding: boolean;
}

export interface PaymentsPort {
  readonly name: string;
  readonly livemode: boolean;
  readonly capabilities: Capabilities;
  /** Charge now. Same idempotency key, same result: never two charges. */
  createPayment(i: { amountCents: Cents; method: MethodInput; idempotencyKey: string; description: string }): Promise<ProviderPayment>;
  /** Finish a payment that needed the bank's check (the fake processor's stand-in for 3-D Secure). */
  completeAction(ref: string, approve: boolean): Promise<ProviderPayment>;
  refund(ref: string, amountCents: Cents, idempotencyKey: string): Promise<ProviderPayment>;
  getPayment(ref: string): Promise<ProviderPayment>;
  /** Verify and read a webhook. Throws if the signature is wrong. */
  parseWebhook(rawBody: string, headers: Record<string, string>): Promise<ProviderEvent[]>;
  /** Our balance at the processor, for the daily check against the ledger. */
  balanceCents(): Promise<Cents>;
}

export interface PayeeStatus { canReceive: boolean; missing: string[]; bankLast4: string | null }
export interface PayoutsPort {
  /** Start a payee's sign-up; a URL to send them to when the processor hosts it. */
  createPayee(i: { profileId: string; name: string; idempotencyKey: string }): Promise<{ ref: string; onboardingUrl: string | null }>;
  getPayee(ref: string): Promise<PayeeStatus>;
  /** Send a payee their share, tied to the payment the money came from. */
  transfer(i: { payeeRef: string; amountCents: Cents; sourcePaymentRef: string; group: string; idempotencyKey: string }): Promise<{ ref: string; feeCents: Cents }>;
  reverseTransfer(ref: string, amountCents: Cents, idempotencyKey: string): Promise<{ ref: string }>;
}

// ---------- test cards ----------
// Stripe's own test numbers, so testers learn one set that also works in a Stripe sandbox.

export const TEST_CARDS = {
  '4242424242424242': { label: 'Always works', brand: 'Visa', outcome: 'succeeds' },
  '4000000000000002': { label: 'Declined', brand: 'Visa', outcome: 'declined' },
  '4000000000009995': { label: 'Not enough money', brand: 'Visa', outcome: 'insufficient_funds' },
  '4000002500003155': { label: 'Bank asks to check it is you', brand: 'Visa', outcome: 'bank_check' },
  '4000000000000259': { label: 'Works, then disputed as fraud', brand: 'Visa', outcome: 'dispute_fraud' },
  '4000000000002685': { label: 'Works, then disputed as "never received"', brand: 'Visa', outcome: 'dispute_not_received' },
} as const;
export type TestCardNumber = keyof typeof TEST_CARDS;
export const isTestCard = (n: string): n is TestCardNumber => Object.hasOwn(TEST_CARDS, n);
