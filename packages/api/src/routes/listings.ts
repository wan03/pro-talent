// Extras on a profile: deals, rentals, paid featured slots and the availability calendar.
import { type Context } from 'hono';
import {
  type Service, type Availability, AvailabilitySchema, DealEditSchema, RentalEditSchema, FeatureBuySchema, FEATURED_WEEK_CENTS,
} from '@tt/contract';
import { type PaymentRec } from '@tt/payments';
import type { z } from 'zod';
import { busyId, nextId, type ProfileRec } from '../store.ts';
import { type App, type Ctx } from '../context.ts';
import { reqLang, tr } from '../i18n.ts';

export function register(app: App, ctx: Ctx) {
  const { s, money, viewerAccount, descendants, today, byHandle, bad, body, needAccount, owned, fullOf, featuredOptions,
    featuredPending, applyFeatured, bookedDates, manualDates, methodOf, moneyFail, paymentResult } = ctx;
  // ---------- talent-side money features: own deals, rentals, featured spots ----------
  const dealTitle = (d: z.infer<typeof DealEditSchema>, svc?: Service) => {
    const what = svc ? ` on ${svc.title.toLowerCase()}` : '';
    if (d.kind === 'bundle') return `Book ${d.buy}, pay for ${d.pay}${what}`;
    if (d.kind === 'percent_off') return `${d.pct}% off${what}`;
    return `${d.pct}% off${what} for Passport and Business members`;
  };
  app.post('/api/me/profiles/:handle/deals', async (c) => {
    const p = owned(c, c.req.param('handle')); if (p instanceof Response) return p;
    const b = await body(c, DealEditSchema); if (b instanceof Response) return b;
    const svc = b.serviceId ? s.services.find((x) => x.id === b.serviceId && x.profileId === p.id) : undefined;
    if (b.serviceId && !svc) return c.json({ error: 'not_found' }, 404);
    if (b.kind === 'bundle' && svc && !svc.packages.length) return bad(c, [{ path: ['serviceId'], message: tr(reqLang(c), 'A bundle needs a service with packages.') }]);
    if (b.endsOn && b.endsOn < today()) return bad(c, [{ path: ['endsOn'], message: tr(reqLang(c), 'The end date has passed.') }]);
    if (s.deals.filter((x) => x.profileId === p.id).length >= 3) return c.json({ error: 'too_many' }, 409);
    s.deals.push({ id: nextId(s, 'deal'), profileId: p.id, serviceId: svc?.id ?? null, kind: b.kind, title: dealTitle(b, svc),
      terms: b.kind === 'bundle' ? { buy: b.buy, pay: b.pay } : { pct: b.pct }, startsOn: today(), endsOn: b.endsOn ?? null });
    return c.json(fullOf(c, p), 201);
  });
  const ownedThing = <T extends { id: string; profileId: string }>(c: Context, list: T[], id: string): { p: ProfileRec; x: T } | Response => {
    const a = needAccount(c); if (!a) return c.json({ error: 'login_required' }, 401);
    const x = list.find((y) => y.id === id); if (!x) return c.json({ error: 'not_found' }, 404);
    const p = s.profiles.get(x.profileId)!;
    return p.ownerAccountId === a.id ? { p, x } : c.json({ error: 'not_your_profile' }, 403);
  };
  app.delete('/api/me/deals/:id', (c) => {
    const o = ownedThing(c, s.deals, c.req.param('id')); if (o instanceof Response) return o;
    s.deals = s.deals.filter((x) => x !== o.x);
    return c.json(fullOf(c, o.p));
  });

  const rentalCats = new Set([...descendants('cat-rentals'), ...descendants('cat-decor')]);
  app.post('/api/me/profiles/:handle/rentals', async (c) => {
    const p = owned(c, c.req.param('handle')); if (p instanceof Response) return p;
    const b = await body(c, RentalEditSchema); if (b instanceof Response) return b;
    if (!rentalCats.has(b.categoryId)) return bad(c, [{ path: ['categoryId'], message: tr(reqLang(c), 'Pick a rental category.') }]);
    if (s.rentals.filter((x) => x.profileId === p.id).length >= 30) return c.json({ error: 'too_many' }, 409);
    s.rentals.push({ id: nextId(s, 'rent'), profileId: p.id, ...b });
    return c.json(fullOf(c, p), 201);
  });
  app.put('/api/me/rentals/:id', async (c) => {
    const o = ownedThing(c, s.rentals, c.req.param('id')); if (o instanceof Response) return o;
    const b = await body(c, RentalEditSchema); if (b instanceof Response) return b;
    if (!rentalCats.has(b.categoryId)) return bad(c, [{ path: ['categoryId'], message: tr(reqLang(c), 'Pick a rental category.') }]);
    Object.assign(o.x, b);
    return c.json(fullOf(c, o.p));
  });
  app.delete('/api/me/rentals/:id', (c) => {
    const o = ownedThing(c, s.rentals, c.req.param('id')); if (o instanceof Response) return o;
    const open = s.bookings.where('provider_profile_id', o.p.id).some((bk) => !!bk.price?.lines.some((l) => l.kind === "rental" && l.refId === o.x.id) && !['completed', 'cancelled', 'declined'].includes(bk.status));
    if (open) return c.json({ error: 'open_bookings' }, 409);
    s.rentals = s.rentals.filter((x) => x !== o.x);
    return c.json(fullOf(c, o.p));
  });
  app.get('/api/me/profiles/:handle/featured', (c) => {
    const p = owned(c, c.req.param('handle')); if (p instanceof Response) return p;
    return c.json(featuredOptions(p));
  });
  app.post('/api/me/profiles/:handle/featured', async (c) => {
    const p = owned(c, c.req.param('handle')); if (p instanceof Response) return p;
    const b = await body(c, FeatureBuySchema); if (b instanceof Response) return b;
    const opt = featuredOptions(p).find((o) => o.categoryId === b.categoryId);
    if (!opt) return bad(c, [{ path: ['categoryId'], message: tr(reqLang(c), 'You can only feature a category you offer.') }]);
    if (!opt.mine && opt.taken >= opt.slots) return c.json({ error: 'featured_full' }, 409);
    const method = methodOf(b, reqLang(c)); if (method instanceof Response) return method;
    const a = viewerAccount(c)!;
    let rec: PaymentRec;
    try {
      rec = await money.charge({ purpose: 'featured', refId: nextId(s, 'fe'), payerId: a.id, method, revenueAccount: 'revenue:featured',
        split: { talentCents: 0, revenueCents: FEATURED_WEEK_CENTS * b.weeks, tripCents: 0 },
        description: `Featured in ${opt.categoryName}, ${b.weeks} week${b.weeks > 1 ? 's' : ''}` });
    } catch (e) { return moneyFail(c, e); }
    if (rec.status === 'needs_bank_check') featuredPending.set(rec.id, { profileId: p.id, categoryId: b.categoryId, weeks: b.weeks });
    const options = rec.status === 'paid' ? await applyFeatured(p.id, b.categoryId, b.weeks, rec) : featuredOptions(p);
    return paymentResult(c, rec, { options, chargedCents: rec.status === 'paid' ? rec.amountCents : 0 });
  });
  app.delete('/api/me/profiles/:handle/featured/:categoryId', (c) => {
    const p = owned(c, c.req.param('handle')); if (p instanceof Response) return p;
    s.featured = s.featured.filter((f) => !(f.profileId === p.id && f.categoryId === c.req.param('categoryId')));
    return c.json(featuredOptions(p));
  });
  const availabilityOf = (p: ProfileRec, owner: boolean): Availability => {
    const from = today();
    const manual = [...manualDates(p.id)].filter((d) => d >= from).sort();
    const booked = [...bookedDates(p.id)].filter((d) => d >= from).sort();
    const busy = [...new Set([...manual, ...booked])].sort();
    return owner ? { busy, manual, booked } : { busy };
  };
  app.get('/api/profiles/:handle/availability', (c) => {
    const p = byHandle(c.req.param('handle')); if (!p) return c.json({ error: 'not_found' }, 404);
    return c.json(availabilityOf(p, p.ownerAccountId === viewerAccount(c)?.id));
  });
  app.put('/api/me/profiles/:handle/availability', async (c) => {
    const p = owned(c, c.req.param('handle')); if (p instanceof Response) return p;
    const b = await body(c, AvailabilitySchema); if (b instanceof Response) return b;
    const from = today();
    for (const x of s.busy.where('profile_id', p.id)) if (x.date >= from) s.busy.delete(busyId(p.id, x.date)); // past days stay as they were
    for (const d of new Set(b.busy)) if (d >= from) s.busy.set(busyId(p.id, d), { profileId: p.id, date: d });
    return c.json(availabilityOf(p, true));
  });
}
