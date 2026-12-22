// Bookings: pricing, requests, quotes, the status steps, cancellation, paying, reviews, lessons and classes.
import { type Context } from 'hono';
import {
  BookingRequestSchema, QuoteSchema, ReviewSchema, distanceMi, priceBooking, type Point, type TravelOffer,
  PaySchema, dollars, ClassNewSchema, NextLessonSchema, type LessonClassMine, type LessonProgress, REFUND_FEE_ON_CLIENT_CANCEL,
  CancelRequestSchema, CANCEL_ANSWER_HOURS, CANCEL_TERMS_VERSION,
} from '@tt/contract';
import { MoneyError, RELEASE_HOURS, type CancelRule, type PaymentRec, type Split } from '@tt/payments';
import type { z } from 'zod';
import { addReview, blockedBetween, busyId, nextId, type Account, type BookingRec, type ClassRec, type ProfileRec } from '../store.ts';
import { type App, type Ctx, type Env } from '../context.ts';

export function register(app: App, ctx: Ctx) {
  const { s, tables, money, clock, viewerAccount, viewerPoint, hasPassport, cityCenter, accessOf, today, dealLive, fmtDay, card,
    byHandle, body, needAccount, owned, isBusy, termsOf, bookingOut, bookingFor, notify, sysMsg, myBooking, methodOf, moneyFail,
    paymentResult, confirmPaid, seatHolders, seatsLeft, classOut } = ctx;
  // ---------- pricing and bookings ----------
  const tripFor = (p: ProfileRec, eventPoint: Point): TravelOffer | null => {
    const d = distanceMi(p.point, eventPoint);
    if (d < 150) return null; // drive, not fly
    const flight = Math.round(120 + d * 0.12) * 100;
    const dest = [...s.cities].sort((a, b) => distanceMi(a.center, eventPoint) - distanceMi(b.center, eventPoint))[0]!;
    return { originCityId: p.cityId, destCityId: dest.id, flightCents: flight, hotelCents: 16000, nights: 1, provider: 'concourse', cutCents: 0 };
  };

  const priceFor = (c: Context<{ Bindings: Env }>, b: z.infer<typeof BookingRequestSchema>, requester: Account | null) => {
    const p = byHandle(b.providerHandle);
    if (!p) return { error: 'provider_not_found' as const };
    if (accessOf(c, p).access !== 'local') return { error: 'outside_radius' as const };
    const svc = s.services.find((x) => x.id === b.serviceId && x.profileId === p.id);
    if (!svc) return { error: 'service_not_found' as const };
    const cls = b.classId ? s.classes.find((x) => x.id === b.classId && x.profileId === p.id && x.serviceId === svc.id) : undefined;
    if (b.classId && (!cls || cls.status !== 'open' || cls.date < today())) return { error: 'class_not_found' as const };
    const pkg = cls ? svc.packages.find((x) => x.id === cls.packageId) : b.packageId ? svc.packages.find((x) => x.id === b.packageId) : undefined;
    if ((b.packageId || cls) && !pkg) return { error: 'package_not_found' as const };
    // Group classes are booked as a seat in a dated class, never as an open request.
    if (pkg?.lesson?.type === 'group' && !cls) return { error: 'class_required' as const };
    const lesson = svc.kind === 'lesson';
    const venue = b.venueId ? s.venues.find((v) => v.id === b.venueId) : undefined;
    const eventPoint = b.eventPoint ?? (venue ? (s.areas.find((a) => a.id === venue.areaId)?.center ?? cityCenter(venue.cityId)) : viewerPoint(c).point);
    const dist = distanceMi(p.point, eventPoint);
    // Lessons have no travel fee, gear or trip: where they happen is in the lesson's own terms.
    const choice = lesson ? 'none' : b.travelChoice ?? (dist > p.travel.freeRadiusMi ? p.travel.travelMode : 'none');
    const rentals = (lesson ? [] : b.rentalItemIds ?? []).map((id) => s.rentals.find((r) => r.id === id)).filter((r) => !!r).map((item) => ({ item, days: b.rentalDays ?? 1 }));
    const deal = b.dealId ? s.deals.find((d) => d.id === b.dealId && d.profileId === p.id) : undefined;
    // A deal that has ended, hasn't started, or belongs to another service is refused, not silently dropped.
    if (b.dealId && (!deal || !dealLive(deal) || (deal.serviceId && deal.serviceId !== svc.id))) return { error: 'deal_unavailable' as const };
    const trip = !lesson && b.bookTrip && choice === 'client_covers' ? tripFor(p, eventPoint) : null;
    // A pack is one lesson booking; only class seats can be more than one (bringing a friend).
    const quantity = lesson && !cls ? 1 : b.quantity;
    const price = pkg ? priceBooking({
      pkg, quantity, travel: { policy: p.travel, distanceMi: dist, choice }, rentals, deal,
      requesterIsMember: hasPassport(requester), trip: trip ?? undefined,
    }) : null;
    return { p, svc, pkg, price, trip, choice, dist, cls, lesson, quantity: quantity ?? 1 };
  };

  app.post('/api/bookings/preview', async (c) => {
    const b = await body(c, BookingRequestSchema); if (b instanceof Response) return b;
    const r = priceFor(c, b, viewerAccount(c));
    if ('error' in r) return c.json({ error: r.error }, r.error === 'outside_radius' ? 403 : r.error === 'class_required' || r.error === 'deal_unavailable' ? 400 : 404);
    const left = r.cls ? seatsLeft(r.cls) : null;
    const me = viewerAccount(c);
    return c.json({ price: r.price, travelChoice: r.choice, distanceMi: Math.round(r.dist), trip: r.trip, requestKind: r.pkg ? 'package' : 'quote', dateBusy: r.cls ? false : isBusy(r.p.id, b.eventDate), seatsLeft: left,
      inClass: r.cls && me ? s.bookings.where('class_id', r.cls.id).find((x) => x.requesterAccountId === me.id && ['accepted', 'confirmed'].includes(x.status))?.id ?? null : null });
  });
  /** The rule a paid gig is settled by: the terms it was paid under (older bookings: the pro's current preset). */
  const ruleOf = (b: BookingRec): CancelRule => { const t = b.cancelTerms ?? termsOf(s.profiles.get(b.providerProfileId)!); return { fullRefundDays: t.fullRefundDays, lateKeepPct: t.lateKeepPct, refundFee: REFUND_FEE_ON_CLIENT_CANCEL }; };

  app.post('/api/bookings', async (c) => {
    const a = needAccount(c); if (!a) return c.json({ error: 'login_required' }, 401);
    const b = await body(c, BookingRequestSchema); if (b instanceof Response) return b;
    const limited = await ctx.accountLimited(c, a, 'booking'); if (limited) return limited;
    const r = priceFor(c, b, a);
    if ('error' in r) return c.json({ error: r.error }, r.error === 'outside_radius' ? 403 : r.error === 'class_required' || r.error === 'deal_unavailable' ? 400 : 404);
    if (r.p.ownerAccountId === a.id) return c.json({ error: 'own_profile' }, 400);
    if (blockedBetween(s, a.id, r.p.ownerAccountId)) return c.json({ error: 'blocked' }, 403);
    if (r.cls) {
      if (activeSeat(r.cls.id, a.id)) return c.json({ error: 'already_in_class' }, 409);
      if (seatsLeft(r.cls) < r.quantity) return c.json({ error: 'class_full' }, 409);
    } else if (isBusy(r.p.id, b.eventDate)) return c.json({ error: 'date_busy' }, 409);
    if (!r.pkg && r.svc.pricingMode === 'packages') return c.json({ error: 'package_required' }, 400);
    if (r.pkg && r.svc.pricingMode === 'quote') return c.json({ error: 'quote_only' }, 400);
    const id = nextId(s, 'bk');
    const existing = s.threads.where('profile_id', r.p.id).find((t) => t.participantIds.includes(a.id) && !t.bookingId);
    const thread = existing ?? { id: nextId(s, 'th'), profileId: r.p.id, participantIds: [a.id, r.p.ownerAccountId], bookingId: null };
    thread.bookingId = id;
    s.threads.set(thread.id, thread);
    const day = r.cls ? r.cls.date : b.eventDate;
    const start = r.cls ? r.cls.startTime : b.startTime ?? null;
    const lessons: LessonProgress | null = r.lesson && r.pkg?.lesson ? { total: r.pkg.lesson.count, done: 0, next: { date: day, startTime: start } } : null;
    const rec: BookingRec = {
      // A class seat needs no accept: the class is already set, so it goes straight to paying.
      id, status: r.cls ? 'accepted' : 'requested', requesterAccountId: a.id, providerProfileId: r.p.id, serviceId: r.svc.id, packageId: r.pkg?.id ?? null,
      requestKind: r.pkg ? 'package' : 'quote', quantity: r.quantity, eventDate: day, startTime: start, hours: b.hours ?? null,
      venueId: r.lesson ? null : b.venueId ?? null, address: r.cls ? r.cls.place : b.address ?? null, notes: b.notes ?? null, price: r.price, threadId: thread.id,
      createdAt: new Date().toISOString(), seed: false, trip: r.trip,
      ...(r.lesson ? { kind: 'lesson' as const, lessons, classId: r.cls?.id ?? null } : {}),
    };
    s.bookings.set(id, rec);
    if (r.cls) {
      sysMsg(thread.id, `Seat${r.quantity > 1 ? `s (${r.quantity})` : ''} in ${r.pkg!.name} on ${fmtDay(day)}. Pay to hold ${r.quantity > 1 ? 'them' : 'it'}.`);
    } else {
      sysMsg(thread.id, r.pkg ? `${r.lesson ? 'Lesson' : 'Booking'} requested: ${r.pkg.name}, ${r.lesson ? 'starting ' : ''}${fmtDay(b.eventDate)}` : `Quote requested for ${fmtDay(b.eventDate)}`);
      notify(r.p.ownerAccountId, a.id, 'booking', r.pkg ? `${a.displayName} asked to book ${r.pkg.name} on ${fmtDay(b.eventDate)}` : `${a.displayName} asked ${r.p.name} for a quote for ${fmtDay(b.eventDate)}`, `/bookings/${id}`);
    }
    if (b.notes) void tables.messages.add({ id: nextId(s, 'msg'), threadId: thread.id, authorAccountId: a.id, body: b.notes, kind: 'text', at: new Date().toISOString() });
    return c.json(bookingOut(rec), 201);
  });
  app.get('/api/bookings', (c) => {
    const a = needAccount(c); if (!a) return c.json({ error: 'login_required' }, 401);
    const pids = [...s.profiles.values()].filter((p) => p.ownerAccountId === a.id).map((p) => p.id);
    const mine = [...new Map([...s.bookings.where('requester_account_id', a.id), ...pids.flatMap((pid) => s.bookings.where('provider_profile_id', pid))].map((b) => [b.id, b])).values()];
    return c.json(mine.sort((x, y) => y.createdAt.localeCompare(x.createdAt)).map((b) => bookingFor(b, b.requesterAccountId === a.id ? 'requester' : 'provider')));
  });
  app.get('/api/bookings/:id', (c) => { const m = myBooking(c, c.req.param('id') ?? ''); return m ? c.json(bookingFor(m.b, m.role)) : c.json({ error: 'not_found' }, 404); });

  const transition = (from: BookingRec['status'][], to: BookingRec['status'], who: 'requester' | 'provider', note: string) => (c: Context) => {
    const m = myBooking(c, c.req.param('id') ?? '');
    if (!m) return c.json({ error: 'not_found' }, 404);
    if (m.role !== who) return c.json({ error: 'not_allowed' }, 403);
    if (!from.includes(m.b.status)) return c.json({ error: 'bad_state', status: m.b.status }, 409);
    if (to === 'accepted' && !m.b.price) return c.json({ error: 'needs_quote' }, 409);
    m.b.status = to;
    sysMsg(m.b.threadId, note);
    const prov = s.profiles.get(m.b.providerProfileId)!;
    const other = who === 'provider' ? m.b.requesterAccountId : prov.ownerAccountId;
    const by = who === 'provider' ? prov.name : m.a.displayName;
    const what: Record<string, string> = {
      accepted: `${by} accepted your booking for ${fmtDay(m.b.eventDate)}. Pay to lock the date.`,
      declined: `${by} can't take your booking for ${fmtDay(m.b.eventDate)}`,
      confirmed: `${by} confirmed the booking for ${fmtDay(m.b.eventDate)}`,
      completed: `${by} marked the booking done. They're paid in ${RELEASE_HOURS} hours unless you report a problem. How did it go?`,
      cancelled: `${by} cancelled the booking for ${fmtDay(m.b.eventDate)}`,
    };
    notify(other, m.a.id, 'booking', what[to] ?? note, `/bookings/${m.b.id}`);
    return c.json(bookingFor(m.b, m.role));
  };
  app.post('/api/bookings/:id/accept', transition(['requested'], 'accepted', 'provider', 'Booking accepted'));
  const declineStep = transition(['requested', 'quoted'], 'declined', 'provider', 'Booking declined');
  app.post('/api/bookings/:id/decline', async (c) => {
    const res = await declineStep(c);
    const j = await c.req.json().catch(() => ({})) as { markBusy?: boolean };
    const bk = s.bookings.get(c.req.param('id'));
    if (res.status === 200 && j.markBusy && bk ) s.busy.set(busyId(bk.providerProfileId, bk.eventDate), { profileId: bk.providerProfileId, date: bk.eventDate });
    return res;
  });
  app.post('/api/bookings/:id/accept-quote', transition(['quoted'], 'accepted', 'requester', 'Quote accepted'));
  const completeStep = transition(['confirmed'], 'completed', 'provider', `Marked as done. The talent is paid in ${RELEASE_HOURS} hours unless the client reports a problem.`);
  app.post('/api/bookings/:id/complete', async (c) => {
    const m = myBooking(c, c.req.param('id') ?? '');
    if (m?.b.lessons && m.role === 'provider') {
      if (m.b.status !== 'confirmed') return c.json({ error: 'bad_state', status: m.b.status }, 409);
      const r = lessonDone(m.b, m.a); if (r) return c.json({ error: r.code, message: r.message }, 409);
      return c.json(bookingFor(m.b, 'provider'));
    }
    const res = await completeStep(c);
    if (res.status === 200) { money.jobDone(c.req.param('id')); return c.json(bookingFor(s.bookings.get(c.req.param('id'))!, 'provider')); }
    return res;
  });
  const cancelStep = transition(['requested', 'quoted', 'accepted'], 'cancelled', 'requester', 'Cancelled');
  app.post('/api/bookings/:id/cancel', async (c) => {
    const m = myBooking(c, c.req.param('id') ?? '');
    if (!m) return c.json({ error: 'not_found' }, 404);
    if (m.b.status !== 'confirmed') return cancelStep(c);
    // Paid: either side may cancel; the money goes back by the cancellation rule.
    const by = m.role === 'provider' ? 'talent' : 'client';
    const rec0 = money.paymentFor('booking', m.b.id);
    const r = await money.cancelBooking(m.b.id, by, m.b.eventDate, m.b.lessons && rec0 ? lessonSplit(m.b, rec0, by) : ruleOf(m.b));
    m.b.status = 'cancelled';
    Object.assign(m.b, { cancelledBy: by, cancelledAt: new Date(clock()).toISOString(), cancelRequest: null });
    const back = r ? r.refund.talentCents + r.refund.revenueCents + r.refund.tripCents : 0;
    const prov = s.profiles.get(m.b.providerProfileId)!;
    sysMsg(m.b.threadId, `Cancelled by ${by === 'talent' ? prov.name : m.a.displayName}. ${dollars(back)} back to the client${r?.talentKeeps ? `; ${prov.name} keeps ${dollars(r.talentKeeps)}` : ''}.`);
    const other = m.role === 'provider' ? m.b.requesterAccountId : prov.ownerAccountId;
    notify(other, m.a.id, 'booking', `${by === 'talent' ? prov.name : m.a.displayName} cancelled the booking for ${fmtDay(m.b.eventDate)}. ${dollars(back)} goes back to the client.`, `/bookings/${m.b.id}`);
    return c.json(bookingFor(m.b, m.role));
  });
  /** What cancelling now would give back, before anyone presses the button. */
  app.get('/api/bookings/:id/cancel-preview', (c) => {
    const m = myBooking(c, c.req.param('id') ?? '');
    if (!m) return c.json({ error: 'not_found' }, 404);
    const rec = money.paymentFor('booking', m.b.id);
    if (!rec || (rec.status !== 'paid' && rec.status !== 'partly_refunded')) return c.json({ refundCents: 0, talentKeepsCents: 0, paid: false });
    const by = m.role === 'provider' ? 'talent' : 'client';
    const r = m.b.lessons ? lessonSplit(m.b, rec, by) : money.cancelRefund(rec, by, m.b.eventDate, ruleOf(m.b));
    const back = r.talentCents + r.revenueCents + r.tripCents;
    const late = !!m.b.lessons && by === 'client' && r.talentCents < money.payoutsFor(m.b.id).filter((x) => x.status === 'waiting_for_job').reduce((a, x) => a + x.amountCents, 0);
    return c.json({ refundCents: back, talentKeepsCents: rec.split.talentCents - rec.refunded.talentCents - r.talentCents, paid: true, lessons: m.b.lessons ?? null, lateLesson: late });
  });
  // ---------- asking to cancel on other terms (paid gigs) ----------
  // Either side may propose how much of the pro's price goes back; the other has CANCEL_ANSWER_HOURS to say yes or
  // no, and no answer counts as yes. The trip fee always goes back; our fee follows the usual rule (kept when the
  // client asked, back when the pro asked). A pro who asks counts as a pro cancellation.
  const left = (rec: PaymentRec) => money.remaining(rec);
  const agreedSplit = (rec: PaymentRec, by: 'client' | 'talent', refundCents: number): Split => {
    const l = left(rec);
    return { talentCents: Math.min(refundCents, l.talentCents), tripCents: l.tripCents, revenueCents: by === 'talent' || REFUND_FEE_ON_CLIENT_CANCEL ? l.revenueCents : 0 };
  };
  // Only before the event day: afterwards the client reports a problem instead (otherwise a pro who simply hasn't
  // marked the job done yet would refund everything by not answering).
  const dayNow = () => new Date(clock()).toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
  const canAsk = (b: BookingRec) => b.status === 'confirmed' && !b.lessons && !b.classId && b.eventDate > dayNow();
  const settleRequest = async (b: BookingRec, how: 'accepted' | 'no_answer') => {
    const req = b.cancelRequest!; const rec = money.paymentFor('booking', b.id);
    const r = rec ? await money.cancelBooking(b.id, req.by, b.eventDate, agreedSplit(rec, req.by, req.refundCents)) : null;
    Object.assign(b, { status: 'cancelled', cancelledBy: req.by, cancelAgreed: true, cancelledAt: new Date(clock()).toISOString(), cancelRequest: null });
    const back = r ? r.refund.talentCents + r.refund.revenueCents + r.refund.tripCents : 0;
    const prov = s.profiles.get(b.providerProfileId)!;
    const why = how === 'no_answer' ? `No answer in ${CANCEL_ANSWER_HOURS} hours, so the request went through.` : 'The cancellation was agreed.';
    sysMsg(b.threadId, `${why} ${dollars(back)} back to the client${r?.talentKeeps ? `; ${prov.name} keeps ${dollars(r.talentKeeps)}` : ''}.`);
    for (const who of [b.requesterAccountId, prov.ownerAccountId]) notify(who, null, 'booking', `Booking for ${fmtDay(b.eventDate)} cancelled. ${why} ${dollars(back)} goes back to the client.`, `/bookings/${b.id}`);
  };
  ctx.ticks.push(async () => {
    const now = new Date(clock()).toISOString();
    for (const b of s.bookings.upTo('cancel_answer_by', now)) if (b.cancelRequest && b.status === 'confirmed' && b.cancelRequest.answerBy <= now) await settleRequest(b, 'no_answer');
  });
  app.post('/api/bookings/:id/cancel-request', async (c) => {
    const m = myBooking(c, c.req.param('id') ?? ''); if (!m) return c.json({ error: 'not_found' }, 404);
    if (m.b.status === 'confirmed' && m.b.eventDate <= dayNow()) return c.json({ error: 'event_day_passed', message: 'The day of the event has come. If something went wrong, report a problem instead.' }, 409);
    if (!canAsk(m.b)) return c.json({ error: 'bad_state', message: 'Only a paid gig can be cancelled on other terms.' }, 409);
    if (m.b.cancelRequest) return c.json({ error: 'request_open', message: 'A request to cancel is already waiting for an answer.' }, 409);
    const b = await body(c, CancelRequestSchema); if (b instanceof Response) return b;
    const rec = money.paymentFor('booking', m.b.id); if (!rec) return c.json({ error: 'bad_state' }, 409);
    if (b.refundCents > left(rec).talentCents) return c.json({ error: 'too_much', message: `At most ${dollars(left(rec).talentCents)} of the price can go back.` }, 400);
    const by = m.role === 'provider' ? 'talent' : 'client';
    const at = new Date(clock());
    m.b.cancelRequest = { by, refundCents: b.refundCents, reason: b.reason, at: at.toISOString(), answerBy: new Date(at.getTime() + CANCEL_ANSWER_HOURS * 3600e3).toISOString() };
    const prov = s.profiles.get(m.b.providerProfileId)!;
    const who = by === 'talent' ? prov.name : m.a.displayName;
    sysMsg(m.b.threadId, `${who} asked to cancel: ${dollars(b.refundCents)} of the price back to the client. "${b.reason}"`);
    notify(by === 'talent' ? m.b.requesterAccountId : prov.ownerAccountId, m.a.id, 'booking', `${who} asked to cancel ${fmtDay(m.b.eventDate)}, with ${dollars(b.refundCents)} of the price back. Answer within ${CANCEL_ANSWER_HOURS} hours; no answer counts as yes.`, `/bookings/${m.b.id}`);
    return c.json(bookingFor(m.b, m.role));
  });
  const answer = (verb: 'accept' | 'decline' | 'withdraw') => app.post(`/api/bookings/:id/cancel-request/${verb}`, async (c) => {
    const m = myBooking(c, c.req.param('id') ?? ''); if (!m) return c.json({ error: 'not_found' }, 404);
    const req = m.b.cancelRequest; if (!req || m.b.status !== 'confirmed') return c.json({ error: 'no_request' }, 409);
    const mine = (m.role === 'provider' ? 'talent' : 'client') === req.by;
    if (verb === 'withdraw' ? !mine : mine) return c.json({ error: 'not_allowed' }, 403);
    const prov = s.profiles.get(m.b.providerProfileId)!;
    if (verb === 'accept') { await settleRequest(m.b, 'accepted'); return c.json(bookingFor(m.b, m.role)); }
    m.b.cancelRequest = null;
    const who = m.role === 'provider' ? prov.name : m.a.displayName;
    const text = verb === 'decline' ? `${who} said no to cancelling. The booking stands.` : `${who} took back the request to cancel. The booking stands.`;
    sysMsg(m.b.threadId, text);
    notify(m.role === 'provider' ? m.b.requesterAccountId : prov.ownerAccountId, m.a.id, 'booking', `${text} (${fmtDay(m.b.eventDate)})`, `/bookings/${m.b.id}`);
    return c.json(bookingFor(m.b, m.role));
  });
  answer('accept'); answer('decline'); answer('withdraw');

  app.post('/api/bookings/:id/pay', async (c) => {
    const m = myBooking(c, c.req.param('id') ?? '');
    if (!m) return c.json({ error: 'not_found' }, 404);
    if (m.role !== 'requester') return c.json({ error: 'not_allowed' }, 403);
    if (m.b.status !== 'accepted') return c.json({ error: 'bad_state', status: m.b.status }, 409);
    if (!m.b.price) return c.json({ error: 'needs_quote' }, 409);
    const cls = m.b.classId ? s.classes.find((x) => x.id === m.b.classId) : undefined;
    if (cls && (cls.status !== 'open' || seatsLeft(cls) < m.b.quantity)) return c.json({ error: cls.status === 'open' ? 'class_full' : 'class_closed' }, 409);
    const b = await body(c, PaySchema); if (b instanceof Response) return b;
    if (b.agreeTerms !== true) return c.json({ error: 'terms_not_agreed', message: 'Tick the box to agree to the cancellation terms before paying.' }, 400);
    const method = methodOf(b); if (method instanceof Response) return method;
    const prov = s.profiles.get(m.b.providerProfileId)!;
    m.b.termsAgreed = { at: new Date().toISOString(), version: CANCEL_TERMS_VERSION };
    const svc = s.services.find((x) => x.id === m.b.serviceId);
    // The booking keeps the cancellation terms the client saw when paying, whatever the pro picks later.
    if (svc?.kind !== 'lesson') m.b.cancelTerms = termsOf(prov);
    let rec: PaymentRec;
    try {
      rec = await money.charge({
        purpose: 'booking', refId: m.b.id, payerId: m.a.id, payeeProfileId: prov.id, method, revenueAccount: 'revenue:service_fee',
        split: { talentCents: m.b.price.providerCents, revenueCents: m.b.price.platformFeeCents, tripCents: m.b.price.tripCents },
        description: `${svc?.title ?? 'Booking'} with ${prov.name}, ${fmtDay(m.b.eventDate)}`,
      });
    } catch (e) { return moneyFail(c, e); }
    if (rec.status === 'paid') confirmPaid(m.b, m.a);
    return paymentResult(c, rec, { booking: bookingFor(m.b, 'requester') });
  });
  app.post('/api/bookings/:id/quote', async (c) => {
    const m = myBooking(c, c.req.param('id') ?? '');
    if (!m) return c.json({ error: 'not_found' }, 404);
    if (m.role !== 'provider') return c.json({ error: 'not_allowed' }, 403);
    if (m.b.status !== 'requested' || m.b.requestKind !== 'quote') return c.json({ error: 'bad_state' }, 409);
    const q = await body(c, QuoteSchema); if (q instanceof Response) return q;
    const p = s.profiles.get(m.b.providerProfileId)!;
    m.b.price = priceBooking({ quoteCents: q.amountCents });
    m.b.status = 'quoted';
    sysMsg(m.b.threadId, `Quote sent: $${(q.amountCents / 100).toFixed(0)}`);
    notify(m.b.requesterAccountId, m.a.id, 'booking', `${p.name} sent a quote: $${(q.amountCents / 100).toFixed(0)} for ${fmtDay(m.b.eventDate)}`, `/bookings/${m.b.id}`);
    if (q.message) void tables.messages.add({ id: nextId(s, 'msg'), threadId: m.b.threadId, authorAccountId: p.ownerAccountId, body: q.message, kind: 'text', at: new Date().toISOString() });
    return c.json(bookingOut(m.b));
  });
  app.post('/api/bookings/:id/review', async (c) => {
    const m = myBooking(c, c.req.param('id') ?? '');
    if (!m) return c.json({ error: 'not_found' }, 404);
    if (m.role !== 'requester') return c.json({ error: 'not_allowed' }, 403);
    if (m.b.status !== 'completed') return c.json({ error: 'not_completed' }, 409);
    if (s.reviews.where('booking_id', m.b.id).length) return c.json({ error: 'already_reviewed' }, 409);
    const r = await body(c, ReviewSchema); if (r instanceof Response) return r;
    const rev = { id: nextId(s, 'rv'), bookingId: m.b.id, profileId: m.b.providerProfileId, authorName: m.a.displayName, stars: r.stars as 1 | 2 | 3 | 4 | 5, body: r.body, createdAt: new Date().toISOString(), serviceTitle: s.services.find((x) => x.id === m.b.serviceId)?.title ?? '' };
    addReview(s, rev);
    { const pr = s.profiles.get(m.b.providerProfileId); notify(pr?.ownerAccountId, m.a.id, 'review', `${m.a.displayName} left you a ${r.stars}-star review`, `/p/${pr?.handle}`); }
    return c.json(rev, 201);
  });

  // ---------- lessons ----------
  // A pack pays the teacher one lesson at a time; a group class is a dated session whose seats are bookings.
  /** Tampa wall-clock time as an instant (Eastern standard time; the real backend uses the zone database). */
  const tampaAt = (d: string, t: string | null) => new Date(`${d}T${t ?? '12:00'}:00-05:00`).toISOString();
  const activeSeat = (classId: string, accountId: string) => seatHolders(classId, ['accepted', 'confirmed']).some((b) => b.requesterAccountId === accountId);
  const classMine = (x: ClassRec): LessonClassMine => ({
    ...classOut(x),
    students: seatHolders(x.id, ['accepted', 'confirmed', 'completed']).map((b) => ({ bookingId: b.id, name: `${s.accounts.get(b.requesterAccountId)?.displayName ?? 'Someone'}${b.quantity > 1 ? ` (+${b.quantity - 1})` : ''}`, paid: b.status !== 'accepted' })),
  });
  const lessonSplit = (b: BookingRec, rec: PaymentRec, by: 'client' | 'talent') => {
    const L = b.lessons!;
    return money.lessonCancelRefund(rec, by, { total: L.total, done: L.done, nextAt: L.next ? tampaAt(L.next.date, L.next.startTime) : null }, REFUND_FEE_ON_CLIENT_CANCEL);
  };
  /** The teacher marks the next lesson done: that lesson's pay starts its 72 h clock; the last one finishes the booking. */
  const lessonDone = (b: BookingRec, actor: Account | null): { code: string; message: string } | null => {
    const L = b.lessons!; const prov = s.profiles.get(b.providerProfileId)!;
    const n = L.done + 1;
    const paid = money.payoutsFor(b.id).length > 0;
    if (n < L.total) {
      if (paid && b.price) {
        const share = b.price.providerCents;
        const part = Math.round((share * n) / L.total) - Math.round((share * (n - 1)) / L.total);
        try { money.partDone(b.id, part, `Lesson ${n} of ${L.total}`); } catch (e) { if (e instanceof MoneyError) return { code: e.code, message: e.message }; throw e; }
      }
      L.done = n; L.next = null;
      sysMsg(b.threadId, `Lesson ${n} of ${L.total} done. ${prov.name} is paid for it in ${RELEASE_HOURS} hours unless a problem is reported. Pick the next lesson's date here.`);
      notify(b.requesterAccountId, actor?.id ?? null, 'booking', `${prov.name} marked lesson ${n} of ${L.total} done. Pick a date for the next one.`, `/bookings/${b.id}`);
      return null;
    }
    L.done = n; L.next = null; b.status = 'completed';
    if (paid) money.jobDone(b.id);
    sysMsg(b.threadId, `${L.total > 1 ? `All ${L.total} lessons done.` : b.classId ? 'Class done.' : 'Lesson done.'} ${prov.name} is paid in ${RELEASE_HOURS} hours unless a problem is reported.`);
    notify(b.requesterAccountId, actor?.id ?? null, 'booking', `${L.total > 1 ? `All ${L.total} lessons with ${prov.name} are done` : `${prov.name} marked the ${b.classId ? 'class' : 'lesson'} done`}. How did it go?`, `/bookings/${b.id}`);
    return null;
  };
  app.post('/api/bookings/:id/next-lesson', async (c) => {
    const m = myBooking(c, c.req.param('id') ?? '');
    if (!m) return c.json({ error: 'not_found' }, 404);
    if (!m.b.lessons || m.b.classId || m.b.status !== 'confirmed' || m.b.lessons.done >= m.b.lessons.total) return c.json({ error: 'bad_state', status: m.b.status }, 409);
    const b = await body(c, NextLessonSchema); if (b instanceof Response) return b;
    if (b.date < today()) return c.json({ error: 'past_date' }, 400);
    m.b.lessons.next = { date: b.date, startTime: b.startTime ?? null };
    const prov = s.profiles.get(m.b.providerProfileId)!;
    const by = m.role === 'provider' ? prov.name : m.a.displayName;
    const when = `${fmtDay(b.date)}${b.startTime ? ` at ${b.startTime}` : ''}`;
    sysMsg(m.b.threadId, `Lesson ${m.b.lessons.done + 1} of ${m.b.lessons.total}: ${when} (set by ${by}).`);
    notify(m.role === 'provider' ? m.b.requesterAccountId : prov.ownerAccountId, m.a.id, 'booking', `${by} set lesson ${m.b.lessons.done + 1} for ${when}`, `/bookings/${m.b.id}`);
    return c.json(bookingFor(m.b, m.role));
  });

  /** Group classes coming up near the viewer, with seats left: the home page's "Learn something" row. */
  app.get('/api/classes', (c) => {
    const out = s.classes.filter((x) => x.status === 'open' && x.date > today() && seatsLeft(x) > 0)
      .map((x) => ({ cls: classOut(x), profile: card(c, s.profiles.get(x.profileId)!) }))
      .filter((x) => x.profile.access === 'local' && s.profiles.get(x.profile.id)!.status !== 'hidden')
      .sort((a, b) => (a.cls.date + a.cls.startTime).localeCompare(b.cls.date + b.cls.startTime));
    return c.json(out.slice(0, Math.min(Number(c.req.query('limit')) || 8, 30)));
  });
  const myClasses = (p: ProfileRec) => s.classes.filter((x) => x.profileId === p.id).sort((x, y) => (x.date + x.startTime).localeCompare(y.date + y.startTime)).map(classMine);
  app.get('/api/me/profiles/:handle/classes', (c) => {
    const p = owned(c, c.req.param('handle')); if (p instanceof Response) return p;
    return c.json(myClasses(p));
  });
  app.post('/api/me/profiles/:handle/classes', async (c) => {
    const p = owned(c, c.req.param('handle')); if (p instanceof Response) return p;
    const b = await body(c, ClassNewSchema); if (b instanceof Response) return b;
    const svc = s.services.find((x) => x.id === b.serviceId && x.profileId === p.id);
    const pkg = svc?.packages.find((x) => x.id === b.packageId);
    if (!svc || svc.kind !== 'lesson' || pkg?.lesson?.type !== 'group') return c.json({ error: 'not_a_class', message: 'Pick a group class option from a lesson service.' }, 400);
    if (b.date <= today()) return c.json({ error: 'past_date', message: 'Pick a day from tomorrow on.' }, 400);
    if (s.classes.filter((x) => x.profileId === p.id && x.status === 'open').length >= 30) return c.json({ error: 'too_many' }, 400);
    s.classes.push({ id: nextId(s, 'cls'), profileId: p.id, serviceId: svc.id, packageId: pkg.id, date: b.date, startTime: b.startTime, place: b.place, seats: pkg.lesson.seats ?? 10, status: 'open' });
    return c.json(myClasses(p), 201);
  });
  const ownedClass = (c: Context, id: string) => {
    const x = s.classes.find((k) => k.id === id); const p = x && s.profiles.get(x.profileId);
    const a = viewerAccount(c);
    if (!x || !p) return c.json({ error: 'not_found' }, 404);
    if (!a || p.ownerAccountId !== a.id) return c.json({ error: 'not_allowed' }, 403);
    if (x.status !== 'open') return c.json({ error: 'bad_state', status: x.status }, 409);
    return { x, p, a };
  };
  /** The class happened: every paid seat is done (paid out after 72 h); unpaid holds drop. */
  app.post('/api/me/classes/:id/done', (c) => {
    const o = ownedClass(c, c.req.param('id')); if (o instanceof Response) return o;
    for (const b of seatHolders(o.x.id, ['confirmed'])) lessonDone(b, o.a);
    for (const b of seatHolders(o.x.id, ['accepted'])) { b.status = 'expired'; sysMsg(b.threadId, 'The class happened before this seat was paid, so it was let go.'); }
    o.x.status = 'done';
    return c.json(myClasses(o.p));
  });
  /** The teacher calls the class off: everyone who paid gets it all back. */
  app.post('/api/me/classes/:id/cancel', async (c) => {
    const o = ownedClass(c, c.req.param('id')); if (o instanceof Response) return o;
    for (const b of seatHolders(o.x.id, ['accepted', 'confirmed'])) {
      const rec = money.paymentFor('booking', b.id);
      const r = b.status === 'confirmed' && rec ? await money.cancelBooking(b.id, 'talent', b.eventDate, lessonSplit(b, rec, 'talent')) : null;
      b.status = 'cancelled';
      const back = r ? r.refund.talentCents + r.refund.revenueCents + r.refund.tripCents : 0;
      sysMsg(b.threadId, `${o.p.name} cancelled the class on ${fmtDay(b.eventDate)}.${back ? ` ${dollars(back)} back to you.` : ''}`);
      notify(b.requesterAccountId, o.a.id, 'booking', `${o.p.name} cancelled the class on ${fmtDay(b.eventDate)}.${back ? ` ${dollars(back)} goes back to you.` : ''}`, `/bookings/${b.id}`);
    }
    o.x.status = 'cancelled';
    return c.json(myClasses(o.p));
  });
}
