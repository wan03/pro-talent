import { describe, expect, it } from 'vitest';
import {
  DISPUTE_AFTER_MS, LESSON_CANCEL_HOURS, FakeProcessor, Ledger, LedgerError, Money, RELEASE_HOURS, TEST_BANK, UnsafeConfig,
  cardFee, checkMoneyConfig, payoutFee, type CancelRule, type ProviderEvent, type Split, type TestCardNumber,
} from '../src/index.ts';

const H = 3600 * 1000;
function setup() {
  let t = Date.parse('2027-01-10T12:00:00Z');
  const now = () => t;
  const fake = new FakeProcessor(now);
  const plans: string[] = [];
  const money = new Money({ payments: fake, payouts: fake, now, onPlan: (a, p, on) => plans.push(`${a}:${p}:${on ? 'on' : 'off'}`) });
  const advance = async (ms: number) => { t += ms; await money.tick(fake.due()); };
  const card = (c: TestCardNumber) => ({ kind: 'test_card' as const, card: c });
  const split: Split = { talentCents: 40000, revenueCents: 4000, tripCents: 0 };
  const book = (c: TestCardNumber, id = 'bk-1') => money.charge({ purpose: 'booking', refId: id, payerId: 'acc-1', payeeProfileId: 'p-1', split, revenueAccount: 'revenue:service_fee', method: card(c), description: 'Booking bk-1' });
  const ready = async (pid = 'p-1') => { const p = await money.startPayee(pid, 'DJ'); fake.addBank(p.providerRef, TEST_BANK.routing, TEST_BANK.account); };
  const ok = async () => { const r = await money.reconcile(); expect(r).toMatchObject({ matches: true }); return r; };
  return { money, fake, advance, card, book, ready, ok, plans, now };
}

describe('ledger', () => {
  it('refuses entries that do not balance or are not whole cents', () => {
    const l = new Ledger(false);
    const base = { id: 'x', at: '', memo: '', ref: { kind: 'payment' as const, id: 'p' }, provider: 'fake', providerRef: null };
    expect(() => l.post({ ...base, lines: [{ account: 'a', amountCents: 100 }, { account: 'b', amountCents: -99 }] })).toThrow(LedgerError);
    expect(() => l.post({ ...base, lines: [{ account: 'a', amountCents: 0.5 }, { account: 'b', amountCents: -0.5 }] })).toThrow(LedgerError);
    l.post({ ...base, lines: [{ account: 'a', amountCents: 100 }, { account: 'b', amountCents: -100 }] });
    expect(l.total()).toBe(0);
  });
});

describe('test cards', () => {
  it('4242 works; money is held for the talent, our fee and the card fee are booked', async () => {
    const { money, book, ok } = setup();
    const p = await book('4242424242424242');
    expect(p).toMatchObject({ status: 'paid', card: { last4: '4242' }, feeCents: cardFee(44000) });
    expect(money.ledger.balance('payable:talent:p-1')).toBe(-40000);
    expect(money.ledger.balance('revenue:service_fee')).toBe(-4000);
    expect(money.ledger.balance('expense:processor_fees')).toBe(cardFee(44000));
    expect(money.payoutFor('bk-1')).toMatchObject({ status: 'waiting_for_job', amountCents: 40000 });
    await ok();
  });
  it('declined and not-enough-money cards fail with nothing booked, and a retry can succeed', async () => {
    const { money, book, ok } = setup();
    expect(await book('4000000000000002')).toMatchObject({ status: 'failed', failure: 'The card was declined.' });
    expect(await book('4000000000009995')).toMatchObject({ status: 'failed', failure: 'The card does not have enough money.' });
    expect(money.ledger.entries).toHaveLength(0);
    expect(await book('4242424242424242')).toMatchObject({ status: 'paid' });
    await ok();
  });
  it('paying twice for one booking charges once', async () => {
    const { money, book } = setup();
    const a = await book('4242424242424242'); const b = await book('4242424242424242');
    expect(b.id).toBe(a.id);
    expect([...money.payments.values()]).toHaveLength(1);
  });
  it('the bank-check card waits for the check, then passes or fails', async () => {
    const { money, book, ok } = setup();
    const p = await book('4000002500003155');
    expect(p.status).toBe('needs_bank_check');
    expect(money.ledger.entries).toHaveLength(0);
    expect((await money.finishBankCheck(p.id, true)).status).toBe('paid');
    const q = await book('4000002500003155', 'bk-2');
    expect((await money.finishBankCheck(q.id, false)).status).toBe('failed');
    await ok();
  });
  it('refuses anything that is not a listed test card', async () => {
    const { money } = setup();
    await expect(money.charge({ purpose: 'featured', refId: 'f', payerId: 'a', split: { talentCents: 0, revenueCents: 2500, tripCents: 0 }, revenueAccount: 'revenue:featured', method: { kind: 'test_card', card: '4111111111111111' as TestCardNumber }, description: 'x' })).rejects.toThrow(/test cards/);
    await expect(money.charge({ purpose: 'featured', refId: 'f', payerId: 'a', split: { talentCents: 0, revenueCents: 2500, tripCents: 0 }, revenueAccount: 'revenue:featured', method: { kind: 'token', token: 'pm_x' }, description: 'x' })).rejects.toThrow(/test cards/);
  });
});

describe('held until the job is done', () => {
  it('pays the talent 72 h after the job, minus nothing; the payout fee is ours', async () => {
    const { money, book, ready, advance, ok } = setup();
    await ready(); await book('4242424242424242');
    await advance(24 * 30 * H);
    expect(money.payoutFor('bk-1')!.status).toBe('waiting_for_job'); // not done: never paid
    money.jobDone('bk-1');
    await advance((RELEASE_HOURS - 1) * H);
    expect(money.payoutFor('bk-1')!.status).toBe('scheduled');
    await advance(1 * H);
    expect(money.payoutFor('bk-1')).toMatchObject({ status: 'paid', feeCents: payoutFee(40000) });
    expect(money.ledger.balance('payable:talent:p-1')).toBe(0);
    await ok();
  });
  it('a talent without payouts set up is paid as soon as they finish', async () => {
    const { money, book, ready, advance, ok } = setup();
    await book('4242424242424242'); money.jobDone('bk-1');
    await advance(RELEASE_HOURS * H);
    expect(money.payoutFor('bk-1')!.status).toBe('scheduled');
    await ready(); await advance(1000);
    expect(money.payoutFor('bk-1')!.status).toBe('paid');
    await ok();
  });
  it('a reported problem holds the pay until the team releases it', async () => {
    const { money, book, ready, advance } = setup();
    await ready(); await book('4242424242424242'); money.jobDone('bk-1');
    money.reportProblem('bk-1');
    await advance(10 * RELEASE_HOURS * H);
    expect(money.payoutFor('bk-1')!.status).toBe('on_hold');
    money.release('bk-1'); await advance(1000);
    expect(money.payoutFor('bk-1')!.status).toBe('paid');
    expect(() => money.reportProblem('bk-1')).toThrow(/already been paid/);
  });
});

describe('refunds', () => {
  const moderate: CancelRule = { fullRefundDays: 7, lateKeepPct: 50, refundFee: false };
  it('the client cancels more than 7 days out: the talent share back, our fee kept', async () => {
    const { money, book, ok } = setup();
    await book('4242424242424242');
    const r = await money.cancelBooking('bk-1', 'client', '2027-02-20', moderate);
    expect(r).toEqual({ refund: { talentCents: 40000, revenueCents: 0, tripCents: 0 }, talentKeeps: 0 });
    expect(money.paymentFor('booking', 'bk-1')!.status).toBe('partly_refunded');
    expect(money.payoutFor('bk-1')!.status).toBe('cancelled');
    expect(money.ledger.balance('payable:talent:p-1')).toBe(0);
    await ok();
  });
  it('the client cancels late: half the talent share back, our fee kept, the talent paid the rest', async () => {
    const { money, book, ready, advance, ok } = setup();
    await ready(); await book('4242424242424242');
    const r = await money.cancelBooking('bk-1', 'client', '2027-01-12', moderate);
    expect(r).toEqual({ refund: { talentCents: 20000, revenueCents: 0, tripCents: 0 }, talentKeeps: 20000 });
    await advance(RELEASE_HOURS * H);
    expect(money.payoutFor('bk-1')).toMatchObject({ status: 'paid', amountCents: 20000 });
    await ok();
  });
  it('the talent cancels late: everything back', async () => {
    const { money, book } = setup();
    await book('4242424242424242');
    expect((await money.cancelBooking('bk-1', 'talent', '2027-01-11', moderate))!.refund).toEqual({ talentCents: 40000, revenueCents: 4000, tripCents: 0 });
  });
  it('the presets: when the fee comes back, the window, and what the talent keeps late', async () => {
    const { money, book } = setup();
    await book('4242424242424242');
    const rec = money.paymentFor('booking', 'bk-1')!;
    // Early, with the fee switched to refundable: everything back.
    expect(money.cancelRefund(rec, 'client', '2027-02-20', { ...moderate, refundFee: true })).toEqual({ talentCents: 40000, revenueCents: 4000, tripCents: 0 });
    // Strict (14 days, keeps 100%): 10 days out, nothing back.
    expect(money.cancelRefund(rec, 'client', '2027-01-20', { fullRefundDays: 14, lateKeepPct: 100, refundFee: false })).toEqual({ talentCents: 0, revenueCents: 0, tripCents: 0 });
    // Flexible (2 days): 10 days out, the talent share back in full.
    expect(money.cancelRefund(rec, 'client', '2027-01-20', { fullRefundDays: 2, lateKeepPct: 50, refundFee: false }).talentCents).toBe(40000);
  });
  it('a refund after the talent was paid takes their share back first', async () => {
    const { money, book, ready, advance, ok } = setup();
    await ready(); await book('4242424242424242'); money.jobDone('bk-1');
    await advance(RELEASE_HOURS * H);
    const p = money.paymentFor('booking', 'bk-1')!;
    await money.refund(p.id, { talentCents: 10000, revenueCents: 1000, tripCents: 0 }, 'partial, agreed');
    expect(p.status).toBe('partly_refunded');
    expect(money.payoutFor('bk-1')!.reversedCents).toBe(10000);
    expect(money.ledger.balance('payable:talent:p-1')).toBe(0);
    await expect(money.refund(p.id, { talentCents: 30001, revenueCents: 0, tripCents: 0 }, 'too much')).rejects.toThrow(/left to refund/);
    await ok();
  });
});

describe('chargebacks', () => {
  it('the fraud card is disputed 3 days later; the pay is held; won → paid', async () => {
    const { money, fake, book, ready, advance, ok } = setup();
    await ready(); await book('4000000000000259'); money.jobDone('bk-1');
    await advance(DISPUTE_AFTER_MS);
    const d = [...money.disputes.values()][0]!;
    expect(d).toMatchObject({ status: 'open', reason: 'fraudulent' });
    expect(money.payoutFor('bk-1')).toMatchObject({ status: 'on_hold', holdReason: 'dispute' });
    await ok();
    fake.decideDispute(d.providerRef, 'won'); await advance(1000);
    expect(d.status).toBe('won');
    expect(money.payoutFor('bk-1')!.status).toBe('paid');
    await ok();
  });
  it('lost: the team may keep the talent share to cover it', async () => {
    const { money, fake, book, ready, advance, ok } = setup();
    await ready(); await book('4000000000002685'); money.jobDone('bk-1');
    await advance(DISPUTE_AFTER_MS);
    const d = [...money.disputes.values()][0]!;
    expect(d.reason).toBe('product_not_received');
    expect(() => money.keepForLoss('bk-1')).toThrow();
    fake.decideDispute(d.providerRef, 'lost'); await advance(1000);
    money.keepForLoss('bk-1');
    expect(money.ledger.balance('expense:dispute_losses')).toBe(44000 - 40000);
    expect(money.ledger.balance('payable:talent:p-1')).toBe(0);
    await ok();
  });
  it('events handled once each and in any order', async () => {
    const { money, book } = setup();
    const p = await book('4242424242424242');
    const opened: ProviderEvent = { id: 'evt_1', type: 'dispute.opened', paymentRef: p.providerRef, disputeRef: 'dp_1', amountCents: 44000, reason: 'fraudulent', feeCents: 1500 };
    const closed: ProviderEvent = { id: 'evt_2', type: 'dispute.closed', disputeRef: 'dp_1', outcome: 'lost' };
    await money.handle([closed]);                 // early: ignored, not marked seen
    await money.handle([opened, opened, closed, closed]);
    expect([...money.disputes.values()]).toHaveLength(1);
    expect([...money.disputes.values()][0]!.status).toBe('lost');
    expect(money.ledger.balance('expense:dispute_losses')).toBe(44000);
    expect(money.ledger.total()).toBe(0);
  });
});

describe('plans', () => {
  it('monthly: on now, renews, a cancel stops it at the end of the paid month', async () => {
    const { money, advance, card, plans, ok } = setup();
    const { sub } = await money.subscribe({ accountId: 'acc-1', plan: 'passport', planName: 'Passport', priceCents: 1500, method: card('4242424242424242') });
    expect(sub!.status).toBe('active');
    await advance(31 * 24 * H);
    expect(money.ledger.balance('revenue:subscriptions')).toBe(-3000);
    money.cancelSubscription('acc-1', 'passport');
    await advance(31 * 24 * H);
    expect(sub!.status).toBe('ended');
    expect(plans).toEqual(['acc-1:passport:on', 'acc-1:passport:on', 'acc-1:passport:off']);
    await ok();
  });
  it('a declined first payment starts nothing', async () => {
    const { money, card, plans } = setup();
    const r = await money.subscribe({ accountId: 'acc-1', plan: 'business', planName: 'Business', priceCents: 4900, method: card('4000000000000002') });
    expect(r.sub).toBeNull(); expect(r.payment.status).toBe('failed'); expect(plans).toEqual([]);
  });
});

describe('test and live never meet', () => {
  it('refuses mixed setups', () => {
    expect(checkMoneyConfig({ environment: 'development', provider: 'fake' })).toEqual({ livemode: false });
    expect(() => checkMoneyConfig({ environment: 'production', provider: 'fake' })).toThrow(UnsafeConfig);
    expect(() => checkMoneyConfig({ environment: 'production', provider: 'stripe', secretKey: 'sk_test_abc', webhookSecret: 'whsec_x' })).toThrow(/test key/);
    expect(() => checkMoneyConfig({ environment: 'preview', provider: 'stripe', secretKey: 'rk_live_abc', webhookSecret: 'whsec_x' })).toThrow(/live key/);
    expect(() => checkMoneyConfig({ environment: 'production', provider: 'stripe', secretKey: 'sk_live_abc' })).toThrow(/webhook/);
    expect(checkMoneyConfig({ environment: 'production', provider: 'stripe', secretKey: 'rk_live_abc', webhookSecret: 'whsec_x' })).toEqual({ livemode: true });
    expect(checkMoneyConfig({ environment: 'preview', provider: 'stripe', secretKey: 'sk_test_abc', webhookSecret: 'whsec_x' })).toEqual({ livemode: false });
  });
});

describe('lesson packs: paid one lesson at a time', () => {
  // A pack of 4 lessons: $400 to the teacher, $40 our fee.
  it('each lesson done starts its own 72 h clock; the last one takes what is left', async () => {
    const { money, book, ready, advance, ok } = setup();
    await ready(); await book('4242424242424242');
    const one = money.partDone('bk-1', 10000, 'Lesson 1 of 4');
    expect(one).toMatchObject({ status: 'scheduled', amountCents: 10000, label: 'Lesson 1 of 4' });
    expect(money.payoutFor('bk-1')).toMatchObject({ status: 'waiting_for_job', amountCents: 30000 });
    await advance(RELEASE_HOURS * H + 1);
    expect(one.status).toBe('paid');
    money.partDone('bk-1', 10000, 'Lesson 2 of 4'); money.partDone('bk-1', 10000, 'Lesson 3 of 4');
    expect(() => money.partDone('bk-1', 10000, 'Lesson 4 of 4')).toThrow(/not less/);
    money.jobDone('bk-1'); // the last lesson
    await advance(RELEASE_HOURS * H + 1);
    const parts = money.payoutsFor('bk-1');
    expect(parts.map((p) => p.status)).toEqual(['paid', 'paid', 'paid', 'paid']);
    expect(parts.reduce((a, p) => a + p.amountCents, 0)).toBe(40000);
    expect(money.ledger.balance('payable:talent:p-1')).toBe(0);
    await ok();
  });
  it('the student cancels after 1 lesson, well before the next: the 3 unused come back with our fee on them', async () => {
    const { money, book, ok, now } = setup();
    const rec = await book('4242424242424242');
    money.partDone('bk-1', 10000, 'Lesson 1 of 4');
    const nextAt = new Date(now() + 5 * 24 * H).toISOString();
    const r = money.lessonCancelRefund(rec, 'client', { total: 4, done: 1, nextAt });
    expect(r).toEqual({ talentCents: 30000, revenueCents: 3000, tripCents: 0 });
    const out = await money.cancelBooking('bk-1', 'client', '2027-01-01', r);
    expect(out?.talentKeeps).toBe(10000);
    expect(money.payoutsFor('bk-1').map((p) => [p.status, p.amountCents])).toEqual([['cancelled', 0], ['scheduled', 10000]]);
    await ok();
  });
  it(`a student cancelling within ${LESSON_CANCEL_HOURS} h of the next lesson pays for that lesson; the teacher cancelling gives all back`, async () => {
    const { money, book, now } = setup();
    const rec = await book('4242424242424242');
    money.partDone('bk-1', 10000, 'Lesson 1 of 4');
    const soon = new Date(now() + 3 * H).toISOString();
    expect(money.lessonCancelRefund(rec, 'client', { total: 4, done: 1, nextAt: soon })).toEqual({ talentCents: 20000, revenueCents: 2000, tripCents: 0 });
    expect(money.lessonCancelRefund(rec, 'talent', { total: 4, done: 1, nextAt: soon })).toEqual({ talentCents: 30000, revenueCents: 3000, tripCents: 0 });
  });
  it('a refund after some lessons were paid out takes from what is unpaid first, then back from paid parts', async () => {
    const { money, book, ready, advance, ok } = setup();
    await ready(); const rec = await book('4242424242424242');
    money.partDone('bk-1', 10000, 'Lesson 1 of 4');
    await advance(RELEASE_HOURS * H + 1);
    await money.refund(rec.id, { talentCents: 35000, revenueCents: 0, tripCents: 0 }, 'test');
    const [waiting, paid] = money.payoutsFor('bk-1');
    expect(waiting).toMatchObject({ status: 'cancelled', amountCents: 0 });
    expect(paid).toMatchObject({ status: 'paid', reversedCents: 5000 });
    await ok();
  });
  it('a reported problem or a chargeback holds every unpaid lesson; release lets them go', async () => {
    const { money, book } = setup();
    await book('4242424242424242');
    money.partDone('bk-1', 10000, 'Lesson 1 of 4');
    money.reportProblem('bk-1');
    expect(money.payoutsFor('bk-1').map((p) => p.status)).toEqual(['on_hold', 'on_hold']);
    money.release('bk-1');
    expect(money.payoutsFor('bk-1').map((p) => p.status)).toEqual(['waiting_for_job', 'scheduled']);
  });
});

