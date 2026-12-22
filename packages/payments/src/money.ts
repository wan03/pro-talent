// The money service: takes payments, holds a booking's money until the job is done, pays the talent, refunds and
// handles chargebacks. It writes every movement to the ledger and talks to a processor only through the ports.
import { LESSON_CANCEL_HOURS, RELEASE_HOURS } from '@tt/contract/core';
import { Ledger, type Cents, type Entry } from './ledger.ts';
import type { CardSummary, MethodInput, PaymentsPort, PayoutsPort, ProviderEvent, ProviderPayment } from './provider.ts';

export { LESSON_CANCEL_HOURS, RELEASE_HOURS };
const HOUR = 3600 * 1000;

/**
 * How a client's cancellation is settled. The site passes the terms the booking was paid under (the pro's preset):
 * more than `fullRefundDays` out, the talent's share comes back in full; inside it, the talent keeps `lateKeepPct`.
 * `refundFee` says whether our service fee comes back too. The talent cancels → everything back, fee included.
 */
export interface CancelRule { fullRefundDays: number; lateKeepPct: number; refundFee: boolean }
/**
 * Lessons: lessons not yet given always come back (our fee on them only if `refundFee`); a student cancelling within
 * 24 hours of the next lesson pays for that one lesson. The teacher cancels → all of what's left back.
 */

export type Purpose = 'booking' | 'subscription' | 'featured';
export type RevenueAccount = 'revenue:service_fee' | 'revenue:subscriptions' | 'revenue:featured';
export interface Split { talentCents: Cents; revenueCents: Cents; tripCents: Cents }

export interface PaymentRec {
  id: string; purpose: Purpose; refId: string; payerId: string; payeeProfileId: string | null;
  amountCents: Cents; split: Split; revenueAccount: RevenueAccount; description: string;
  status: 'needs_bank_check' | 'paid' | 'failed' | 'refunded' | 'partly_refunded';
  providerRef: string; card: CardSummary | null; failure: string | null; feeCents: Cents;
  refunded: Split; createdAt: string; livemode: boolean;
}
export type PayoutStatus = 'waiting_for_job' | 'scheduled' | 'on_hold' | 'paid' | 'cancelled';
export interface PayoutRec {
  id: string; paymentId: string; bookingId: string; profileId: string; amountCents: Cents;
  /** A part of a booking's pay, e.g. "Lesson 2 of 4"; null for the whole booking. */
  label: string | null;
  status: PayoutStatus; releaseAt: string | null; holdReason: 'problem' | 'dispute' | null; heldFrom: PayoutStatus | null;
  providerRef: string | null; paidAt: string | null; reversedCents: Cents; feeCents: Cents;
}
export interface DisputeRec { id: string; paymentId: string; providerRef: string; reason: string; amountCents: Cents; status: 'open' | 'won' | 'lost'; openedAt: string; closedAt: string | null }
export interface PayeeRec { profileId: string; providerRef: string; ready: boolean; bankLast4: string | null }
export interface SubscriptionRec {
  id: string; accountId: string; plan: string; priceCents: Cents; method: MethodInput; card: CardSummary | null;
  periodEnd: string; status: 'incomplete' | 'active' | 'past_due' | 'ended'; cancelAtPeriodEnd: boolean;
}

export class MoneyError extends Error { constructor(readonly code: string, message: string) { super(message); } }

export interface MoneyDeps {
  payments: PaymentsPort; payouts: PayoutsPort;
  now?: () => number;
  /** Told when a plan starts or stops, so the site can grant or remove what it unlocks. */
  onPlan?: (accountId: string, plan: string, active: boolean) => void;
  /** Told when something happens on its own (the clock or the processor), so the site can tell the people involved. */
  notify?: (n: MoneyNotice) => void;
}
export type MoneyNotice =
  | { kind: 'payout_paid'; payout: PayoutRec }
  | { kind: 'dispute_opened' | 'dispute_closed'; dispute: DisputeRec; payment: PaymentRec }
  | { kind: 'renewal_failed'; sub: SubscriptionRec };

export class Money {
  readonly ledger: Ledger;
  readonly payments = new Map<string, PaymentRec>();
  readonly payouts = new Map<string, PayoutRec>();
  readonly disputes = new Map<string, DisputeRec>();
  readonly payees = new Map<string, PayeeRec>();
  readonly subscriptions = new Map<string, SubscriptionRec>();
  private seen = new Set<string>();
  private seq = 0;
  readonly now: () => number;

  constructor(private readonly d: MoneyDeps) {
    this.now = d.now ?? Date.now;
    this.ledger = new Ledger(d.payments.livemode);
  }
  get livemode() { return this.d.payments.livemode; }
  /** Everything this service keeps, by reference, for saving (the API stores it in SQLite). */
  parts(): Record<string, unknown> {
    return { payments: this.payments, payouts: this.payouts, disputes: this.disputes, payees: this.payees, subscriptions: this.subscriptions, entries: this.ledger.entries, seen: this.seen, seq: this.seq };
  }
  /** Put saved parts back (after a restart). */
  restore(p: Record<string, unknown>) {
    const fill = <K, V>(m: Map<K, V>, from: unknown) => { m.clear(); for (const [k, v] of (from as Map<K, V>) ?? []) m.set(k, v); };
    fill(this.payments, p.payments); fill(this.payouts, p.payouts); fill(this.disputes, p.disputes); fill(this.payees, p.payees); fill(this.subscriptions, p.subscriptions);
    this.ledger.entries.length = 0; this.ledger.entries.push(...((p.entries as Entry[]) ?? []));
    this.seen.clear(); for (const x of (p.seen as Set<string>) ?? []) this.seen.add(x);
    this.seq = Number(p.seq ?? 0);
  }
  get providerName() { return this.d.payments.name; }
  private id(p: string) { return `${p}-${(++this.seq).toString(36)}`; }
  private iso(ms = this.now()) { return new Date(ms).toISOString(); }
  private post(memo: string, ref: { kind: 'payment' | 'payout' | 'dispute'; id: string }, providerRef: string | null, lines: [string, Cents][]) {
    this.ledger.post({ id: this.id('le'), at: this.iso(), memo, ref, provider: this.d.payments.name, providerRef, lines: lines.map(([account, amountCents]) => ({ account, amountCents })) });
  }

  // ---------- taking a payment ----------

  /** Take a payment. A second call for the same thing while one is paid or awaiting the bank returns that one. */
  async charge(i: { purpose: Purpose; refId: string; payerId: string; payeeProfileId?: string | null; split: Split; revenueAccount: RevenueAccount; method: MethodInput; description: string }): Promise<PaymentRec> {
    const prior = [...this.payments.values()].filter((p) => p.purpose === i.purpose && p.refId === i.refId);
    const live = prior.find((p) => p.status !== 'failed');
    if (live && i.purpose === 'booking') return live;
    const amountCents = i.split.talentCents + i.split.revenueCents + i.split.tripCents;
    if (amountCents <= 0) throw new MoneyError('nothing_to_pay', 'Nothing to pay.');
    const key = `${i.purpose}:${i.refId}:${prior.length}`;
    const pp = await this.d.payments.createPayment({ amountCents, method: i.method, idempotencyKey: key, description: i.description });
    const rec: PaymentRec = {
      id: this.id('pay'), purpose: i.purpose, refId: i.refId, payerId: i.payerId, payeeProfileId: i.payeeProfileId ?? null,
      amountCents, split: { ...i.split }, revenueAccount: i.revenueAccount, description: i.description,
      status: 'failed', providerRef: pp.ref, card: pp.card, failure: null, feeCents: 0,
      refunded: { talentCents: 0, revenueCents: 0, tripCents: 0 }, createdAt: this.iso(), livemode: this.livemode,
    };
    this.payments.set(rec.id, rec);
    this.apply(rec, pp);
    return rec;
  }

  /** The payer passed (or failed) their bank's check. */
  async finishBankCheck(paymentId: string, approve: boolean): Promise<PaymentRec> {
    const rec = this.payments.get(paymentId); if (!rec) throw new MoneyError('not_found', 'No such payment.');
    if (rec.status !== 'needs_bank_check') return rec;
    this.apply(rec, await this.d.payments.completeAction(rec.providerRef, approve));
    return rec;
  }

  private apply(rec: PaymentRec, pp: ProviderPayment) {
    if (pp.status === 'requires_action') { rec.status = 'needs_bank_check'; return; }
    if (pp.status !== 'succeeded') { rec.status = 'failed'; rec.failure = pp.failure?.message ?? 'The payment did not go through.'; return; }
    rec.status = 'paid'; rec.feeCents = pp.feeCents;
    const s = rec.split;
    this.post(rec.description, { kind: 'payment', id: rec.id }, rec.providerRef, [
      ['processor:balance', rec.amountCents],
      ...(s.talentCents ? [[`payable:talent:${rec.payeeProfileId}`, -s.talentCents] as [string, Cents]] : []),
      [rec.revenueAccount, -s.revenueCents],
      ['payable:trip', -s.tripCents],
    ]);
    this.post(`Card fee: ${rec.description}`, { kind: 'payment', id: rec.id }, rec.providerRef, [['expense:processor_fees', pp.feeCents], ['processor:balance', -pp.feeCents]]);
    if (rec.purpose === 'booking' && rec.payeeProfileId && s.talentCents > 0) {
      const po: PayoutRec = { id: this.id('po'), paymentId: rec.id, bookingId: rec.refId, profileId: rec.payeeProfileId, amountCents: s.talentCents, label: null, status: 'waiting_for_job', releaseAt: null, holdReason: null, heldFrom: null, providerRef: null, paidAt: null, reversedCents: 0, feeCents: 0 };
      this.payouts.set(po.id, po);
    }
  }

  paymentFor(purpose: Purpose, refId: string): PaymentRec | undefined {
    const all = [...this.payments.values()].filter((p) => p.purpose === purpose && p.refId === refId);
    return all.find((p) => p.status !== 'failed') ?? all.at(-1);
  }
  /** Every part of a booking's pay, oldest first. */
  payoutsFor(bookingId: string): PayoutRec[] { return [...this.payouts.values()].filter((p) => p.bookingId === bookingId); }
  /** The one to show for a booking: what still waits for the job, else the latest part. */
  payoutFor(bookingId: string): PayoutRec | undefined { const all = this.payoutsFor(bookingId); return all.find((p) => p.status === 'waiting_for_job') ?? all.at(-1); }
  private schedule(po: PayoutRec) { po.status = 'scheduled'; po.releaseAt = this.iso(this.now() + RELEASE_HOURS * HOUR); }

  // ---------- the hold ----------

  /** The talent marked the job done: the release clock starts on everything still waiting. */
  jobDone(bookingId: string) {
    for (const po of this.payoutsFor(bookingId)) {
      if (po.status === 'waiting_for_job') this.schedule(po);
      else if (po.status === 'on_hold' && po.heldFrom === 'waiting_for_job') po.heldFrom = 'scheduled';
    }
  }
  /**
   * Part of the job is done (one lesson of a pack): that part of the talent's pay starts its release clock, and the
   * rest keeps waiting. The last part is jobDone, so rounding never leaves cents behind.
   */
  partDone(bookingId: string, amountCents: Cents, label: string): PayoutRec {
    const w = this.payoutsFor(bookingId).find((p) => p.status === 'waiting_for_job');
    if (!w) throw new MoneyError('not_waiting', 'Nothing is waiting to be paid for this booking.');
    if (!Number.isInteger(amountCents) || amountCents <= 0 || amountCents >= w.amountCents) throw new MoneyError('bad_amount', 'That part is not less than what is waiting.');
    w.amountCents -= amountCents;
    const po: PayoutRec = { ...w, id: this.id('po'), amountCents, label };
    this.schedule(po);
    this.payouts.set(po.id, po);
    return po;
  }
  /** The client says something went wrong: the talent's unpaid pay waits for the team. */
  reportProblem(bookingId: string) {
    const open = this.payoutsFor(bookingId).filter((p) => p.status === 'scheduled' || p.status === 'waiting_for_job');
    if (!open.length) throw new MoneyError('too_late', 'The talent has already been paid for this booking.');
    for (const po of open) { po.heldFrom = po.status; po.status = 'on_hold'; po.holdReason = 'problem'; }
  }
  /** The team lets held pay go: scheduled parts are paid on the next run. */
  release(bookingId: string) {
    const held = this.payoutsFor(bookingId).filter((p) => p.status === 'on_hold');
    if (!held.length) throw new MoneyError('not_on_hold', 'This payout is not on hold.');
    if (held.some((po) => po.holdReason === 'dispute' && this.openDisputeFor(po.paymentId))) throw new MoneyError('dispute_open', 'Wait for the chargeback to be decided.');
    for (const po of held) {
      po.status = po.heldFrom === 'waiting_for_job' ? 'waiting_for_job' : 'scheduled';
      if (po.status === 'scheduled') po.releaseAt = this.iso();
      po.holdReason = null; po.heldFrom = null;
    }
  }
  /** After a lost chargeback the team may keep the talent's unpaid share to cover it, instead of paying it. */
  keepForLoss(bookingId: string) {
    const held = this.payoutsFor(bookingId).filter((p) => p.status === 'on_hold');
    const lost = held.length > 0 && [...this.disputes.values()].some((d) => d.paymentId === held[0]!.paymentId && d.status === 'lost');
    if (!lost) throw new MoneyError('not_allowed', 'Only after a lost chargeback, before the talent is paid.');
    for (const po of held) {
      this.post('Talent share kept to cover a lost chargeback', { kind: 'payout', id: po.id }, null, [[`payable:talent:${po.profileId}`, po.amountCents], ['expense:dispute_losses', -po.amountCents]]);
      po.status = 'cancelled'; po.amountCents = 0;
    }
  }
  private openDisputeFor(paymentId: string) { return [...this.disputes.values()].some((d) => d.paymentId === paymentId && d.status === 'open'); }

  // ---------- refunds ----------

  /** What a cancellation gives back, by who cancels, how far out the event is, and the booking's terms. */
  cancelRefund(rec: PaymentRec, by: 'client' | 'talent', eventDate: string, rule: CancelRule): Split {
    const left = this.remaining(rec);
    if (by === 'talent') return left;
    const revenueCents = rule.refundFee ? left.revenueCents : 0;
    const days = (Date.parse(`${eventDate}T12:00:00Z`) - this.now()) / (24 * HOUR);
    if (days > rule.fullRefundDays) return { ...left, revenueCents };
    const keepPct = Math.min(100, Math.max(0, rule.lateKeepPct));
    return { talentCents: left.talentCents - Math.round((left.talentCents * keepPct) / 100), revenueCents, tripCents: left.tripCents };
  }
  /**
   * Lessons: what a cancellation gives back. What isn't earned yet (the pay still waiting for lessons) comes back with
   * our fee on those lessons; a student cancelling late pays for the next lesson.
   */
  lessonCancelRefund(rec: PaymentRec, by: 'client' | 'talent', lessons: { total: number; done: number; nextAt: string | null }, refundFee = true): Split {
    const left = this.remaining(rec);
    const waiting = this.payoutsFor(rec.refId).filter((p) => p.status === 'waiting_for_job').reduce((a, p) => a + p.amountCents, 0);
    const unused = lessons.total - lessons.done;
    if (unused <= 0 || waiting <= 0) return { talentCents: 0, revenueCents: 0, tripCents: 0 };
    const late = by === 'client' && !!lessons.nextAt && Date.parse(lessons.nextAt) - this.now() < LESSON_CANCEL_HOURS * HOUR;
    const back = late ? unused - 1 : unused;
    const talentCents = late ? waiting - Math.round(waiting / unused) : waiting;
    const revenueCents = by === 'client' && !refundFee ? 0 : Math.min(left.revenueCents, Math.round((rec.split.revenueCents * back) / lessons.total));
    return { talentCents, revenueCents, tripCents: left.tripCents };
  }
  remaining(rec: PaymentRec): Split {
    return { talentCents: rec.split.talentCents - rec.refunded.talentCents, revenueCents: rec.split.revenueCents - rec.refunded.revenueCents, tripCents: rec.split.tripCents - rec.refunded.tripCents };
  }

  /** Give money back. If the talent was already paid, their share comes back from them first. */
  async refund(paymentId: string, r: Split, memo: string): Promise<PaymentRec> {
    const rec = this.payments.get(paymentId); if (!rec) throw new MoneyError('not_found', 'No such payment.');
    if (rec.status !== 'paid' && rec.status !== 'partly_refunded') throw new MoneyError('not_refundable', 'This payment cannot be refunded.');
    const left = this.remaining(rec);
    if (r.talentCents > left.talentCents || r.revenueCents > left.revenueCents || r.tripCents > left.tripCents || Object.values(r).some((x) => x < 0)) throw new MoneyError('too_much', 'More than what is left to refund.');
    if (this.openDisputeFor(rec.id)) throw new MoneyError('dispute_open', 'The card network is already handling this payment.');
    const total = r.talentCents + r.revenueCents + r.tripCents;
    if (!total) return rec;
    const n = [...this.ledger.entries].filter((e) => e.ref.id === rec.id && e.memo.startsWith('Refund')).length;
    // The talent's share comes out of what isn't paid yet first (waiting, then scheduled, then held), then is taken
    // back from what was paid, newest first.
    let need = r.talentCents;
    const parts = [...this.payouts.values()].filter((p) => p.paymentId === rec.id);
    const order: PayoutStatus[] = ['waiting_for_job', 'scheduled', 'on_hold'];
    for (const st of order) for (const po of parts.filter((p) => p.status === st)) {
      if (!need) break;
      const take = Math.min(need, po.amountCents);
      po.amountCents -= take; need -= take;
      if (po.amountCents === 0) { po.status = 'cancelled'; po.releaseAt = null; }
    }
    for (const po of parts.filter((p) => p.status === 'paid').reverse()) {
      if (!need) break;
      const take = Math.min(need, po.amountCents - po.reversedCents);
      if (take <= 0) continue;
      await this.d.payouts.reverseTransfer(po.providerRef!, take, `rev:${po.id}:${n}`);
      po.reversedCents += take; need -= take;
      this.post('Talent pay taken back for a refund', { kind: 'payout', id: po.id }, po.providerRef, [['processor:balance', take], [`payable:talent:${po.profileId}`, -take]]);
    }
    const pp = await this.d.payments.refund(rec.providerRef, total, `refund:${rec.id}:${n}`);
    this.post(`Refund: ${memo}`, { kind: 'payment', id: rec.id }, rec.providerRef, [
      ...(r.talentCents ? [[`payable:talent:${rec.payeeProfileId}`, r.talentCents] as [string, Cents]] : []),
      [rec.revenueAccount, r.revenueCents], ['payable:trip', r.tripCents], ['processor:balance', -total],
    ]);
    rec.refunded = { talentCents: rec.refunded.talentCents + r.talentCents, revenueCents: rec.refunded.revenueCents + r.revenueCents, tripCents: rec.refunded.tripCents + r.tripCents };
    rec.status = pp.status === 'refunded' ? 'refunded' : 'partly_refunded';
    return rec;
  }

  /**
   * A booking won't happen (cancelled): refund by the booking's rule (or by a split the caller worked out, for lessons),
   * and pay the talent whatever they keep.
   */
  async cancelBooking(bookingId: string, by: 'client' | 'talent', eventDate: string, how: CancelRule | Split): Promise<{ refund: Split; talentKeeps: Cents } | null> {
    const rec = this.paymentFor('booking', bookingId);
    if (!rec || (rec.status !== 'paid' && rec.status !== 'partly_refunded')) return null;
    const r = 'talentCents' in how ? how : this.cancelRefund(rec, by, eventDate, how);
    await this.refund(rec.id, r, by === 'talent' ? 'the talent cancelled' : 'the client cancelled');
    for (const po of this.payoutsFor(bookingId)) if (po.status === 'waiting_for_job' && po.amountCents > 0) this.schedule(po);
    const keeps = this.payoutsFor(bookingId).filter((p) => p.status !== 'cancelled').reduce((a, p) => a + p.amountCents - p.reversedCents, 0);
    return { refund: r, talentKeeps: keeps };
  }

  // ---------- talent payouts ----------

  async startPayee(profileId: string, name: string): Promise<PayeeRec> {
    const have = this.payees.get(profileId); if (have) return have;
    const r = await this.d.payouts.createPayee({ profileId, name, idempotencyKey: `payee:${profileId}` });
    const p: PayeeRec = { profileId, providerRef: r.ref, ready: false, bankLast4: null };
    this.payees.set(profileId, p);
    return p;
  }
  async refreshPayee(profileId: string): Promise<PayeeRec | undefined> {
    const p = this.payees.get(profileId); if (!p) return undefined;
    const st = await this.d.payouts.getPayee(p.providerRef);
    p.ready = st.canReceive; p.bankLast4 = st.bankLast4;
    return p;
  }

  private async payOut(po: PayoutRec) {
    const payee = await this.refreshPayee(po.profileId);
    if (!payee?.ready) return; // paid when they finish setting up payouts
    const pay = this.payments.get(po.paymentId)!;
    const t = await this.d.payouts.transfer({ payeeRef: payee.providerRef, amountCents: po.amountCents, sourcePaymentRef: pay.providerRef, group: po.bookingId, idempotencyKey: `tr:${po.id}` });
    po.status = 'paid'; po.paidAt = this.iso(); po.providerRef = t.ref; po.feeCents = t.feeCents;
    this.post('Paid to talent', { kind: 'payout', id: po.id }, t.ref, [[`payable:talent:${po.profileId}`, po.amountCents], ['processor:balance', -po.amountCents]]);
    this.post('Payout fee', { kind: 'payout', id: po.id }, t.ref, [['expense:payout_fees', t.feeCents], ['processor:balance', -t.feeCents]]);
    this.d.notify?.({ kind: 'payout_paid', payout: po });
  }

  // ---------- processor events ----------

  /** Handle processor events: each id once, in any order. */
  async handle(events: ProviderEvent[]) {
    for (const ev of events) {
      if (this.seen.has(ev.id)) continue;
      if (ev.type === 'dispute.opened') {
        const rec = [...this.payments.values()].find((p) => p.providerRef === ev.paymentRef);
        if (!rec) continue; // not ours yet: leave unseen so a later delivery is handled
        const d: DisputeRec = { id: this.id('dsp'), paymentId: rec.id, providerRef: ev.disputeRef, reason: ev.reason, amountCents: ev.amountCents, status: 'open', openedAt: this.iso(), closedAt: null };
        this.disputes.set(d.id, d);
        this.post(`Chargeback opened (${ev.reason})`, { kind: 'dispute', id: d.id }, ev.disputeRef, [['dispute:held', ev.amountCents], ['expense:dispute_fees', ev.feeCents], ['processor:balance', -(ev.amountCents + ev.feeCents)]]);
        for (const po of [...this.payouts.values()].filter((p) => p.paymentId === rec.id)) {
          if (po.status === 'scheduled' || po.status === 'waiting_for_job') { po.heldFrom = po.status; po.status = 'on_hold'; po.holdReason = 'dispute'; }
        }
        this.d.notify?.({ kind: 'dispute_opened', dispute: d, payment: rec });
      } else {
        const d = [...this.disputes.values()].find((x) => x.providerRef === ev.disputeRef);
        if (!d) continue; // the "closed" came before the "opened": wait for it
        if (d.status === 'open') {
          d.status = ev.outcome; d.closedAt = this.iso();
          if (ev.outcome === 'won') this.post('Chargeback won', { kind: 'dispute', id: d.id }, d.providerRef, [['processor:balance', d.amountCents], ['dispute:held', -d.amountCents]]);
          else this.post('Chargeback lost', { kind: 'dispute', id: d.id }, d.providerRef, [['expense:dispute_losses', d.amountCents], ['dispute:held', -d.amountCents]]);
          const po = [...this.payouts.values()].find((p) => p.paymentId === d.paymentId && p.status === 'on_hold' && p.holdReason === 'dispute');
          if (ev.outcome === 'won' && po) this.release(po.bookingId);
          this.d.notify?.({ kind: 'dispute_closed', dispute: d, payment: this.payments.get(d.paymentId)! });
        }
      }
      this.seen.add(ev.id);
    }
  }

  // ---------- subscriptions ----------

  async subscribe(i: { accountId: string; plan: string; planName: string; priceCents: Cents; method: MethodInput }): Promise<{ sub: SubscriptionRec | null; payment: PaymentRec }> {
    const existing = [...this.subscriptions.values()].find((x) => x.accountId === i.accountId && x.plan === i.plan && x.status === 'active');
    if (existing) {
      existing.cancelAtPeriodEnd = false;
      return { sub: existing, payment: this.paymentFor('subscription', existing.id)! };
    }
    const sub: SubscriptionRec = { id: this.id('sub'), accountId: i.accountId, plan: i.plan, priceCents: i.priceCents, method: i.method, card: null, periodEnd: '', status: 'incomplete', cancelAtPeriodEnd: false };
    const payment = await this.charge({ purpose: 'subscription', refId: sub.id, payerId: i.accountId, split: { talentCents: 0, revenueCents: i.priceCents, tripCents: 0 }, revenueAccount: 'revenue:subscriptions', method: i.method, description: `${i.planName}, first month` });
    if (payment.status === 'failed') return { sub: null, payment };
    this.subscriptions.set(sub.id, sub);
    sub.card = payment.card;
    if (payment.status === 'paid') this.startPeriod(sub);
    return { sub, payment };
  }
  /** A subscription whose first payment passed the bank check. */
  activateAfterCheck(payment: PaymentRec) {
    const sub = payment.purpose === 'subscription' ? this.subscriptions.get(payment.refId) : undefined;
    if (sub && payment.status === 'paid' && sub.status !== 'active') this.startPeriod(sub);
    if (sub && payment.status === 'failed') this.subscriptions.delete(sub.id);
  }
  private startPeriod(sub: SubscriptionRec) {
    const from = sub.periodEnd ? Date.parse(sub.periodEnd) : this.now();
    const d = new Date(from); d.setUTCMonth(d.getUTCMonth() + 1);
    sub.periodEnd = d.toISOString(); sub.status = 'active';
    this.d.onPlan?.(sub.accountId, sub.plan, true);
  }
  /** Cancel: it stays on until the paid month ends. */
  cancelSubscription(accountId: string, plan: string): SubscriptionRec | undefined {
    const sub = [...this.subscriptions.values()].find((x) => x.accountId === accountId && x.plan === plan && x.status === 'active');
    if (sub) sub.cancelAtPeriodEnd = true;
    return sub;
  }
  /** Account deleted: every plan stops now, with no more charges. The records stay (tax). */
  endSubscriptions(accountId: string): number {
    let n = 0;
    for (const sub of this.subscriptions.values()) if (sub.accountId === accountId && sub.status !== 'ended') { sub.status = 'ended'; sub.cancelAtPeriodEnd = true; n++; }
    return n;
  }
  private async renew(sub: SubscriptionRec) {
    if (sub.cancelAtPeriodEnd) { sub.status = 'ended'; this.d.onPlan?.(sub.accountId, sub.plan, false); return; }
    const n = [...this.payments.values()].filter((p) => p.refId === sub.id).length;
    const payment = await this.charge({ purpose: 'subscription', refId: sub.id, payerId: sub.accountId, split: { talentCents: 0, revenueCents: sub.priceCents, tripCents: 0 }, revenueAccount: 'revenue:subscriptions', method: sub.method, description: `${sub.plan} renewal ${n + 1}` });
    if (payment.status === 'paid') this.startPeriod(sub);
    else { sub.status = 'past_due'; this.d.onPlan?.(sub.accountId, sub.plan, false); this.d.notify?.({ kind: 'renewal_failed', sub }); }
  }

  // ---------- the clock ----------

  /** Run what is due: processor events, payouts whose window passed, renewals. Safe to run any time, any number of times. */
  async tick(events: ProviderEvent[] = []) {
    await this.handle(events);
    const now = this.now();
    for (const po of this.payouts.values()) if (po.status === 'scheduled' && po.releaseAt && Date.parse(po.releaseAt) <= now) await this.payOut(po);
    for (const sub of this.subscriptions.values()) if (sub.status === 'active' && Date.parse(sub.periodEnd) <= now) await this.renew(sub);
  }

  /** Does the ledger agree with the processor's balance? */
  async reconcile(): Promise<{ ledgerCents: Cents; processorCents: Cents; matches: boolean }> {
    const ledgerCents = this.ledger.balance('processor:balance');
    const processorCents = await this.d.payments.balanceCents();
    return { ledgerCents, processorCents, matches: ledgerCents === processorCents && this.ledger.total() === 0 };
  }
}
