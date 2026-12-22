import { describe, expect, it } from 'vitest';
import { CANCEL_ANSWER_HOURS, CANCEL_TERMS_VERSION } from '@tt/contract';
import { createApp } from '../src/app.ts';
import { buildSeed } from '../src/seed/people.ts';

const near = 'near=27.9506,-82.4572';
const CARD = '4242424242424242';
function setup() {
  const store = buildSeed();
  const app = createApp(store);
  const call = (path: string, init: RequestInit & { as?: string } = {}) => {
    const headers = new Headers(init.headers);
    if (init.as) headers.set('x-demo-account', init.as);
    if (init.body) headers.set('content-type', 'application/json');
    return app.request(path, { ...init, headers }, { LOCAL_RADIUS_MI: '40' });
  };
  const post = (path: string, as: string, body: unknown = {}) => call(path, { method: 'POST', as, body: JSON.stringify(body) });
  const client = [...store.accounts.values()].find((a) => a.displayName.includes('hiring in Tampa'))!;
  const prof = [...store.profiles.values()].find((p) => p.ownerAccountId !== client.id && store.services.some((x) => x.profileId === p.id && x.packages.length && x.kind !== 'lesson'))!;
  const svc = store.services.find((x) => x.profileId === prof.id && x.packages.length && x.kind !== 'lesson')!;
  const pro = store.accounts.get(prof.ownerAccountId)!;
  /** A gig booked, accepted and paid, far enough out that the usual rule would refund everything. */
  const paidGig = async (date = '2027-08-17') => {
    const b = await (await post(`/api/bookings?${near}`, client.id, { providerHandle: prof.handle, serviceId: svc.id, packageId: svc.packages[0]!.id, eventDate: date, venueId: 'v-ritz' })).json() as { id: string };
    await post(`/api/bookings/${b.id}/accept`, pro.id);
    expect((await post(`/api/bookings/${b.id}/pay`, client.id, { agreeTerms: true, card: CARD })).status).toBe(200);
    return { id: b.id, rec: store.money!.paymentFor('booking', b.id)!, bk: store.bookings.get(b.id)! };
  };
  const proCancels = async () => ((await (await call(`/api/profiles/${prof.handle}`)).json()) as { proCancels: number }).proCancels;
  return { store, call, post, client, pro, prof, paidGig, proCancels };
}

describe('cancelling', () => {
  it('paying needs the tick on the cancellation terms, and the booking remembers which terms', async () => {
    const t = setup();
    const b = await (await t.post(`/api/bookings?${near}`, t.client.id, { providerHandle: t.prof.handle, serviceId: t.store.services.find((x) => x.profileId === t.prof.id && x.packages.length && x.kind !== 'lesson')!.id, packageId: t.store.services.find((x) => x.profileId === t.prof.id && x.packages.length && x.kind !== 'lesson')!.packages[0]!.id, eventDate: '2027-08-18', venueId: 'v-ritz' })).json() as { id: string };
    await t.post(`/api/bookings/${b.id}/accept`, t.pro.id);
    const no = await t.post(`/api/bookings/${b.id}/pay`, t.client.id, { card: CARD });
    expect(no.status).toBe(400);
    expect(await no.json()).toMatchObject({ error: 'terms_not_agreed' });
    expect(t.store.bookings.get(b.id)!.status).toBe('accepted');
    await t.post(`/api/bookings/${b.id}/pay`, t.client.id, { agreeTerms: true, card: CARD });
    expect(t.store.bookings.get(b.id)!.termsAgreed).toMatchObject({ version: CANCEL_TERMS_VERSION });
  });

  it('the client asks to cancel with part back; the pro agrees; our fee is kept and it does not count against the pro', async () => {
    const t = setup();
    const g = await t.paidGig();
    const price = g.rec.split.talentCents;
    const half = Math.round(price / 2);
    expect((await t.post(`/api/bookings/${g.id}/cancel-request`, t.client.id, { refundCents: price + 1, reason: 'Venue fell through' })).status).toBe(400);
    const r = await (await t.post(`/api/bookings/${g.id}/cancel-request`, t.client.id, { refundCents: half, reason: 'Venue fell through' })).json() as { cancelRequest: { by: string; answerBy: string } };
    expect(r.cancelRequest.by).toBe('client');
    expect((await t.post(`/api/bookings/${g.id}/cancel-request`, t.client.id, { refundCents: 0, reason: 'again' })).status).toBe(409);
    expect((await t.post(`/api/bookings/${g.id}/cancel-request/accept`, t.client.id)).status).toBe(403); // not your own
    expect((await t.post(`/api/bookings/${g.id}/cancel-request/accept`, t.pro.id)).status).toBe(200);
    expect(g.bk).toMatchObject({ status: 'cancelled', cancelledBy: 'client', cancelAgreed: true, cancelRequest: null });
    expect(t.store.money!.paymentFor('booking', g.id)!.refunded).toMatchObject({ talentCents: half, revenueCents: 0, tripCents: g.rec.split.tripCents });
    expect(await t.proCancels()).toBe(0);
  });

  it('no cancel request once the event day has come: a problem report is the way then', async () => {
    const t = setup();
    const g = await t.paidGig();
    g.bk.eventDate = new Date().toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
    const r = await t.post(`/api/bookings/${g.id}/cancel-request`, t.client.id, { refundCents: g.rec.split.talentCents, reason: 'Changed my mind' });
    expect(r.status).toBe(409);
    expect(((await r.json()) as { error: string }).error).toBe('event_day_passed');
    expect(g.bk.cancelRequest ?? null).toBeNull();
  });

  it('the pro asks; a no keeps the booking; a later ask with no answer in time goes through and counts', async () => {
    const t = setup();
    const g = await t.paidGig();
    await t.post(`/api/bookings/${g.id}/cancel-request`, t.pro.id, { refundCents: g.rec.split.talentCents, reason: 'Double booked' });
    expect((await t.post(`/api/bookings/${g.id}/cancel-request/decline`, t.pro.id)).status).toBe(403);
    expect((await t.post(`/api/bookings/${g.id}/cancel-request/decline`, t.client.id)).status).toBe(200);
    expect(g.bk).toMatchObject({ status: 'confirmed', cancelRequest: null });
    await t.post(`/api/bookings/${g.id}/cancel-request`, t.pro.id, { refundCents: g.rec.split.talentCents, reason: 'Still double booked' });
    t.store.clockMs = (CANCEL_ANSWER_HOURS - 1) * 3600e3;
    await t.call('/api/me');
    expect(g.bk.status).toBe('confirmed');
    t.store.clockMs = (CANCEL_ANSWER_HOURS + 1) * 3600e3;
    await t.call('/api/me'); // any request runs the clock
    expect(g.bk).toMatchObject({ status: 'cancelled', cancelledBy: 'talent', cancelAgreed: true });
    expect(t.store.money!.paymentFor('booking', g.id)!.refunded).toEqual(g.rec.split); // everything back, our fee too
    expect(await t.proCancels()).toBe(1);
  });

  it('the asker can take a request back; a pro cancelling outright counts too', async () => {
    const t = setup();
    const g = await t.paidGig();
    await t.post(`/api/bookings/${g.id}/cancel-request`, t.client.id, { refundCents: 0, reason: 'Thinking it over' });
    expect((await t.post(`/api/bookings/${g.id}/cancel-request/withdraw`, t.pro.id)).status).toBe(403);
    expect((await t.post(`/api/bookings/${g.id}/cancel-request/withdraw`, t.client.id)).status).toBe(200);
    expect(g.bk.cancelRequest).toBeNull();
    await t.post(`/api/bookings/${g.id}/cancel`, t.pro.id);
    expect(g.bk).toMatchObject({ status: 'cancelled', cancelledBy: 'talent' });
    expect(await t.proCancels()).toBe(1);
  });
});
