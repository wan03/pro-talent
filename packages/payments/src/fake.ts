// The fake processor: behaves like Stripe in a sandbox, in memory, with Stripe's test cards. It moves no money and
// refuses anything that is not a listed test card, so a real card typed by mistake goes nowhere.
import type { Cents } from './ledger.ts';
import {
  TEST_CARDS, isTestCard,
  type Capabilities, type MethodInput, type PayeeStatus, type PaymentsPort, type PayoutsPort, type ProviderEvent, type ProviderPayment,
} from './provider.ts';

/** Stripe's US list prices (2026), so the demo shows real-looking costs. */
export const cardFee = (amount: Cents): Cents => Math.round(amount * 0.029) + 30;
export const payoutFee = (amount: Cents): Cents => Math.round(amount * 0.0025) + 25;
export const DISPUTE_FEE_CENTS = 1500;
/** Disputed test cards turn into a chargeback this long after paying. */
export const DISPUTE_AFTER_MS = 3 * 24 * 3600 * 1000;
/** The fake bank details a talent "enters" (Stripe's test routing and account numbers). */
export const TEST_BANK = { routing: '110000000', account: '000123456789' } as const;

export class FakeError extends Error { constructor(readonly code: string, message: string) { super(message); } }

interface Pay extends ProviderPayment { card: { brand: string; last4: string }; number: string; at: number }

export class FakeProcessor implements PaymentsPort, PayoutsPort {
  readonly name = 'fake';
  readonly livemode = false;
  readonly capabilities: Capabilities = { manualCapture: true, authWindowDays: 7, bankCheck: true, hostedOnboarding: false };

  private payments = new Map<string, Pay>();
  private payees = new Map<string, { profileId: string; bankLast4: string | null }>();
  private transfers = new Map<string, { amountCents: Cents; reversedCents: Cents }>();
  private disputes = new Map<string, { paymentRef: string; amountCents: Cents; open: boolean }>();
  private idem = new Map<string, unknown>();
  private pending: { at: number; event: ProviderEvent }[] = [];
  private seq = 0;
  private balance: Cents = 0;

  constructor(private readonly now: () => number = Date.now) {}

  /** The fake processor's whole world, by reference, for saving; `restore` puts it back. */
  parts(): Record<string, unknown> {
    return { payments: this.payments, payees: this.payees, transfers: this.transfers, disputes: this.disputes, idem: this.idem, pending: this.pending, seq: this.seq, balance: this.balance };
  }
  restore(p: Record<string, unknown>) {
    const fill = <K, V>(m: Map<K, V>, from: unknown) => { m.clear(); for (const [k, v] of (from as Map<K, V>) ?? []) m.set(k, v); };
    fill(this.payments, p.payments); fill(this.payees, p.payees); fill(this.transfers, p.transfers); fill(this.disputes, p.disputes); fill(this.idem, p.idem);
    this.pending.length = 0; this.pending.push(...((p.pending as typeof this.pending) ?? []));
    this.seq = Number(p.seq ?? 0); this.balance = Number(p.balance ?? 0);
  }

  private id(prefix: string) { return `${prefix}_fake_${(++this.seq).toString(36)}`; }
  private once<T>(key: string, f: () => T): T {
    if (this.idem.has(key)) return this.idem.get(key) as T;
    const r = f(); this.idem.set(key, r); return r;
  }
  private view(p: Pay): ProviderPayment {
    const { number: _n, at: _a, ...out } = p; return { ...out, card: { ...p.card }, failure: p.failure && { ...p.failure } };
  }
  private succeed(p: Pay) {
    p.status = 'succeeded'; p.feeCents = cardFee(p.amountCents); this.balance += p.amountCents - p.feeCents;
    const o = TEST_CARDS[p.number as keyof typeof TEST_CARDS].outcome;
    if (o === 'dispute_fraud' || o === 'dispute_not_received') {
      const disputeRef = this.id('dp');
      this.pending.push({ at: this.now() + DISPUTE_AFTER_MS, event: { id: this.id('evt'), type: 'dispute.opened', paymentRef: p.ref, disputeRef, amountCents: p.amountCents, reason: o === 'dispute_fraud' ? 'fraudulent' : 'product_not_received', feeCents: DISPUTE_FEE_CENTS } });
    }
  }

  async createPayment(i: { amountCents: Cents; method: MethodInput; idempotencyKey: string }): Promise<ProviderPayment> {
    if (!Number.isSafeInteger(i.amountCents) || i.amountCents < 50) throw new FakeError('amount_too_small', 'The smallest charge is $0.50.');
    if (i.method.kind !== 'test_card' || !isTestCard(i.method.card)) throw new FakeError('not_a_test_card', 'Test mode takes only the test cards shown.');
    const number = i.method.card;
    return this.view(this.once(`pay:${i.idempotencyKey}`, () => {
      const t = TEST_CARDS[number];
      const p: Pay = { ref: this.id('pi'), status: 'failed', amountCents: i.amountCents, refundedCents: 0, feeCents: 0, card: { brand: t.brand, last4: number.slice(-4) }, failure: null, number, at: this.now() };
      if (t.outcome === 'declined') p.failure = { code: 'card_declined', message: 'The card was declined.' };
      else if (t.outcome === 'insufficient_funds') p.failure = { code: 'insufficient_funds', message: 'The card does not have enough money.' };
      else if (t.outcome === 'bank_check') p.status = 'requires_action';
      else this.succeed(p);
      this.payments.set(p.ref, p);
      return p;
    }));
  }

  async completeAction(ref: string, approve: boolean): Promise<ProviderPayment> {
    const p = this.payments.get(ref); if (!p) throw new FakeError('no_such_payment', ref);
    if (p.status === 'requires_action') {
      if (approve) this.succeed(p);
      else { p.status = 'failed'; p.failure = { code: 'authentication_failed', message: 'The bank check was not passed.' }; }
    }
    return this.view(p);
  }

  async refund(ref: string, amountCents: Cents, idempotencyKey: string): Promise<ProviderPayment> {
    const p = this.payments.get(ref); if (!p) throw new FakeError('no_such_payment', ref);
    this.once(`refund:${idempotencyKey}`, () => {
      if (p.status !== 'succeeded' && p.status !== 'partially_refunded') throw new FakeError('not_refundable', `payment is ${p.status}`);
      if (amountCents <= 0 || p.refundedCents + amountCents > p.amountCents) throw new FakeError('refund_too_large', 'More than what is left on the payment.');
      p.refundedCents += amountCents; this.balance -= amountCents;
      p.status = p.refundedCents === p.amountCents ? 'refunded' : 'partially_refunded';
      return true;
    });
    return this.view(p);
  }

  async getPayment(ref: string): Promise<ProviderPayment> {
    const p = this.payments.get(ref); if (!p) throw new FakeError('no_such_payment', ref);
    return this.view(p);
  }

  /** The fake processor's "webhook": JSON events with a fixed test signature. */
  async parseWebhook(rawBody: string, headers: Record<string, string>): Promise<ProviderEvent[]> {
    if (headers['x-fake-signature'] !== 'test') throw new FakeError('bad_signature', 'Webhook signature does not match.');
    return JSON.parse(rawBody) as ProviderEvent[];
  }

  async balanceCents(): Promise<Cents> { return this.balance; }

  async createPayee(i: { profileId: string; idempotencyKey: string }) {
    return this.once(`payee:${i.idempotencyKey}`, () => {
      const ref = this.id('acct'); this.payees.set(ref, { profileId: i.profileId, bankLast4: null });
      return { ref, onboardingUrl: null };
    });
  }
  /** Fake onboarding: the talent "enters" the test bank details. */
  addBank(ref: string, routing: string, account: string) {
    const p = this.payees.get(ref); if (!p) throw new FakeError('no_such_payee', ref);
    if (routing !== TEST_BANK.routing || account !== TEST_BANK.account) throw new FakeError('not_test_bank', 'Test mode takes only the test bank details shown.');
    p.bankLast4 = account.slice(-4);
  }
  async getPayee(ref: string): Promise<PayeeStatus> {
    const p = this.payees.get(ref); if (!p) throw new FakeError('no_such_payee', ref);
    return { canReceive: !!p.bankLast4, missing: p.bankLast4 ? [] : ['bank_account'], bankLast4: p.bankLast4 };
  }
  async transfer(i: { payeeRef: string; amountCents: Cents; sourcePaymentRef: string; idempotencyKey: string }) {
    return this.once(`tr:${i.idempotencyKey}`, () => {
      const p = this.payees.get(i.payeeRef);
      if (!p?.bankLast4) throw new FakeError('payee_not_ready', 'This payee has not finished signing up.');
      if (!this.payments.has(i.sourcePaymentRef)) throw new FakeError('no_such_payment', i.sourcePaymentRef);
      const ref = this.id('tr'); const feeCents = payoutFee(i.amountCents);
      this.transfers.set(ref, { amountCents: i.amountCents, reversedCents: 0 });
      this.balance -= i.amountCents + feeCents;
      return { ref, feeCents };
    });
  }
  async reverseTransfer(ref: string, amountCents: Cents, idempotencyKey: string) {
    return this.once(`rev:${idempotencyKey}`, () => {
      const t = this.transfers.get(ref); if (!t) throw new FakeError('no_such_transfer', ref);
      if (amountCents <= 0 || t.reversedCents + amountCents > t.amountCents) throw new FakeError('reversal_too_large', 'More than was sent.');
      t.reversedCents += amountCents; this.balance += amountCents;
      return { ref: this.id('trr') };
    });
  }

  /** Events whose time has come, as the processor would send them. They stay deliverable: handlers must dedupe. */
  due(): ProviderEvent[] {
    const now = this.now();
    for (const x of this.pending) if (x.at <= now && x.event.type === 'dispute.opened' && !this.disputes.has(x.event.disputeRef)) {
      this.disputes.set(x.event.disputeRef, { paymentRef: x.event.paymentRef, amountCents: x.event.amountCents, open: true });
      this.balance -= x.event.amountCents + x.event.feeCents;
    }
    return this.pending.filter((x) => x.at <= now).map((x) => x.event);
  }
  /** The team's answer to a chargeback; in a Stripe sandbox the evidence text decides it the same way. */
  decideDispute(disputeRef: string, outcome: 'won' | 'lost') {
    const d = this.disputes.get(disputeRef); if (!d?.open) throw new FakeError('no_open_dispute', disputeRef);
    d.open = false; if (outcome === 'won') this.balance += d.amountCents;
    this.pending.push({ at: this.now(), event: { id: this.id('evt'), type: 'dispute.closed', disputeRef, outcome } });
  }
}
