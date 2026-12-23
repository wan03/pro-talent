// Money: payment mode, bank checks, problems, payouts, the money page, subscriptions and the team money tools.
import {
  SubscribeSchema, BankCheckSchema, BankSchema, ProblemSchema, ClockSchema, PayoutActionSchema, DisputeDecisionSchema, dollars,
  CANCEL_POLICIES, REFUND_FEE_ON_CLIENT_CANCEL, type AdminMoney, type MoneyPage, type PaymentsMode, type PayoutsPage, type Plan,
} from '@tt/contract';
import { LESSON_CANCEL_HOURS, RELEASE_HOURS, TEST_BANK, TEST_CARDS, type PayoutRec } from '@tt/payments';
import { nextId, type ProfileRec } from '../store.ts';
import { type App, type Ctx } from '../context.ts';
import { reqLang, tr, trText } from '../i18n.ts';

export function register(app: App, ctx: Ctx) {
  const { s, tables, clock, fake, money, fmtDay, body, needAccount, owned, featuredPending, applyFeatured, payView,
    payoutView, bookingFor, notify, sysMsg, myBooking, methodOf, moneyFail, paymentResult, confirmPaid, admins, needAdmin, seatsLeft } = ctx;
  app.get('/api/payments/mode', (c) => c.json({
    livemode: money.livemode, provider: money.providerName,
    testCards: money.livemode ? [] : Object.entries(TEST_CARDS).map(([number, t]) => ({ number, label: trText(reqLang(c), t.label), brand: t.brand })),
    testBank: money.livemode ? null : { ...TEST_BANK }, releaseHours: RELEASE_HOURS, cancelPolicies: Object.values(CANCEL_POLICIES), refundFeeOnClientCancel: REFUND_FEE_ON_CLIENT_CANCEL, lessonCancelHours: LESSON_CANCEL_HOURS,
  } satisfies PaymentsMode));

  // The payer's bank asked them to confirm (the fake processor's stand-in for 3-D Secure).
  app.post('/api/payments/:id/bank-check', async (c) => {
    const a = needAccount(c); if (!a) return c.json({ error: 'login_required' }, 401);
    const rec = money.store.payment(c.req.param('id') ?? '');
    if (!rec || rec.payerId !== a.id) return c.json({ error: 'not_found' }, 404);
    const b = await body(c, BankCheckSchema); if (b instanceof Response) return b;
    // Only take the money if the booking still wants it: it may have been cancelled, or its class filled up, while
    // the bank was asking. Then the check is declined and nothing is charged.
    if (rec.purpose === 'booking' && rec.status === 'needs_bank_check') {
      const bk = s.bookings.get(rec.refId);
      const cls = bk?.classId ? s.classes.find((x) => x.id === bk.classId) : undefined;
      const open = !!bk && bk.status === 'accepted' && (!cls || seatsLeft(cls) >= bk.quantity);
      if (!open) {
        await money.finishBankCheck(rec.id, false);
        return c.json({ error: 'booking_not_open', message: tr(reqLang(c), 'This booking was cancelled or its class filled up, so nothing was charged.'), booking: bk ? bookingFor(bk, 'requester') : null }, 409);
      }
    }
    await money.finishBankCheck(rec.id, b.approve);
    const extra: Record<string, unknown> = {};
    if (rec.purpose === 'booking') {
      const bk = s.bookings.get(rec.refId)!;
      if (rec.status === 'paid') confirmPaid(bk, a);
      extra.booking = bookingFor(bk, 'requester');
    } else if (rec.purpose === 'subscription') {
      money.activateAfterCheck(rec); extra.plans = [...a.plans];
    } else {
      const f = featuredPending.get(rec.id); featuredPending.delete(rec.id);
      if (f && rec.status === 'paid') extra.options = await applyFeatured(f.profileId, f.categoryId, f.weeks, rec);
    }
    return paymentResult(c, rec, extra);
  });

  app.post('/api/bookings/:id/problem', async (c) => {
    const m = myBooking(c, c.req.param('id') ?? '');
    if (!m) return c.json({ error: 'not_found' }, 404);
    if (m.role !== 'requester') return c.json({ error: 'not_allowed' }, 403);
    const b = await body(c, ProblemSchema); if (b instanceof Response) return b;
    try { money.reportProblem(m.b.id); } catch (e) { return moneyFail(c, e); }
    const prov = s.profiles.get(m.b.providerProfileId)!;
    sysMsg(m.b.threadId, (l) => tr(l, '{who} reported a problem. The payment is on hold while the team looks at it.', { who: m.a.displayName }));
    void tables.messages.add({ id: nextId(s, 'msg'), threadId: m.b.threadId, authorAccountId: m.a.id, body: b.note, kind: 'text', at: new Date().toISOString() });
    notify(prov.ownerAccountId, m.a.id, 'booking', (l) => tr(l, '{who} reported a problem with {day}. Your pay waits while the team looks.', { who: m.a.displayName, day: fmtDay(m.b.eventDate, l) }), `/bookings/${m.b.id}`);
    for (const x of admins()) notify(x.id, m.a.id, 'booking', (l) => tr(l, 'Problem reported on a booking with {pro}: "{note}"', { pro: prov.name, note: b.note.slice(0, 80) }), '/money');
    return c.json(bookingFor(m.b, 'requester'));
  });

  // Talent: getting paid.
  const payoutsPage = async (p: ProfileRec): Promise<PayoutsPage> => {
    const payee = await money.refreshPayee(p.id);
    const mine = money.store.payoutsForProfile(p.id).reverse();
    const sum = (st: PayoutRec['status']) => mine.filter((x) => x.status === st).reduce((a, x) => a + x.amountCents, 0);
    return {
      payee: payee ? { ready: payee.ready, bankLast4: payee.bankLast4 } : null,
      payouts: mine.map((po) => {
        const b = s.bookings.get(po.bookingId);
        return { ...payoutView(po), serviceTitle: s.services.find((x) => x.id === b?.serviceId)?.title ?? '', eventDate: b?.eventDate ?? '', clientName: s.accounts.get(b?.requesterAccountId ?? '')?.displayName ?? '' };
      }),
      totals: { waiting: sum('waiting_for_job'), scheduled: sum('scheduled'), onHold: sum('on_hold'), paid: sum('paid') },
    };
  };
  app.get('/api/me/profiles/:handle/payouts', async (c) => {
    const p = owned(c, c.req.param('handle')); if (p instanceof Response) return p;
    return c.json(await payoutsPage(p));
  });
  app.post('/api/me/profiles/:handle/payouts/bank', async (c) => {
    const p = owned(c, c.req.param('handle')); if (p instanceof Response) return p;
    const b = await body(c, BankSchema); if (b instanceof Response) return b;
    try {
      const payee = await money.startPayee(p.id, p.name);
      fake.addBank(payee.providerRef, b.routing, b.account);
    } catch (e) { return moneyFail(c, e); }
    await money.tick(); // anything already due goes out now
    return c.json(await payoutsPage(p));
  });

  // Client: what I paid, and my plans.
  app.get('/api/me/money', (c) => {
    const a = needAccount(c); if (!a) return c.json({ error: 'login_required' }, 401);
    const out: MoneyPage = {
      payments: money.store.paymentsByPayer(a.id).reverse().map((p) => ({ ...payView(p), failure: p.failure && trText(reqLang(c), p.failure) })),
      subscriptions: money.store.subscriptionsFor(a.id).filter((x) => x.status !== 'incomplete').map((x) => ({ plan: x.plan as Plan['code'], status: x.status, periodEnd: x.periodEnd, cancelAtPeriodEnd: x.cancelAtPeriodEnd, priceCents: x.priceCents, card: x.card })),
    };
    return c.json(out);
  });

  // Team: the money view, and test mode's clock.
  const adminMoney = async (): Promise<AdminMoney> => {
    const name = (id: string) => s.accounts.get(id)?.displayName ?? id;
    return {
      livemode: money.livemode, provider: money.providerName, clock: new Date(clock()).toISOString(), clockAheadHours: Math.round((s.clockMs ?? 0) / 3600000),
      reconcile: await money.reconcile(), balances: money.ledger.balances(),
      payments: money.store.recentPayments(100).map((p) => ({ ...payView(p), payerName: name(p.payerId), bookingId: p.purpose === 'booking' ? p.refId : null })),
      payouts: money.store.recentPayouts(100).map((po) => { const pr = s.profiles.get(po.profileId); return { ...payoutView(po), talentName: pr?.name ?? '', handle: pr?.handle ?? '' }; }),
      disputes: money.store.recentDisputes(100).map((d) => { const p = money.store.payment(d.paymentId)!; return { id: d.id, reason: d.reason, amountCents: d.amountCents, status: d.status, openedAt: d.openedAt, bookingId: p.purpose === 'booking' ? p.refId : null, payerName: name(p.payerId) }; }),
      entries: money.ledger.recent(60).map((e) => ({ id: e.id, at: e.at, memo: e.memo, lines: e.lines })),
      // Only talent who owe something now: their late cancellations not waived.
      lateFees: Object.entries(money.ledger.balances('receivable:talent:')).filter(([, v]) => v > 0).flatMap(([acct, owed]) => {
        const pid = acct.slice('receivable:talent:'.length); const pr = s.profiles.get(pid);
        return s.bookings.where('provider_profile_id', pid).filter((b) => b.lateCancelFee && !b.lateCancelFee.waived).map((b) => ({
          bookingId: b.id, talentName: pr?.name ?? '', handle: pr?.handle ?? '', eventDate: b.eventDate, cents: b.lateCancelFee!.cents, owedNowCents: owed, at: b.lateCancelFee!.at,
        }));
      }).sort((x, y) => y.at.localeCompare(x.at)),
    };
  };
  /** The team waives a late-cancel fee: what is still owed of it is forgiven, and the talent is told. */
  app.post('/api/admin/money/late-fees/:bookingId/waive', async (c) => {
    const a = needAdmin(c); if (a instanceof Response) return a;
    const b = s.bookings.get(c.req.param('bookingId'));
    if (!b?.lateCancelFee || b.lateCancelFee.waived) return c.json({ error: 'not_found' }, 404);
    const rec = money.paymentFor('booking', b.id); if (!rec) return c.json({ error: 'not_found' }, 404);
    const n = money.waiveLateCancel(b.providerProfileId, rec.id, b.lateCancelFee.cents);
    if (!n) return c.json({ error: 'already_taken', message: tr(reqLang(c), 'This fee was already taken from a payout. To give it back, pay it to them another way.') }, 409);
    b.lateCancelFee.waived = true;
    const pr = s.profiles.get(b.providerProfileId)!;
    notify(pr.ownerAccountId, null, 'booking', (l) => tr(l, 'The team waived the {fee} late-cancel fee.', { fee: dollars(n) }), `/bookings/${b.id}`);
    return c.json(await adminMoney());
  });
  app.get('/api/admin/money', async (c) => {
    const a = needAdmin(c); if (a instanceof Response) return a;
    return c.json(await adminMoney());
  });
  if (__TT_DEMO__ && ctx.demo) app.post('/api/admin/money/clock', async (c) => {
    const a = needAdmin(c); if (a instanceof Response) return a;
    if (money.livemode) return c.json({ error: 'live' }, 409);
    const b = await body(c, ClockSchema); if (b instanceof Response) return b;
    s.clockMs = (s.clockMs ?? 0) + b.hours * 3600000;
    await money.tick(fake.due());
    return c.json(await adminMoney());
  });
  app.post('/api/admin/money/payouts/:bookingId', async (c) => {
    const a = needAdmin(c); if (a instanceof Response) return a;
    const b = await body(c, PayoutActionSchema); if (b instanceof Response) return b;
    const id = c.req.param('bookingId'); const bk = s.bookings.get(id);
    try {
      if (b.action === 'release') money.release(id);
      else if (b.action === 'keep') money.keepForLoss(id);
      else {
        const rec = money.paymentFor('booking', id); if (!rec) return c.json({ error: 'not_found' }, 404);
        const all = money.remaining(rec);
        const allCents = all.talentCents + all.revenueCents + all.tripCents;
        if (b.refundCents && b.refundCents > allCents) return c.json({ error: 'too_much', message: tr(reqLang(c), 'Only {amount} is left to refund.', { amount: dollars(allCents) }) }, 400);
        // Part of it: our fee and the trip fee come back in the same share as the whole, the rest from the talent's pay.
        const left = !b.refundCents || b.refundCents === allCents ? all : (() => {
          const share = b.refundCents! / allCents;
          const revenueCents = Math.round(all.revenueCents * share), tripCents = Math.round(all.tripCents * share);
          return { revenueCents, tripCents, talentCents: b.refundCents! - revenueCents - tripCents };
        })();
        await money.refund(rec.id, left, b.refundCents && b.refundCents < allCents ? 'the team refunded part to the client' : 'the team refunded the client');
        if (bk) {
          const amount = dollars(left.talentCents + left.revenueCents + left.tripCents);
          sysMsg(bk.threadId, (l) => tr(l, 'The team refunded {amount} to the client.', { amount }));
          const prov = s.profiles.get(bk.providerProfileId);
          notify(bk.requesterAccountId, a.id, 'booking', (l) => tr(l, 'You were refunded {amount} for {day}', { amount, day: fmtDay(bk.eventDate, l) }), `/bookings/${id}`);
          notify(prov?.ownerAccountId, a.id, 'booking', (l) => tr(l, 'The team refunded the client for {day}', { day: fmtDay(bk.eventDate, l) }), `/bookings/${id}`);
        }
      }
    } catch (e) { return moneyFail(c, e); }
    if (b.action === 'release' && bk) sysMsg(bk.threadId, (l) => tr(l, 'The team released the payment to the talent.'));
    await money.tick(fake.due());
    return c.json(await adminMoney());
  });
  app.post('/api/admin/money/disputes/:id', async (c) => {
    const a = needAdmin(c); if (a instanceof Response) return a;
    const b = await body(c, DisputeDecisionSchema); if (b instanceof Response) return b;
    const d = money.store.dispute(c.req.param('id') ?? ''); if (!d) return c.json({ error: 'not_found' }, 404);
    try { fake.decideDispute(d.providerRef, b.outcome); } catch (e) { return moneyFail(c, e); }
    await money.tick(fake.due());
    return c.json(await adminMoney());
  });

  // ---------- subscriptions (simulated) ----------
  app.post('/api/subscriptions', async (c) => {
    const a = needAccount(c); if (!a) return c.json({ error: 'login_required' }, 401);
    const b = await body(c, SubscribeSchema); if (b instanceof Response) return b;
    const plan = s.plans.find((x) => x.code === b.plan)!;
    const method = methodOf(b, reqLang(c)); if (method instanceof Response) return method;
    try {
      const r = await money.subscribe({ accountId: a.id, plan: plan.code, planName: plan.name, priceCents: plan.priceCents, method });
      return paymentResult(c, r.payment, { plans: [...a.plans] });
    } catch (e) { return moneyFail(c, e); }
  });
  /** Cancel: a paid plan stays on until its month ends. Demo plans (never paid) stop now. */
  app.delete('/api/subscriptions/:plan', (c) => {
    const a = needAccount(c); if (!a) return c.json({ error: 'login_required' }, 401);
    const sub = money.cancelSubscription(a.id, c.req.param('plan'));
    if (!sub) a.plans.delete(c.req.param('plan') as Plan['code']);
    return c.json({ plans: [...a.plans], endsOn: sub?.periodEnd ?? null });
  });
}
