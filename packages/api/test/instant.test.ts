// Instant book (J, 2026-12-23: the talent's choice per service): a free day books at once and goes straight to paying;
// the day is held for INSTANT_HOLD_HOURS, and an unpaid hold lets the day go.
import { describe, expect, it } from 'vitest';
import { INSTANT_HOLD_HOURS, TAMPA, type ProfileFull, type SearchResult } from '@tt/contract';
import { createApp } from '../src/app.ts';
import { buildSeed } from '../src/seed/people.ts';

const near = `near=${TAMPA.lat},${TAMPA.lng}`;
const OK = '4242424242424242';

async function setup() {
  const store = buildSeed();
  const app = createApp(store);
  const call = (path: string, init: RequestInit & { as?: string; json?: unknown } = {}) => {
    const headers = new Headers(init.headers);
    if (init.as) headers.set('x-demo-account', init.as);
    const body = init.json !== undefined ? JSON.stringify(init.json) : init.body;
    if (body) headers.set('content-type', 'application/json');
    return app.request(path, { ...init, body, headers }, { LOCAL_RADIUS_MI: '40' });
  };
  const demo = (label: string) => [...store.accounts.values()].find((a) => a.displayName.includes(label))!.id;
  const hirer = demo('hiring in Tampa');
  const other = [...store.accounts.values()].find((a) => a.id !== hirer && !a.isAdmin && ![...store.profiles.values()].some((p) => p.ownerAccountId === a.id))!.id;
  const r = (await (await call(`/api/search?category=club-dj&${near}`)).json()) as SearchResult;
  const dj = (await (await call(`/api/profiles/${r.results[0]!.handle}?${near}`)).json()) as ProfileFull;
  const svc = dj.services.find((x) => x.packages.length && x.kind !== 'lesson')!;
  const owner = store.profiles.get(dj.id)!.ownerAccountId;
  const req = (eventDate: string) => ({ providerHandle: dj.handle, serviceId: svc.id, packageId: svc.packages[0]!.id, eventDate, venueId: 'v-ritz' });
  const book = (eventDate: string, as = hirer) => call(`/api/bookings?${near}`, { method: 'POST', as, json: req(eventDate) });
  const preview = async (eventDate: string) => (await (await call(`/api/bookings/preview?${near}`, { method: 'POST', json: req(eventDate) })).json()) as { instant?: boolean; dateBusy?: boolean };
  const get = async (id: string, as = hirer) => (await (await call(`/api/bookings/${id}`, { as })).json()) as { status: string; instant?: boolean; payBy?: string };
  return { store, call, hirer, other, dj, svc, owner, book, preview, get };
}

describe('instant book', () => {
  it('is off until the talent turns it on, for a service with packages only', async () => {
    const t = await setup();
    expect((await t.preview('2027-03-06')).instant).toBe(false);
    const edit = { categorySlug: 'club-dj', title: t.svc.title, description: t.svc.description, pricingMode: 'packages', fromCents: 0, attributes: {},
      packages: t.svc.packages.map((x) => ({ name: x.name, priceCents: x.priceCents, durationMin: x.durationMin, includes: x.includes })), instantBook: true };
    const put = (json: unknown) => t.call(`/api/me/profiles/${t.dj.handle}/services/${t.svc.id}`, { method: 'PUT', as: t.owner, json });
    expect((await put({ ...edit, pricingMode: 'quote', packages: [] })).status).toBe(400);
    expect((await put(edit)).status).toBe(200);
    expect(t.store.services.find((x) => x.id === t.svc.id)!.instantBook).toBe(true);
    expect((await t.preview('2027-03-06')).instant).toBe(true);
    expect((await put({ ...edit, instantBook: false })).status).toBe(200);
    expect(t.store.services.find((x) => x.id === t.svc.id)!.instantBook).toBeUndefined();
  });

  it('a free day goes straight to paying, holds the day, and is confirmed when paid', async () => {
    const t = await setup();
    t.store.services.find((x) => x.id === t.svc.id)!.instantBook = true;
    const res = await t.book('2027-03-06');
    expect(res.status).toBe(201);
    const b = (await res.json()) as { id: string; status: string; instant: boolean; payBy: string };
    expect(b).toMatchObject({ status: 'accepted', instant: true });
    expect(Date.parse(b.payBy) - Date.now()).toBeGreaterThan((INSTANT_HOLD_HOURS - 0.1) * 3600e3);
    // The day is held: nobody else can take it.
    expect((await t.preview('2027-03-06')).dateBusy).toBe(true);
    expect((await t.book('2027-03-06', t.other)).status).toBe(409);
    // The talent has nothing to accept.
    expect((await t.call(`/api/bookings/${b.id}/accept`, { method: 'POST', as: t.owner })).status).toBe(409);
    expect((await t.call(`/api/bookings/${b.id}/pay`, { method: 'POST', as: t.hirer, json: { agreeTerms: true, card: OK } })).status).toBe(200);
    expect((await t.get(b.id)).status).toBe('confirmed');
    const notes = (await (await t.call('/api/notifications', { as: t.owner })).json()) as { items: { text: string }[] };
    expect(notes.items.some((n) => n.text.includes('with instant book'))).toBe(true);
  });

  it(`unpaid after ${INSTANT_HOLD_HOURS} hours, the hold lapses and the day is free again`, async () => {
    const t = await setup();
    t.store.services.find((x) => x.id === t.svc.id)!.instantBook = true;
    const b = (await (await t.book('2027-03-13')).json()) as { id: string };
    t.store.clockMs = (INSTANT_HOLD_HOURS + 0.5) * 3600e3;
    expect((await t.preview('2027-03-13')).dateBusy).toBe(false);
    expect((await t.get(b.id)).status).toBe('expired');
    expect((await t.call(`/api/bookings/${b.id}/pay`, { method: 'POST', as: t.hirer, json: { agreeTerms: true, card: OK } })).status).toBe(409);
    expect((await t.book('2027-03-13', t.other)).status).toBe(201);
  });

  it('quotes and lessons without it still wait for the talent', async () => {
    const t = await setup();
    const b = (await (await t.book('2027-03-20')).json()) as { status: string; instant?: boolean };
    expect(b.status).toBe('requested');
    expect(b.instant).toBeUndefined();
  });
});
