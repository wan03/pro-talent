import { describe, expect, it } from 'vitest';
import { accessFor, distanceMi, priceBooking, TAMPA, type AdminMoney, type ProfileFull, type SearchResult } from '@tt/contract';
import { createApp } from '../src/app.ts';
import { buildSeed } from '../src/seed/people.ts';
import { findDate, interpret } from '../src/ai.ts';

const MIAMI = { lat: 25.7617, lng: -80.1918 };
const near = (p: { lat: number; lng: number }) => `near=${p.lat},${p.lng}`;

function setup() {
  const store = buildSeed();
  const app = createApp(store);
  const call = (path: string, init: RequestInit & { as?: string } = {}) => {
    const headers = new Headers(init.headers);
    if (init.as) headers.set('x-demo-account', init.as);
    if (init.body) headers.set('content-type', 'application/json');
    return app.request(path, { ...init, headers }, { LOCAL_RADIUS_MI: '40' });
  };
  const demo = (label: string) => [...store.accounts.values()].find((a) => a.displayName.includes(label))!.id;
  return { store, call, demo };
}

describe('local rule', () => {
  const base = { viewerHasPassport: false, profileTravelPoints: [], profileHasPassport: false, radiusMi: 40 };
  it('St. Pete is local to Tampa, Orlando is not', () => {
    expect(accessFor({ ...base, viewer: TAMPA, profilePoint: { lat: 27.7676, lng: -82.6403 } }).access).toBe('local');
    expect(accessFor({ ...base, viewer: TAMPA, profilePoint: { lat: 28.5384, lng: -81.3789 } }).access).toBe('preview');
  });
  it('a Miami DJ with Passport listing Tampa is local in Tampa, not without Passport', () => {
    const dj = { profilePoint: MIAMI, profileTravelPoints: [TAMPA] };
    expect(accessFor({ ...base, ...dj, viewer: TAMPA, profileHasPassport: true }).access).toBe('local');
    expect(accessFor({ ...base, ...dj, viewer: TAMPA, profileHasPassport: false }).access).toBe('preview');
  });
  it('a viewer with Passport uses any city', () => {
    expect(accessFor({ ...base, viewer: TAMPA, profilePoint: MIAMI, viewerHasPassport: true }).access).toBe('local');
  });
  it('distance Tampa–Miami is about 205 mi', () => {
    expect(Math.round(distanceMi(TAMPA, MIAMI))).toBeGreaterThan(195);
    expect(Math.round(distanceMi(TAMPA, MIAMI))).toBeLessThan(215);
  });
});

describe('pricing', () => {
  const policy = { freeRadiusMi: 20, feePerMiCents: 150, flatFeeCents: 2500, willTravelCityIds: [], travelMode: 'client_covers' as const, selfCoveredUpliftPct: 20 };
  it('fee is 10% on top; talent keeps the full price', () => {
    const p = priceBooking({ pkg: { id: 'x', name: 'Full night', priceCents: 65000 } });
    expect(p.providerCents).toBe(65000);
    expect(p.platformFeeCents).toBe(6500);
    expect(p.totalCents).toBe(71500);
  });
  it('3-for-2 bundle', () => {
    const p = priceBooking({ pkg: { id: 'x', name: 'Reel', priceCents: 15000 }, quantity: 3, deal: { id: 'd', kind: 'bundle', title: '3 for 2', terms: { buy: 3, pay: 2 } } });
    expect(p.providerCents).toBe(30000);
  });
  it('client covers travel: mileage past the free radius', () => {
    const p = priceBooking({ pkg: { id: 'x', name: 'Set', priceCents: 30000 }, travel: { policy, distanceMi: 30, choice: 'client_covers' } });
    expect(p.lines.find((l) => l.kind === 'travel_fee')!.amountCents).toBe(2500 + 10 * 150);
  });
  it('self covered: price goes up instead', () => {
    const p = priceBooking({ pkg: { id: 'x', name: 'Set', priceCents: 30000 }, travel: { policy, distanceMi: 30, choice: 'self_covered' } });
    expect(p.providerCents).toBe(36000);
    expect(p.lines.some((l) => l.kind === 'travel_fee')).toBe(false);
  });
  it('member-only deal needs a member', () => {
    const deal = { id: 'd', kind: 'member_only' as const, title: 'Members 10%', terms: { pct: 10 } };
    expect(priceBooking({ pkg: { id: 'x', name: 'A', priceCents: 10000 }, deal }).providerCents).toBe(10000);
    expect(priceBooking({ pkg: { id: 'x', name: 'A', priceCents: 10000 }, deal, requesterIsMember: true }).providerCents).toBe(9000);
  });
});

describe('seed', () => {
  it('has a believable spread and only fictional people', () => {
    const { store } = setup();
    expect(store.profiles.size).toBeGreaterThanOrEqual(55);
    for (const p of store.profiles.values()) expect(p.seed).toBe(true);
    for (const r of store.reviews.all()) expect(store.bookings.get(r.bookingId)?.status).toBe('completed');
    const handles = [...store.profiles.values()].map((p) => p.handle);
    expect(new Set(handles).size).toBe(handles.length);
  });
});

describe('API', () => {
  it('search in Tampa returns only local DJs, including the Miami DJ with Passport', async () => {
    const { call, store } = setup();
    const r = (await (await call(`/api/search?category=djs&${near(TAMPA)}`)).json()) as SearchResult;
    expect(r.results.length).toBeGreaterThan(5);
    expect(r.results.every((x) => x.access === 'local')).toBe(true);
    const miami = r.results.filter((x) => x.cityId === 'c-mia');
    expect(miami.length).toBe(1);
    expect(store.profiles.get(miami[0]!.id)!.travel.willTravelCityIds).toContain('c-tpa');
  });

  it('viewer in Miami sees Tampa as previews', async () => {
    const { call } = setup();
    const r = (await (await call(`/api/search?category=djs&preview=1&${near(MIAMI)}`)).json()) as SearchResult;
    expect(r.results.some((x) => x.cityId === 'c-tpa' && x.access === 'preview')).toBe(true);
    const tpa = r.results.find((x) => x.cityId === 'c-tpa' && x.access === 'preview')!;
    const prof = await (await call(`/api/profiles/${tpa.handle}?${near(MIAMI)}`)).json() as { access: string; services?: unknown };
    expect(prof.access).toBe('preview');
    expect(prof.services).toBeUndefined();
  });

  it('full booking flow: request, accept, confirm, complete, review', async () => {
    const { call, store, demo } = setup();
    const hirer = demo('hiring in Tampa');
    const s = (await (await call(`/api/search?category=club-dj&${near(TAMPA)}`)).json()) as SearchResult;
    const dj = (await (await call(`/api/profiles/${s.results[0]!.handle}?${near(TAMPA)}`)).json()) as ProfileFull;
    const svc = dj.services[0]!;
    const pkg = svc.packages[0]!;
    const req = { providerHandle: dj.handle, serviceId: svc.id, packageId: pkg.id, eventDate: '2026-12-05', venueId: 'v-ritz', notes: 'Saturday, 10 pm' };
    const prev = await (await call(`/api/bookings/preview?${near(TAMPA)}`, { method: 'POST', body: JSON.stringify(req) })).json() as { price: { platformFeeCents: number } };
    expect(prev.price.platformFeeCents).toBeGreaterThan(0);

    const created = await call(`/api/bookings?${near(TAMPA)}`, { method: 'POST', body: JSON.stringify(req), as: hirer });
    expect(created.status).toBe(201);
    const b = await created.json() as { id: string; status: string };
    const owner = store.profiles.get(dj.id)!.ownerAccountId;

    expect((await call(`/api/bookings/${b.id}/accept`, { method: 'POST', as: hirer })).status).toBe(403);
    expect((await call(`/api/bookings/${b.id}/accept`, { method: 'POST', as: owner })).status).toBe(200);
    expect((await call(`/api/bookings/${b.id}/review`, { method: 'POST', as: hirer, body: JSON.stringify({ stars: 5, body: 'x' }) })).status).toBe(409);
    expect((await call(`/api/bookings/${b.id}/pay`, { method: 'POST', as: hirer, body: JSON.stringify({ agreeTerms: true, card: '4242424242424242' }) })).status).toBe(200);
    expect((await call(`/api/bookings/${b.id}/complete`, { method: 'POST', as: owner })).status).toBe(200);
    expect((await call(`/api/bookings/${b.id}/review`, { method: 'POST', as: hirer, body: JSON.stringify({ stars: 5, body: 'Packed floor.' }) })).status).toBe(201);
    const msgs = await (await call(`/api/threads/${store.bookings.get(b.id)!.threadId}/messages`, { as: hirer })).json() as unknown[];
    expect(msgs.length).toBeGreaterThanOrEqual(4);
  });

  it('quote flow', async () => {
    const { call, store, demo } = setup();
    const hirer = demo('hiring in Tampa');
    const svc = store.services.find((x) => x.pricingMode === 'quote' && store.profiles.get(x.profileId)!.cityId === 'c-tpa')!;
    const p = store.profiles.get(svc.profileId)!;
    const r = await call(`/api/bookings?${near(TAMPA)}`, { method: 'POST', as: hirer, body: JSON.stringify({ providerHandle: p.handle, serviceId: svc.id, eventDate: '2026-12-10' }) });
    expect(r.status).toBe(201);
    const b = await r.json() as { id: string; price: unknown };
    expect(b.price).toBeNull();
    expect((await call(`/api/bookings/${b.id}/quote`, { method: 'POST', as: p.ownerAccountId, body: JSON.stringify({ amountCents: 120000 }) })).status).toBe(200);
    const acc = await (await call(`/api/bookings/${b.id}/accept-quote`, { method: 'POST', as: hirer })).json() as { status: string; price: { totalCents: number } };
    expect(acc.status).toBe('accepted');
    expect(acc.price.totalCents).toBe(132000);
  });

  it('booking someone outside the radius is refused without Passport, allowed with it', async () => {
    const { call, store, demo } = setup();
    const miamiOnly = [...store.profiles.values()].find((p) => p.cityId === 'c-mia' && p.travel.willTravelCityIds.length === 0)!;
    const svc = store.services.find((x) => x.profileId === miamiOnly.id)!;
    const req = JSON.stringify({ providerHandle: miamiOnly.handle, serviceId: svc.id, packageId: svc.packages[0]?.id, eventDate: '2026-12-15', travelChoice: 'client_covers', bookTrip: true });
    expect((await call(`/api/bookings?${near(TAMPA)}`, { method: 'POST', as: demo('hiring in Tampa'), body: req })).status).toBe(403);
    const ok = await call(`/api/bookings?${near(TAMPA)}`, { method: 'POST', as: demo('Passport member'), body: req });
    expect(ok.status).toBe(201);
    const b = await ok.json() as { price: { tripCents: number } };
    expect(b.price.tripCents).toBeGreaterThan(0);
  });

  it('AI search reads plain English', async () => {
    const { call } = setup();
    const r = await (await call(`/api/ai-search?${near(TAMPA)}`, { method: 'POST', body: JSON.stringify({ query: 'wedding photographer under $2500 who does drone shots' }) })).json() as SearchResult;
    expect(r.interpreted?.category).toBe('wedding-photography');
    expect(r.interpreted?.maxPriceCents).toBe(250000);
    expect(r.interpreted?.attrs?.drone).toBe('true');
    const r2 = await (await call(`/api/ai-search?${near(TAMPA)}`, { method: 'POST', body: JSON.stringify({ query: 'bilingual wedding photographer under $2500' }) })).json() as SearchResult;
    expect(r2.interpreted?.attrs).toEqual({});
    expect(r2.interpreted?.lang).toBe('es');
    expect(r2.results.length).toBeGreaterThan(0);
    expect(r2.results.every((x) => x.languages.includes('es'))).toBe(true);
  });

  it('business tier gates applications and shortlists', async () => {
    const { call, demo } = setup();
    expect((await call('/api/shortlists', { as: demo('hiring in Tampa') })).status).toBe(402);
    expect((await call('/api/shortlists', { as: demo('Business') })).status).toBe(200);
  });

  it('funnel counts sessions per front end', async () => {
    const { call, demo } = setup();
    for (const name of ['visit', 'visit', 'signup'] as const) {
      await call('/api/events', { method: 'POST', body: JSON.stringify({ frontend: 'nightlife', sessionId: 'session-1', name, props: { talent: true } }) });
    }
    await call('/api/events', { method: 'POST', body: JSON.stringify({ frontend: 'nightlife', sessionId: 'session-2', name: 'visit' }) });
    expect((await call('/api/events/funnel')).status).toBe(401);
    const f = await (await call('/api/events/funnel', { as: demo('team') })).json() as Record<string, { visits: number; talentSignups: number; talentPer100: number }>;
    expect(f.nightlife!.visits).toBe(2);
    expect(f.nightlife!.talentPer100).toBe(50);
  });

  it('sign up as talent: account, first profile, searchable, can add a second profile', async () => {
    const { call, store } = setup();
    await call('/api/auth/code', { method: 'POST', body: JSON.stringify({ email: 'nia@example.com' }) });
    const admin = [...store.accounts.values()].find((a) => a.isAdmin)!.id;
    const mail = (await (await call('/api/admin/outbox', { as: admin })).json() as { body: string }[])[0]!;
    const code = /\b(\d{6})\b/.exec(mail.body)![1];
    const r = await call('/api/auth/verify?near=27.96,-82.44', { method: 'POST', body: JSON.stringify({
      email: 'nia@example.com', code, signup: { displayName: 'Nia Test', frontend: 'pro', adult: true,
        offer: { name: 'Nia Shoots', categorySlug: 'event-photography', headline: 'Event photos, fast turnaround', areaSlug: 'ybor', fromCents: 30000 } },
    }) });
    expect(r.status).toBe(200);
    const out = await r.json() as { id: string; created: boolean; profile: { handle: string; access: string } };
    expect(out.created).toBe(true);
    expect(out.profile.handle).toBe('nia-shoots');
    expect(r.headers.get('set-cookie')).toMatch(/tt_s=[0-9a-f]{64}.*HttpOnly.*Secure.*SameSite=Lax/i);
    const found = await (await call('/api/search?category=photography&q=nia')).json() as SearchResult;
    expect(found.results.map((x) => x.handle)).toContain('nia-shoots');
    // From here on they act through their own session, as a real person does (their id alone signs nobody in).
    const cookie = /tt_s=[0-9a-f]{64}/.exec(r.headers.get('set-cookie')!)![0];
    expect((await (await call('/api/me', { as: out.id })).json() as { account: unknown }).account).toBeNull();
    const second = await call('/api/me/profiles', { method: 'POST', headers: { cookie }, body: JSON.stringify({ name: 'Nia Shoots', categorySlug: 'flyers', headline: 'Flyers too' }) });
    expect(((await second.json()) as { handle: string }).handle).toBe('nia-shoots-2');
    const me = await (await call('/api/me', { headers: { cookie } })).json() as { account: { profiles: unknown[] } };
    expect(me.account.profiles).toHaveLength(2);
  });

  it('AI search reads area nicknames and matches genre to the headline', async () => {
    const { call } = setup();
    const r = await (await call('/api/ai-search?near=27.9506,-82.4572', { method: 'POST', body: JSON.stringify({ query: 'reggaeton dj in ybor under $500' }) })).json() as SearchResult;
    expect(r.interpreted).toMatchObject({ category: 'djs', area: 'ybor', attrs: { genre: 'Latin' }, maxPriceCents: 50000 });
    expect(r.results.length).toBeGreaterThan(0);
    for (const p of r.results) expect(p.headline.toLowerCase()).toMatch(/latin|reggaet|wedding|party|open format|bilingual/);
    const st = await (await call('/api/ai-search', { method: 'POST', body: JSON.stringify({ query: 'bartender in downtown st pete' }) })).json() as SearchResult;
    expect(st.interpreted?.area).toBe('downtown-st-pete');
  });

  it('bookings carry who and what for display', async () => {
    const { call, demo } = setup();
    const list = await (await call('/api/bookings', { as: demo('hiring in Tampa') })).json() as { providerName: string; serviceTitle: string }[];
    for (const b of list) { expect(b.providerName).toBeTruthy(); expect(b.serviceTitle).toBeTruthy(); }
  });

  it('owners edit their own profile; nobody else can', async () => {
    const { store, call } = setup();
    const p = [...store.profiles.values()].find((x) => x.handle === 'dj-nova')!;
    const owner = p.ownerAccountId;
    const other = [...store.profiles.values()].find((x) => x.ownerAccountId !== owner)!.ownerAccountId;
    const patch = (as: string, b: unknown) => call('/api/me/profiles/dj-nova', { method: 'PATCH', as, body: JSON.stringify(b) });
    expect((await patch(other, { headline: 'Hijacked' })).status).toBe(403);
    expect((await call('/api/me/profiles/dj-nova', { method: 'PATCH', body: JSON.stringify({ headline: 'x y' }) })).status).toBe(401);
    const r = await patch(owner, { headline: 'Hip hop all night', about: 'New about', areaSlug: 'ybor', travel: { freeRadiusMi: 35, willTravelCityIds: ['c-mia', 'c-mia', 'nope'] } });
    expect(r.status).toBe(200);
    const full = await r.json() as ProfileFull;
    expect(full.headline).toBe('Hip hop all night');
    expect(full.about).toBe('New about');
    expect(full.travel.freeRadiusMi).toBe(35);
    expect(full.travel.willTravelCityIds).toEqual(['c-mia']);
    expect(full.travel.feePerMiCents).toBe(p.travel.feePerMiCents);
    expect((await patch(owner, { avatarUrl: 'https://evil.example/x.jpg' })).status).toBe(400);
  });

  it('services: packages set the price, tiers keep their ids, last one cannot go', async () => {
    const { store, call } = setup();
    const p = [...store.profiles.values()].find((x) => x.handle === 'dj-nova')!;
    const as = p.ownerAccountId;
    const svc = store.services.find((x) => x.profileId === p.id)!;
    const oldIds = svc.packages.map((x) => x.id);
    const put = (b: unknown) => call(`/api/me/profiles/dj-nova/services/${svc.id}`, { method: 'PUT', as, body: JSON.stringify(b) });
    const base = { categorySlug: 'club-dj', title: 'Club sets', description: 'd', pricingMode: 'packages', fromCents: 0, attributes: { genre: 'Hip hop', own_gear: true, junk: 'x' } };
    expect((await put({ ...base, packages: [] })).status).toBe(400);
    const r = await put({ ...base, packages: [
      { name: 'Two hours', priceCents: 30000, durationMin: 120, includes: ['Set'] },
      { name: 'Four hours', priceCents: 50000, durationMin: 240, includes: ['Set', 'Lights'] },
    ] });
    expect(r.status).toBe(200);
    const s2 = (await r.json() as ProfileFull).services.find((x) => x.id === svc.id)!;
    expect(s2.fromCents).toBe(30000);
    expect(s2.packages.map((x) => x.id)).toEqual(oldIds.slice(0, 2));
    expect(s2.packages.map((x) => x.tier)).toEqual(['basic', 'standard']);
    expect(s2.attributes).not.toHaveProperty('junk');
    expect((await call(`/api/me/profiles/dj-nova/services/${svc.id}`, { method: 'DELETE', as })).status).toBe(400);
    const add = await call('/api/me/profiles/dj-nova/services', { method: 'POST', as, body: JSON.stringify({ ...base, title: 'Private parties', pricingMode: 'quote', fromCents: 40000, packages: [] }) });
    expect(add.status).toBe(201);
    expect((await add.json() as ProfileFull).services).toHaveLength(2);
  });

  it('upload a picture, use it as avatar and work, reorder and delete work', async () => {
    const { store, call } = setup();
    const p = [...store.profiles.values()].find((x) => x.handle === 'dj-nova')!;
    const as = p.ownerAccountId;
    const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
    expect((await call('/api/uploads', { method: 'POST', body: JSON.stringify({ dataUrl: png }) })).status).toBe(401);
    expect((await call('/api/uploads', { method: 'POST', as, body: JSON.stringify({ dataUrl: 'data:text/html;base64,PGI+' }) })).status).toBe(400);
    expect((await call('/api/uploads', { method: 'POST', as, body: JSON.stringify({ dataUrl: `data:image/jpeg;base64,${btoa('<html><script>alert(1)</script></html>')}` }) })).status).toBe(400);
    const gps = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/4QCcRXhpZgAATU0AKgAAAAgAAgEPAAIAAAAIAAAAJoglAAQAAAABAAAALgAAAABUZXN0Q2FtAAAEAAEAAgAAAAJOAAAAAAIABQAAAAMAAABkAAMAAgAAAAJXAAAAAAQABQAAAAMAAAB8AAAAAAAAABsAAAABAAAAOQAAAAEAAAAAAAAAAQAAAFIAAAABAAAAGwAAAAEAAAAAAAAAAf/+AA1zZWNyZXQgbm90Zf/bAEMACAYGBwYFCAcHBwkJCAoMFA0MCwsMGRITDxQdGh8eHRocHCAkLicgIiwjHBwoNyksMDE0NDQfJzk9ODI8LjM0Mv/bAEMBCQkJDAsMGA0NGDIhHCEyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMv/AABEIABAAEAMBIgACEQEDEQH/xAAfAAABBQEBAQEBAQAAAAAAAAAAAQIDBAUGBwgJCgv/xAC1EAACAQMDAgQDBQUEBAAAAX0BAgMABBEFEiExQQYTUWEHInEUMoGRoQgjQrHBFVLR8CQzYnKCCQoWFxgZGiUmJygpKjQ1Njc4OTpDREVGR0hJSlNUVVZXWFlaY2RlZmdoaWpzdHV2d3h5eoOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4eLj5OXm5+jp6vHy8/T19vf4+fr/xAAfAQADAQEBAQEBAQEBAAAAAAAAAQIDBAUGBwgJCgv/xAC1EQACAQIEBAMEBwUEBAABAncAAQIDEQQFITEGEkFRB2FxEyIygQgUQpGhscEJIzNS8BVictEKFiQ04SXxFxgZGiYnKCkqNTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqCg4SFhoeIiYqSk5SVlpeYmZqio6Slpqeoqaqys7S1tre4ubrCw8TFxsfIycrS09TV1tfY2dri4+Tl5ufo6ery8/T19vf4+fr/2gAMAwEAAhEDEQA/AM6iiivmz7g//9k=';
    const stored = await (await call('/api/uploads', { method: 'POST', as, body: JSON.stringify({ dataUrl: gps }) })).json() as { url: string };
    const served = new Uint8Array(await (await call(stored.url, { as })).arrayBuffer());
    expect(new TextDecoder('latin1').decode(served)).not.toMatch(/TestCam|Exif/);
    const up = await (await call('/api/uploads', { method: 'POST', as, body: JSON.stringify({ dataUrl: png }) })).json() as { url: string };
    const img = await call(up.url);
    expect(img.status).toBe(200);
    expect(img.headers.get('content-type')).toBe('image/png');
    expect((await call('/api/me/profiles/dj-nova', { method: 'PATCH', as, body: JSON.stringify({ avatarUrl: up.url }) })).status).toBe(200);
    const before = store.portfolio.filter((x) => x.profileId === p.id).length;
    const added = await (await call('/api/me/profiles/dj-nova/portfolio', { method: 'POST', as, body: JSON.stringify({ mediaUrl: up.url, caption: 'New set' }) })).json() as ProfileFull;
    expect(added.portfolio).toHaveLength(before + 1);
    const item = added.portfolio.at(-1)!;
    const moved = await (await call(`/api/me/portfolio/${item.id}`, { method: 'PATCH', as, body: JSON.stringify({ position: 0, caption: 'Newest set' }) })).json() as ProfileFull;
    expect(moved.portfolio[0]!.caption).toBe('Newest set');
    const other = [...store.accounts.values()].find((a) => a.id !== as)!.id;
    expect((await call(`/api/me/portfolio/${item.id}`, { method: 'DELETE', as: other })).status).toBe(403);
    const gone = await (await call(`/api/me/portfolio/${item.id}`, { method: 'DELETE', as })).json() as ProfileFull;
    expect(gone.portfolio).toHaveLength(before);
  });

  it('shortlists: add, note, remove, delete; Business only', async () => {
    const { call, demo } = setup();
    const as = demo('Business');
    const lists0 = await (await call('/api/shortlists', { as })).json() as { name: string; items: unknown[] }[];
    expect(lists0.map((l) => l.name)).toEqual(['Friday residency', "New Year's Eve"]);
    expect((await call('/api/shortlists/Weddings/tasha-okafor', { method: 'POST', as: demo('hiring in Tampa') })).status).toBe(402);
    await call('/api/shortlists/Weddings/tasha-okafor', { method: 'POST', as });
    const lists = await (await call('/api/shortlists/Weddings/tasha-okafor', { method: 'POST', as })).json() as { name: string; items: { note: string; profile: { handle: string } }[] }[];
    expect(lists.find((l) => l.name === 'Weddings')!.items).toHaveLength(1);
    const noted = await (await call('/api/shortlists/Weddings/tasha-okafor', { method: 'PUT', as, body: JSON.stringify({ note: 'Call Monday' }) })).json() as typeof lists;
    expect(noted.find((l) => l.name === 'Weddings')!.items[0]!.note).toBe('Call Monday');
    const removed = await (await call('/api/shortlists/Weddings/tasha-okafor', { method: 'DELETE', as })).json() as typeof lists;
    expect(removed.find((l) => l.name === 'Weddings')!.items).toHaveLength(0);
    const left = await (await call('/api/shortlists/Weddings', { method: 'DELETE', as })).json() as typeof lists;
    expect(left.some((l) => l.name === 'Weddings')).toBe(false);
  });

  it('gig call applications: only the author, with Business, sees and sorts them', async () => {
    const { store, call, demo } = setup();
    const as = demo('Business');
    const feed = await (await call('/api/feed', { as })).json() as { id: string; mine: boolean }[];
    const mine = feed.filter((p) => p.mine);
    expect(mine.length).toBe(2);
    const someoneElses = feed.find((p) => !p.mine && store.posts.find((x) => x.id === p.id)!.kind === 'gig_call')!;
    expect((await call(`/api/feed/${someoneElses.id}/applications`, { as })).status).toBe(403);
    const apps = await (await call(`/api/feed/${mine[0]!.id}/applications`, { as })).json() as { id: string; status: string }[];
    expect(apps.length).toBeGreaterThan(0);
    const r = await call(`/api/applications/${apps[1]!.id}/status`, { method: 'POST', as, body: JSON.stringify({ status: 'declined' }) });
    expect((await r.json() as { status: string }).status).toBe('declined');
    // Without Business the author is told to upgrade.
    store.accounts.get(as)!.plans.delete('business');
    expect((await call(`/api/feed/${mine[0]!.id}/applications`, { as })).status).toBe(402);
  });

  it('city pages: around keeps the viewer where they are; travelsTo needs Passport', async () => {
    const { call } = setup();
    const r = await (await call(`/api/search?${near(TAMPA)}&around=${MIAMI.lat},${MIAMI.lng}&preview=1`)).json() as SearchResult;
    expect(r.results.length).toBeGreaterThan(0);
    expect(r.results.every((x) => x.cityId === 'c-mia')).toBe(true);
    // Viewer is in Tampa without Passport: Miami talent are previews unless they chose Tampa with Passport.
    expect(r.results.some((x) => x.access === 'preview')).toBe(true);
    const t = await (await call(`/api/search?${near(TAMPA)}&travelsTo=c-tpa&preview=1`)).json() as SearchResult;
    expect(t.results.length).toBeGreaterThan(0);
    expect(t.results.every((x) => x.cityId !== 'c-tpa')).toBe(true);
  });

  it('work wall, venue page, recommendations and replies', async () => {
    const { call, demo } = setup();
    const work = await (await call(`/api/work?${near(TAMPA)}`)).json() as { item: { mediaUrl: string } }[];
    expect(work.every((x) => x.item.mediaUrl)).toBe(true);
    const v = await (await call(`/api/venues/v-ritz?${near(TAMPA)}`)).json() as { venue: { name: string } };
    expect(v.venue.name).toBe('The Ritz Ybor');
    const recs = await (await call(`/api/recommendations?${near(TAMPA)}`)).json() as unknown[];
    expect(recs.length).toBeGreaterThan(0);
    const feed = await (await call(`/api/feed?${near(TAMPA)}&kind=question`)).json() as { id: string; replyCount: number }[];
    const q = feed[0]!;
    const before = await (await call(`/api/feed/${q.id}/replies`)).json() as unknown[];
    expect(before.length).toBe(q.replyCount);
    expect((await call(`/api/feed/${q.id}/replies`, { method: 'POST', body: JSON.stringify({ body: 'Try Saltmarsh' }) })).status).toBe(401);
    const r = await call(`/api/feed/${q.id}/replies`, { method: 'POST', as: demo('hiring in Tampa'), body: JSON.stringify({ body: 'Try Saltmarsh' }) });
    expect(r.status).toBe(201);
    expect((await (await call(`/api/feed/${q.id}/replies`)).json() as unknown[]).length).toBe(before.length + 1);
  });
});

describe('comments on work', () => {
  it('every seeded count has comments behind it, never from the owner', () => {
    const { store } = setup();
    for (const it of store.portfolio) {
      const mine = store.comments.filter((x) => x.itemId === it.id);
      expect(mine.length).toBe(it.commentCount);
      const owner = store.profiles.get(it.profileId)!.ownerAccountId;
      expect(mine.every((x) => x.authorAccountId !== owner)).toBe(true);
      expect(new Set(mine.map((x) => x.body)).size).toBe(mine.length);
    }
    expect(store.comments.length).toBeGreaterThan(50);
  });
  it('signed in people comment; the author or the work owner can remove it', async () => {
    const { store, call, demo } = setup();
    const it = store.portfolio[0]!;
    const owner = store.profiles.get(it.profileId)!.ownerAccountId;
    const other = [...store.accounts.values()].find((a) => a.id !== owner && !a.seed)?.id ?? demo('');
    expect((await call(`/api/portfolio/${it.id}/comments`, { method: 'POST', body: JSON.stringify({ body: 'Hi' }) })).status).toBe(401);
    const before = it.commentCount;
    const r = await call(`/api/portfolio/${it.id}/comments`, { method: 'POST', as: other, body: JSON.stringify({ body: 'Great light.' }) });
    expect(r.status).toBe(201);
    const made = await r.json() as { id: string; mine: boolean };
    expect(made.mine).toBe(true);
    expect(it.commentCount).toBe(before + 1);
    const list = await (await call(`/api/portfolio/${it.id}/comments`)).json() as { body: string }[];
    expect(list.at(-1)!.body).toBe('Great light.');
    expect((await call(`/api/comments/${made.id}`, { method: 'DELETE', as: owner })).status).toBe(200);
    expect(it.commentCount).toBe(before);
  });
});

describe('talent-side money features', () => {
  const owner = (store: ReturnType<typeof buildSeed>, handle: string) => [...store.profiles.values()].find((p) => p.handle === handle)!;
  it('talent make and remove their own deals; titles are written for them', async () => {
    const { store, call } = setup();
    const p = owner(store, 'tasha-okafor');
    store.deals = store.deals.filter((d) => d.profileId !== p.id);
    const svc = store.services.find((x) => x.profileId === p.id && x.packages.length)!;
    const as = p.ownerAccountId;
    const bad = await call('/api/me/profiles/tasha-okafor/deals', { method: 'POST', as, body: JSON.stringify({ kind: 'bundle', serviceId: svc.id, buy: 2, pay: 2 }) });
    expect(bad.status).toBe(400);
    const r = await call('/api/me/profiles/tasha-okafor/deals', { method: 'POST', as, body: JSON.stringify({ kind: 'bundle', serviceId: svc.id, buy: 3, pay: 2 }) });
    expect(r.status).toBe(201);
    const full = await r.json() as ProfileFull;
    expect(full.deals[0]!.title).toMatch(/^Book 3, pay for 2/);
    expect(full.hasDeal).toBe(true);
    for (const pct of [10, 15]) expect((await call('/api/me/profiles/tasha-okafor/deals', { method: 'POST', as, body: JSON.stringify({ kind: 'percent_off', pct }) })).status).toBe(201);
    expect((await call('/api/me/profiles/tasha-okafor/deals', { method: 'POST', as, body: JSON.stringify({ kind: 'member_only', pct: 10 }) })).status).toBe(409);
    expect((await call(`/api/me/deals/${full.deals[0]!.id}`, { method: 'DELETE', as: 'acc-2' })).status).toBe(403);
    expect((await call(`/api/me/deals/${full.deals[0]!.id}`, { method: 'DELETE', as })).status).toBe(200);
  });
  it('rentals only in rental categories, editable by the owner', async () => {
    const { store, call } = setup();
    const p = owner(store, 'tasha-okafor'); const as = p.ownerAccountId;
    const item = { categoryId: 'cat-photography', name: 'Softbox kit', dayPriceCents: 4000 };
    expect((await call('/api/me/profiles/tasha-okafor/rentals', { method: 'POST', as, body: JSON.stringify(item) })).status).toBe(400);
    const r = await call('/api/me/profiles/tasha-okafor/rentals', { method: 'POST', as, body: JSON.stringify({ ...item, categoryId: 'cat-lighting-rental' }) });
    expect(r.status).toBe(201);
    const made = (await r.json() as ProfileFull).rentals.find((x) => x.name === 'Softbox kit')!;
    expect(made.depositCents).toBe(0);
    const put = await call(`/api/me/rentals/${made.id}`, { method: 'PUT', as, body: JSON.stringify({ ...item, categoryId: 'cat-lighting-rental', dayPriceCents: 5000, quantity: 2 }) });
    expect((await put.json() as ProfileFull).rentals.find((x) => x.id === made.id)!.dayPriceCents).toBe(5000);
    expect((await call(`/api/me/rentals/${made.id}`, { method: 'DELETE', as })).status).toBe(200);
  });
  it('featured: a limited number of spots per subcategory and city; buying again extends', async () => {
    const { store, call } = setup();
    const p = owner(store, 'tasha-okafor'); const as = p.ownerAccountId;
    const cat = store.services.find((x) => x.profileId === p.id)!.categoryId;
    store.featured = store.featured.filter((f) => f.categoryId !== cat);
    const buy = (who: string, h: string, weeks = 1) => call(`/api/me/profiles/${h}/featured`, { method: 'POST', as: who, body: JSON.stringify({ categoryId: cat, weeks, card: '4242424242424242' }) });
    const r = await buy(as, 'tasha-okafor', 2);
    expect(r.status).toBe(200);
    const out = await r.json() as { options: { categoryId: string; mine: { endsOn: string } | null; taken: number }[]; chargedCents: number };
    expect(out.chargedCents).toBe(2 * 2500);
    const first = out.options.find((o) => o.categoryId === cat)!;
    expect(first.taken).toBe(1);
    const again = await (await buy(as, 'tasha-okafor', 1)).json() as typeof out;
    expect(again.options.find((o) => o.categoryId === cat)!.mine!.endsOn > first.mine!.endsOn).toBe(true);
    // fill the other spots with fake holders, then a new buyer is refused
    for (const k of [2, 3]) store.featured.push({ profileId: `x-${k}`, categoryId: cat, cityId: p.cityId, position: k });
    const other = [...store.profiles.values()].find((x) => x.id !== p.id && x.cityId === p.cityId && store.services.some((v) => v.profileId === x.id && v.categoryId === cat));
    if (other) expect((await buy(other.ownerAccountId, other.handle)).status).toBe(409);
    expect((await call('/api/search?category=' + store.categories.find((x) => x.id === cat)!.slug + '&near=tampa')).status).toBe(200);
  });
});

describe('notifications', () => {
  it('seeded activity shows up for the people it happened to, three unread at most', async () => {
    const { store, call } = setup();
    expect(store.notifications.length).toBeGreaterThan(50);
    const acc = store.notifications[0]!.accountId;
    const r = await (await call('/api/notifications', { as: acc })).json() as { unread: number; items: { read: boolean }[] };
    expect(r.unread).toBeGreaterThan(0);
    expect(r.unread).toBeLessThanOrEqual(3);
    expect((await call('/api/notifications')).status).toBe(401);
  });
  it('a booking request and its answer notify the other side, never the actor; mark read', async () => {
    const { store, call } = setup();
    const prov = [...store.profiles.values()].find((p) => p.handle === 'tasha-okafor')!;
    const svc = store.services.find((x) => x.profileId === prov.id && x.packages.length)!;
    const me = [...store.accounts.values()].find((a) => a.id !== prov.ownerAccountId && a.plans.has('passport'))!.id;
    const unread = async (as: string) => ((await (await call('/api/notifications', { as })).json()) as { unread: number }).unread;
    await call('/api/notifications/read', { method: 'POST', as: prov.ownerAccountId, body: '{}' });
    await call('/api/notifications/read', { method: 'POST', as: me, body: '{}' });
    const bk = await call(`/api/bookings?near=27.95,-82.46`, { method: 'POST', as: me, body: JSON.stringify({ providerHandle: 'tasha-okafor', serviceId: svc.id, packageId: svc.packages[0]!.id, eventDate: '2027-03-06' }) });
    expect(bk.status).toBe(201);
    const id = (await bk.json() as { id: string }).id;
    expect(await unread(prov.ownerAccountId)).toBe(1);
    expect(await unread(me)).toBe(0);
    await call(`/api/bookings/${id}/accept`, { method: 'POST', as: prov.ownerAccountId });
    const mine = await (await call('/api/notifications', { as: me })).json() as { unread: number; items: { text: string; link: string }[] };
    expect(mine.unread).toBe(1);
    expect(mine.items[0]!.text).toMatch(/accepted your booking for Mar 6/);
    expect(mine.items[0]!.link).toBe(`/bookings/${id}`);
    expect(await (await call('/api/notifications/read', { method: 'POST', as: me, body: '{}' })).json()).toEqual({ unread: 0 });
  });
});

describe('results and invite links', () => {
  it('counts sessions per front end and invite; the deciding number is talent sign-ups per 100 visits; admin only', async () => {
    const { store, call } = setup();
    const admin = [...store.accounts.values()].find((a) => a.isAdmin)!.id;
    const ev = (frontend: string, sessionId: string, name: string, extra: object = {}) =>
      call('/api/events', { method: 'POST', body: JSON.stringify({ frontend, sessionId, name, ...extra }) });
    for (let i = 0; i < 4; i++) await ev('nightlife', `sess-night-${i}`, 'visit', i < 2 ? { invite: 'nightlife-open' } : {});
    await ev('nightlife', 'sess-night-0', 'visit', { invite: 'nightlife-open' }); // same session twice counts once
    await ev('nightlife', 'sess-night-0', 'signup', { props: { talent: true } });
    await ev('nightlife', 'sess-night-3', 'signup', { props: { talent: false } });
    expect((await call('/api/admin/results', { as: 'acc-1' })).status).toBe(403);
    const r = await (await call('/api/admin/results', { as: admin })).json() as { frontends: { frontend: string; visits: number; signups: number; talentSignups: number; talentPer100: number }[]; invites: { code: string; visits: number; talentSignups: number }[] };
    const n = r.frontends.find((x) => x.frontend === 'nightlife')!;
    expect(n).toMatchObject({ visits: 4, signups: 2, talentSignups: 1, talentPer100: 25 });
    expect(r.invites.find((x) => x.code === 'nightlife-open')).toMatchObject({ visits: 2, talentSignups: 1 });
    const made = await call('/api/admin/invites', { method: 'POST', as: admin, body: JSON.stringify({ frontend: 'artist', label: 'Spring photographers' }) });
    expect(made.status).toBe(201);
    expect((await made.json() as { code: string }).code).toBe('artist-spring-photographers');
  });
});

describe('availability', () => {
  it('busy days: marked by hand or booked; the public sees only busy; requests on a busy day are refused', async () => {
    const { store, call } = setup();
    const p = [...store.profiles.values()].find((x) => x.handle === 'tasha-okafor')!;
    const owner = p.ownerAccountId;
    const svc = store.services.find((x) => x.profileId === p.id && x.packages.length)!;
    const hirer = [...store.accounts.values()].find((a) => a.id !== owner && a.plans.has('passport'))!.id;
    const pub = await (await call('/api/profiles/tasha-okafor/availability')).json() as { busy: string[]; manual?: string[] };
    expect(pub.busy.length).toBeGreaterThan(0);
    expect(pub.manual).toBeUndefined();
    const put = await call('/api/me/profiles/tasha-okafor/availability', { method: 'PUT', as: owner, body: JSON.stringify({ busy: ['2027-05-01'] }) });
    expect((await put.json() as { manual: string[] }).manual).toEqual(['2027-05-01']);
    expect((await call('/api/me/profiles/tasha-okafor/availability', { method: 'PUT', as: hirer, body: JSON.stringify({ busy: [] }) })).status).toBe(403);
    const req = (d: string) => JSON.stringify({ providerHandle: 'tasha-okafor', serviceId: svc.id, packageId: svc.packages[0]!.id, eventDate: d });
    const pv = await (await call('/api/bookings/preview?near=27.95,-82.46', { method: 'POST', as: hirer, body: req('2027-05-01') })).json() as { dateBusy: boolean };
    expect(pv.dateBusy).toBe(true);
    const refused = await call('/api/bookings?near=27.95,-82.46', { method: 'POST', as: hirer, body: req('2027-05-01') });
    expect(refused.status).toBe(409);
    // an accepted booking blocks its day; declining with markBusy marks the day by hand
    const ok = await call('/api/bookings?near=27.95,-82.46', { method: 'POST', as: hirer, body: req('2027-05-04') });
    const id = (await ok.json() as { id: string }).id;
    await call(`/api/bookings/${id}/accept`, { method: 'POST', as: owner });
    expect(((await (await call('/api/profiles/tasha-okafor/availability')).json()) as { busy: string[] }).busy).toContain('2027-05-04');
    const two = await (await call('/api/bookings?near=27.95,-82.46', { method: 'POST', as: hirer, body: req('2027-05-11') })).json() as { id: string };
    await call(`/api/bookings/${two.id}/decline`, { method: 'POST', as: owner, body: JSON.stringify({ markBusy: true }) });
    const mine = await (await call('/api/profiles/tasha-okafor/availability', { as: owner })).json() as { manual: string[]; booked: string[] };
    expect(mine.manual).toContain('2027-05-11');
    expect(mine.booked).toContain('2027-05-04');
  });
});

describe('the team: reports and categories', () => {
  it('reports: one open report per person; three people hide the profile; the team hides or clears it', async () => {
    const { store, call } = setup();
    const admin = [...store.accounts.values()].find((a) => a.isAdmin)!.id;
    const p = [...store.profiles.values()].find((x) => x.handle === 'dj-juno')!;
    const others = [...store.accounts.values()].filter((a) => a.id !== p.ownerAccountId && !a.isAdmin).slice(0, 3).map((a) => a.id);
    const report = (as: string) => call('/api/profiles/dj-juno/report', { method: 'POST', as, body: JSON.stringify({ reason: 'spam', note: 'Selling followers' }) });
    expect((await report(others[0]!)).status).toBe(201);
    expect((await report(others[0]!)).status).toBe(409);
    expect((await call('/api/admin/reports', { as: others[0] })).status).toBe(403);
    await report(others[1]!);
    expect(p.status).not.toBe('hidden');
    await report(others[2]!);
    expect(p.status).toBe('hidden');
    expect((await call('/api/profiles/dj-juno')).status).toBe(404);
    const list = await (await call('/api/admin/reports', { as: admin })).json() as { id: string; kind: string; openOnTarget: number; targetHidden: boolean }[];
    expect(list[0]).toMatchObject({ kind: 'profile', openOnTarget: 3, targetHidden: true });
    await call(`/api/admin/reports/${list[0]!.id}`, { method: 'POST', as: admin, body: JSON.stringify({ action: 'dismiss' }) });
    expect(p.status).toBe('active');
    expect(store.reports.all().every((r) => r.status === 'dismissed')).toBe(true);
  });
  it('categories: the team adds one and turns a branch off; other stores are untouched', async () => {
    const { store, call } = setup();
    const admin = [...store.accounts.values()].find((a) => a.isAdmin)!.id;
    const r = await call('/api/admin/categories', { method: 'POST', as: admin, body: JSON.stringify({ parentId: 'cat-djs', name: 'Silent disco' }) });
    expect(r.status).toBe(201);
    const made = await r.json() as { id: string; group: string };
    expect(made.group).toBe('nightlife');
    await call('/api/admin/categories/cat-djs', { method: 'PATCH', as: admin, body: JSON.stringify({ active: false }) });
    const cats = await (await call('/api/categories')).json() as { id: string; active: boolean }[];
    expect(cats.find((x) => x.id === made.id)!.active).toBe(false);
    expect(setup().store.categories.some((x) => x.id === made.id)).toBe(false);
    expect((await call(`/api/search?category=silent-disco&near=tampa`)).status).toBe(200);
  });
});

describe('verification', () => {
  it('a person confirms a phone and passes the ID check, sends it, and the team approves', async () => {
    const { store, call } = setup();
    const admin = [...store.accounts.values()].find((a) => a.isAdmin)!.id;
    const p = [...store.profiles.values()].find((x) => !x.verified && x.kind === 'person')!;
    const as = p.ownerAccountId; const base = `/api/me/profiles/${p.handle}/verification`;
    expect((await call(`${base}/submit`, { method: 'POST', as })).status).toBe(409);
    const sent = await (await call(`${base}/phone`, { method: 'POST', as, body: JSON.stringify({ phone: '(813) 555-0142' }) })).json() as { demoCode: string; phoneLast4: string };
    expect(sent.phoneLast4).toBe('0142');
    expect((await call(`${base}/phone/confirm`, { method: 'POST', as, body: JSON.stringify({ code: '000000' }) })).status).toBe(400);
    expect((await call(`${base}/phone/confirm`, { method: 'POST', as, body: JSON.stringify({ code: sent.demoCode }) })).status).toBe(200);
    await call(`${base}/id`, { method: 'POST', as });
    const sub = await (await call(`${base}/submit`, { method: 'POST', as })).json() as { status: string };
    expect(sub.status).toBe('pending');
    const queue = await (await call('/api/admin/verifications', { as: admin })).json() as { profile: { handle: string } }[];
    expect(queue.map((x) => x.profile.handle)).toContain(p.handle);
    await call(`/api/admin/verifications/${p.handle}`, { method: 'POST', as: admin, body: JSON.stringify({ action: 'approve' }) });
    expect(p.verified).toBe(true);
    expect(JSON.stringify(await (await call(`${base}`, { as })).json())).not.toContain('8135550142');
  });
  it('a business gives its Sunbiz number instead of an ID', async () => {
    const { store, call } = setup();
    const p = [...store.profiles.values()].find((x) => !x.verified && x.kind === 'business')!;
    const as = p.ownerAccountId; const base = `/api/me/profiles/${p.handle}/verification`;
    expect((await call(`${base}/id`, { method: 'POST', as })).status).toBe(400);
    expect((await call(`${base}/business`, { method: 'POST', as, body: JSON.stringify({ number: 'L21000123456' }) })).status).toBe(200);
  });
});

describe('AI search reads more', () => {
  const now = new Date('2026-11-24T15:00:00Z'); // a Tuesday
  it('dates: weekdays, tonight, NYE, month names, Spanish', () => {
    expect(findDate('dj this saturday', now)!.date).toBe('2026-11-28');
    expect(findDate('dj next saturday', now)!.date).toBe('2026-12-05');
    expect(findDate('bartender tonight', now)!.date).toBe('2026-11-24');
    expect(findDate("photographer for new year's eve", now)!.date).toBe('2026-12-31');
    expect(findDate('dec 12th wedding', now)!.date).toBe('2026-12-12');
    expect(findDate('fotógrafo para el 15 de enero', now)!.date).toBe('2027-01-15');
    expect(findDate('anyone good', now)).toBeNull();
  });
  it('reads sort, must-haves, other cities and Spanish requests', () => {
    const s = buildSeed();
    const a = interpret('cheapest verified reggaeton DJ in Ybor this saturday with a deal', s, now);
    expect(a).toMatchObject({ category: 'djs', sort: 'price', verified: true, hasDeal: true, date: '2026-11-28', area: 'ybor' });
    expect(a.attrs.genre).toBe('Latin');
    const b = interpret('fotógrafo de bodas que hable español en Miami', s, now);
    expect(b).toMatchObject({ category: 'wedding-photography', cityId: 'c-mia' });
    expect(b.lang).toBe('es');
    expect(b.leftover).not.toMatch(/hable|espa/);
  });
  it('reads budgets in English and Spanish, and says what it understood in the reader’s language', () => {
    const s = buildSeed();
    const cents = (q: string) => interpret(q, s, now).maxPriceCents;
    expect(cents('dj under $2k')).toBe(200000);
    expect(cents('photographer up to 1,500')).toBe(150000);
    expect(cents('dj budget of 800')).toBe(80000);
    expect(cents('dj hasta $2 mil')).toBe(200000);
    expect(cents('fotógrafo por menos de 1.500 dólares')).toBe(150000);
    expect(cents('banda máximo 900')).toBe(90000);
    expect(cents('dj para 150 personas')).toBeUndefined();
    const es = interpret('fotógrafo de bodas reggaetón hasta 2 mil que hable español', s, now, 'es');
    expect(es.summary).toBe('Fotografía: Bodas, hasta $2,000, Latina, habla español');
    expect(es.leftover ?? '').not.toMatch(/hasta|mil|d[oó]lares/);
    expect(interpret('wedding photographer under 2k', s, now, 'en').summary).toBe('Photography: Wedding, up to $2,000');
    for (const [q, slug] of [['videógrafo', 'videography'], ['animador para quinceañera', 'hosts'], ['música en vivo', 'live-music'], ['retratos', 'portrait-photography'], ['estudio de grabación', 'recording-studio']] as const)
      expect(interpret(q, s, now, 'es').category, q).toBe(slug);
  });
  it('a date drops talent who are busy that day', async () => {
    const { store, call } = setup();
    const day = store.busy.all()[0]!.date;
    const busyOne = store.profiles.get(store.busy.all()[0]!.profileId)!;
    const r = await (await call(`/api/search?near=tampa&preview=1&date=${day}&limit=100`)).json() as SearchResult;
    expect(r.results.some((x) => x.handle === busyOne.handle)).toBe(false);
  });
});

describe('the recommendations feed', () => {
  it('one per person and no repeated words', async () => {
    const { call } = setup();
    const r = await (await call('/api/recommendations?near=tampa&limit=30')).json() as { rec: { body: string }; profile: { id: string } }[];
    expect(r.length).toBeGreaterThan(5);
    expect(new Set(r.map((x) => x.profile.id)).size).toBe(r.length);
    expect(new Set(r.map((x) => x.rec.body)).size).toBe(r.length);
  });
});

describe('messages', () => {
  it('finished sample bookings have their conversation; the talent sees who they talk to', async () => {
    const { store, call } = setup();
    const done = store.bookings.all().filter((b) => b.seed && b.status === 'completed');
    expect(done.every((b) => store.messages.some((m) => m.threadId === b.threadId))).toBe(true);
    const b = done[0]!;
    const owner = store.profiles.get(b.providerProfileId)!.ownerAccountId;
    const ts = await (await call('/api/threads', { as: owner })).json() as { id: string; other: { name: string }; last: { body: string } | null }[];
    const t = ts.find((x) => x.id === b.threadId)!;
    expect(t.other.name).not.toBe(store.profiles.get(b.providerProfileId)!.name);
    expect(t.last?.body.length).toBeGreaterThan(5);
  });
});

describe('venue pages', () => {
  it('one recommendation per person, no repeated words', async () => {
    const { call } = setup();
    const r = await (await call('/api/venues/v-ritz?near=tampa')).json() as { recommendations: { rec: { body: string }; profile: { id: string } }[] };
    expect(new Set(r.recommendations.map((x) => x.rec.body)).size).toBe(r.recommendations.length);
    expect(new Set(r.recommendations.map((x) => x.profile.id)).size).toBe(r.recommendations.length);
  });
});

describe('payments (fake processor)', () => {
  const C = { ok: '4242424242424242', declined: '4000000000000002', check: '4000002500003155', fraud: '4000000000000259' };
  const H = 3600 * 1000;
  async function booked(card?: string, eventDate = '2027-03-05') {
    const t = setup();
    const { call, store, demo } = t;
    const hirer = demo('hiring in Tampa');
    const admin = [...store.accounts.values()].find((a) => a.isAdmin)!.id;
    const s = (await (await call(`/api/search?category=club-dj&${near(TAMPA)}`)).json()) as SearchResult;
    const dj = (await (await call(`/api/profiles/${s.results[0]!.handle}?${near(TAMPA)}`)).json()) as ProfileFull;
    const svc = dj.services.find((x) => x.packages.length)!;
    if (eventDate === 'soon') {
      // A free day 2–6 days out (inside the late-cancel window); the seed blocks some days near today.
      const busy = new Set(((await (await call(`/api/profiles/${dj.handle}/availability`)).json()) as { busy: string[] }).busy);
      eventDate = [2, 3, 4, 5, 6].map((d) => new Date(Date.now() + d * 24 * 3600_000).toISOString().slice(0, 10)).find((d) => !busy.has(d))!;
    }
    const req = { providerHandle: dj.handle, serviceId: svc.id, packageId: svc.packages[0]!.id, eventDate, venueId: 'v-ritz' };
    const b = await (await call(`/api/bookings?${near(TAMPA)}`, { method: 'POST', body: JSON.stringify(req), as: hirer })).json() as { id: string; price: { totalCents: number; providerCents: number } };
    const owner = store.profiles.get(dj.id)!.ownerAccountId;
    await call(`/api/bookings/${b.id}/accept`, { method: 'POST', as: owner });
    const pay = (c: string) => call(`/api/bookings/${b.id}/pay`, { method: 'POST', as: hirer, body: JSON.stringify({ agreeTerms: true, card: c }) });
    if (card) expect((await pay(card)).status).toBe(200);
    const get = async (as = hirer) => (await (await call(`/api/bookings/${b.id}`, { as })).json()) as { status: string; money: { payment: { status: string; card: unknown } | null; payout: { status: string; amountCents: number } | null; canReportProblem: boolean } | null };
    const clock = async (hours: number) => (await (await call('/api/admin/money/clock', { method: 'POST', as: admin, body: JSON.stringify({ hours }) })).json()) as { reconcile: { matches: boolean }; disputes: { id: string; status: string }[] };
    const bank = () => call(`/api/me/profiles/${dj.handle}/payouts/bank`, { method: 'POST', as: owner, body: JSON.stringify({ routing: '110000000', account: '000123456789' }) });
    return { ...t, hirer, owner, admin, dj, b, pay, get, clock, bank };
  }

  it('declined card: nothing changes; 4242 pays and confirms; the talent is paid 72 h after the job', async () => {
    const { pay, get, call, owner, b, clock, bank, dj, store } = await booked();
    const no = await pay(C.declined);
    expect(no.status).toBe(402);
    expect((await get()).status).toBe('accepted');
    const yes = await (await pay(C.ok)).json() as { payment: { status: string; card: { last4: string } } };
    expect(yes.payment).toMatchObject({ status: 'paid', card: { last4: '4242' } });
    expect((await get()).status).toBe('confirmed');
    expect((await get(owner)).money!.payment!.card).toBeNull(); // the talent never sees the client's card
    await call(`/api/bookings/${b.id}/complete`, { method: 'POST', as: owner });
    expect((await get()).money!.payout).toMatchObject({ status: 'scheduled', amountCents: b.price.providerCents });
    expect((await clock(72)).reconcile.matches).toBe(true);
    expect((await get()).money!.payout!.status).toBe('scheduled'); // no bank yet
    const page = await (await bank()).json() as { payee: { ready: boolean }; totals: { paid: number } };
    expect(page.payee.ready).toBe(true);
    expect(page.totals.paid).toBe(b.price.providerCents);
    expect(store.notifications.some((n) => n.accountId === owner && n.text.startsWith('You were paid'))).toBe(true);
    expect(dj.handle).toBeTruthy();
  });

  it('only listed test cards, never a token, on the fake processor', async () => {
    const { pay, call, b, hirer } = await booked();
    expect((await pay('4111111111111111')).status).toBe(400);
    expect((await call(`/api/bookings/${b.id}/pay`, { method: 'POST', as: hirer, body: JSON.stringify({ agreeTerms: true, token: 'pm_123' }) })).status).toBe(400);
    const mode = await (await call('/api/payments/mode')).json() as { livemode: boolean; testCards: unknown[] };
    expect(mode.livemode).toBe(false); expect(mode.testCards).toHaveLength(6);
  });

  it('the bank-check card confirms only after the check passes', async () => {
    const { pay, get, call, hirer } = await booked();
    const r = await (await pay(C.check)).json() as { payment: { id: string; status: string } };
    expect(r.payment.status).toBe('needs_bank_check');
    expect((await get()).status).toBe('accepted');
    const done = await call(`/api/payments/${r.payment.id}/bank-check`, { method: 'POST', as: hirer, body: JSON.stringify({ approve: true }) });
    expect(done.status).toBe(200);
    expect((await get()).status).toBe('confirmed');
  });

  it('a bank check approved after the booking was cancelled charges nothing', async () => {
    const { pay, get, call, hirer, b, clock } = await booked();
    const r = await (await pay(C.check)).json() as { payment: { id: string; status: string } };
    expect(r.payment.status).toBe('needs_bank_check');
    expect((await call(`/api/bookings/${b.id}/cancel`, { method: 'POST', as: hirer, body: '{}' })).status).toBe(200);
    expect((await get()).status).toBe('cancelled');
    const late = await call(`/api/payments/${r.payment.id}/bank-check`, { method: 'POST', as: hirer, body: JSON.stringify({ approve: true }) });
    expect(late.status).toBe(409);
    expect(((await late.json()) as { error: string }).error).toBe('booking_not_open');
    const after = await get();
    expect(after.status).toBe('cancelled');
    expect(after.money?.payment?.status).toBe('failed');
    expect(after.money?.payout ?? null).toBeNull();
    expect((await clock(1)).reconcile.matches).toBe(true);
  });

  it('a late cancel by the client: the preview and the refund agree', async () => {
    const { call, b, hirer, get } = await booked(C.ok, 'soon');
    const prev = await (await call(`/api/bookings/${b.id}/cancel-preview`, { as: hirer })).json() as { refundCents: number; talentKeepsCents: number };
    expect(prev.refundCents).toBe(Math.round(b.price.providerCents / 2));
    expect(prev.talentKeepsCents).toBe(b.price.providerCents - prev.refundCents);
    await call(`/api/bookings/${b.id}/cancel`, { method: 'POST', as: hirer });
    const after = await get();
    expect(after.status).toBe('cancelled');
    expect(after.money!.payment!.status).toBe('partly_refunded');
  });

  it('cancellation presets: the pro picks one, the booking keeps the terms it was paid under', async () => {
    const { call, b, hirer, owner, dj, pay } = await booked(undefined, 'soon');
    const edit = (cancelPolicy: string) => call(`/api/me/profiles/${dj.handle}`, { method: 'PATCH', as: owner, body: JSON.stringify({ cancelPolicy }) });
    expect((await edit('lenient')).status).toBe(400);
    expect(((await (await edit('strict')).json()) as ProfileFull).cancelPolicy).toBe('strict');
    const before = await (await call(`/api/bookings/${b.id}`, { as: hirer })).json() as { cancelTerms: { code: string; lateKeepPct: number } };
    expect(before.cancelTerms).toMatchObject({ code: 'strict', fullRefundDays: 14, lateKeepPct: 100 });
    expect((await pay(C.ok)).status).toBe(200);
    await edit('flexible'); // later changes don't touch a paid booking
    const after = await (await call(`/api/bookings/${b.id}`, { as: hirer })).json() as { cancelTerms: { code: string } };
    expect(after.cancelTerms.code).toBe('strict');
    // Strict, a few days out: nothing back for the client; the pro keeps their price; our fee is kept.
    const prev = await (await call(`/api/bookings/${b.id}/cancel-preview`, { as: hirer })).json() as { refundCents: number; talentKeepsCents: number };
    expect(prev).toMatchObject({ refundCents: 0, talentKeepsCents: b.price.providerCents });
    // The pro cancelling instead gives everything back, our fee included.
    const byPro = await (await call(`/api/bookings/${b.id}/cancel-preview`, { as: owner })).json() as { refundCents: number };
    expect(byPro.refundCents).toBe(b.price.totalCents);
    const mode = await (await call('/api/payments/mode')).json() as { cancelPolicies: { code: string }[]; refundFeeOnClientCancel: boolean };
    expect(mode.cancelPolicies.map((x) => x.code)).toEqual(['flexible', 'moderate', 'strict']);
    expect(mode.refundFeeOnClientCancel).toBe(false);
  });

  it('a talent who cancels a paid gig within 7 days owes $25, taken from their next payout', async () => {
    const { call, b, hirer, owner, admin, dj, clock, bank } = await booked(C.ok, 'soon');
    await bank();
    type Prev = { lateFeeCents: number; refundCents: number };
    expect((await (await call(`/api/bookings/${b.id}/cancel-preview`, { as: owner })).json()) as Prev).toMatchObject({ lateFeeCents: 2500, refundCents: b.price.totalCents });
    expect(((await (await call(`/api/bookings/${b.id}/cancel-preview`, { as: hirer })).json()) as Prev).lateFeeCents).toBe(0);
    expect((await call(`/api/bookings/${b.id}/cancel`, { method: 'POST', as: owner })).status).toBe(200);
    const owes = `receivable:talent:${dj.id}`;
    const m = (await (await call('/api/admin/money', { as: admin })).json()) as AdminMoney;
    expect(m.lateFees).toEqual([expect.objectContaining({ bookingId: b.id, cents: 2500, owedNowCents: 2500 })]);
    expect(m.balances[owes]).toBe(2500);
    // Their next job pays $25 less, and the ledger still matches the processor.
    const svc = dj.services.find((x) => x.packages.length)!;
    const b2 = (await (await call(`/api/bookings?${near(TAMPA)}`, { method: 'POST', as: hirer, body: JSON.stringify({ providerHandle: dj.handle, serviceId: svc.id, packageId: svc.packages[0]!.id, eventDate: '2027-04-02', venueId: 'v-ritz' }) })).json()) as { id: string; price: { providerCents: number } };
    await call(`/api/bookings/${b2.id}/accept`, { method: 'POST', as: owner });
    expect((await call(`/api/bookings/${b2.id}/pay`, { method: 'POST', as: hirer, body: JSON.stringify({ agreeTerms: true, card: C.ok }) })).status).toBe(200);
    await call(`/api/bookings/${b2.id}/complete`, { method: 'POST', as: owner });
    const after = (await clock(73)) as unknown as AdminMoney;
    expect(after.payouts.find((x) => x.bookingId === b2.id)).toMatchObject({ status: 'paid', amountCents: b2.price.providerCents, deductedCents: 2500 });
    expect(after.balances[owes] ?? 0).toBe(0);
    expect(after.lateFees).toEqual([]);
    expect(after.reconcile.matches).toBe(true);
  });

  it('the team can waive a late-cancel fee; no fee further out, or when the client cancels', async () => {
    const t = await booked(C.ok, 'soon');
    expect((await t.call(`/api/bookings/${t.b.id}/cancel`, { method: 'POST', as: t.owner })).status).toBe(200);
    const w = await t.call(`/api/admin/money/late-fees/${t.b.id}/waive`, { method: 'POST', as: t.admin });
    expect(w.status).toBe(200);
    const m = (await w.json()) as AdminMoney;
    expect(m.lateFees).toEqual([]);
    expect(m.balances[`receivable:talent:${t.dj.id}`] ?? 0).toBe(0);
    expect((await t.call(`/api/admin/money/late-fees/${t.b.id}/waive`, { method: 'POST', as: t.admin })).status).toBe(404);
    expect((await t.call(`/api/admin/money/late-fees/${t.b.id}/waive`, { method: 'POST', as: t.owner })).status).toBe(403);
    expect(((await (await t.call(`/api/bookings/${t.b.id}`, { as: t.owner })).json()) as { lateCancelFee: unknown }).lateCancelFee).toMatchObject({ cents: 2500, waived: true });
    const far = await booked(C.ok);
    await far.call(`/api/bookings/${far.b.id}/cancel`, { method: 'POST', as: far.owner });
    expect(((await (await far.call(`/api/bookings/${far.b.id}`, { as: far.owner })).json()) as { lateCancelFee?: unknown }).lateCancelFee).toBeUndefined();
    const byClient = await booked(C.ok, 'soon');
    await byClient.call(`/api/bookings/${byClient.b.id}/cancel`, { method: 'POST', as: byClient.hirer });
    expect(((await (await byClient.call('/api/admin/money', { as: byClient.admin })).json()) as AdminMoney).lateFees).toEqual([]);
  });

  it('a reported problem holds the pay until the team releases it', async () => {
    const { call, b, hirer, owner, admin, get, clock, bank } = await booked(C.ok);
    await bank();
    await call(`/api/bookings/${b.id}/complete`, { method: 'POST', as: owner });
    expect((await get()).money!.canReportProblem).toBe(true);
    expect((await call(`/api/bookings/${b.id}/problem`, { method: 'POST', as: hirer, body: JSON.stringify({ note: 'They left after an hour.' }) })).status).toBe(200);
    await clock(24 * 10);
    expect((await get()).money!.payout!.status).toBe('on_hold');
    await call(`/api/admin/money/payouts/${b.id}`, { method: 'POST', as: admin, body: JSON.stringify({ action: 'release' }) });
    expect((await get()).money!.payout!.status).toBe('paid');
  });

  it('the team refunds part of a held payment: fees back in the same share, then the rest of the pay is released', async () => {
    const { call, b, hirer, owner, admin, get, clock, bank, store } = await booked(C.ok);
    await bank();
    await call(`/api/bookings/${b.id}/complete`, { method: 'POST', as: owner });
    await call(`/api/bookings/${b.id}/problem`, { method: 'POST', as: hirer, body: JSON.stringify({ note: 'They played half the set.' }) });
    await clock(24 * 10);
    const held = (await get()).money!.payout!.amountCents;
    const act = (body: unknown) => call(`/api/admin/money/payouts/${b.id}`, { method: 'POST', as: admin, body: JSON.stringify(body) });
    expect((await act({ action: 'refund', refundCents: b.price.totalCents + 1 })).status).toBe(400);
    const m = await (await act({ action: 'refund', refundCents: 10_000 })).json() as AdminMoney;
    const pay = m.payments.find((x) => x.bookingId === b.id)!;
    expect(pay.refundedCents).toBe(10_000);
    expect(pay.status).toBe('partly_refunded');
    expect(m.reconcile.matches).toBe(true);
    const rec = store.money!.paymentFor('booking', b.id)!;
    const share = 10_000 / (rec.split.talentCents + rec.split.revenueCents + rec.split.tripCents);
    expect(rec.refunded.revenueCents).toBe(Math.round(rec.split.revenueCents * share));
    expect(rec.refunded.talentCents + rec.refunded.revenueCents + rec.refunded.tripCents).toBe(10_000);
    // Still held: the team then pays the talent what's left of their share.
    expect((await get()).money!.payout!.status).toBe('on_hold');
    await act({ action: 'release' });
    const out = (await get()).money!.payout!;
    expect(out.status).toBe('paid');
    expect(out.amountCents).toBe(held - rec.refunded.talentCents);
  });

  it('the fraud card turns into a chargeback; the team wins it and the talent is paid', async () => {
    const { call, b, owner, admin, get, clock, bank } = await booked(C.fraud);
    await bank();
    await call(`/api/bookings/${b.id}/complete`, { method: 'POST', as: owner });
    const m = await clock(72);
    expect(m.disputes[0]!.status).toBe('open');
    expect((await get()).money!.payout!.status).toBe('on_hold');
    const after = await (await call(`/api/admin/money/disputes/${m.disputes[0]!.id}`, { method: 'POST', as: admin, body: JSON.stringify({ outcome: 'won' }) })).json() as typeof m;
    expect(after.reconcile.matches).toBe(true);
    expect((await get()).money!.payout!.status).toBe('paid');
  });

  it('plans: paid monthly, cancel keeps it to the end of the month', async () => {
    const { call, store, hirer, clock } = await booked();
    const acc = store.accounts.get(hirer)!; acc.plans.clear();
    expect((await call('/api/subscriptions', { method: 'POST', as: hirer, body: JSON.stringify({ plan: 'passport', card: C.declined }) })).status).toBe(402);
    expect(acc.plans.has('passport')).toBe(false);
    expect((await call('/api/subscriptions', { method: 'POST', as: hirer, body: JSON.stringify({ plan: 'passport', card: C.ok }) })).status).toBe(200);
    expect(acc.plans.has('passport')).toBe(true);
    const out = await (await call('/api/subscriptions/passport', { method: 'DELETE', as: hirer })).json() as { endsOn: string };
    expect(out.endsOn).toBeTruthy();
    expect(acc.plans.has('passport')).toBe(true);
    await clock(24 * 32);
    expect(acc.plans.has('passport')).toBe(false);
    const mine = await (await call('/api/me/money', { as: hirer })).json() as { payments: unknown[] };
    expect(mine.payments).toHaveLength(2);
  });

  it('refuses to run as production: the fake processor never meets real money', async () => {
    const app = createApp(buildSeed());
    await expect(app.request('/api/meta', {}, { MONEY_ENV: 'production' })).resolves.toMatchObject({ status: 500 });
  });
});

describe('lessons', () => {
  const OK = '4242424242424242';
  async function teacher(cat = 'club-dj') {
    const t = setup();
    const { call, store, demo } = t;
    const hirer = demo('hiring in Tampa');
    const admin = [...store.accounts.values()].find((a) => a.isAdmin)!.id;
    const r = (await (await call(`/api/search?category=${cat}&lessons=1&${near(TAMPA)}`)).json()) as SearchResult;
    const p = (await (await call(`/api/profiles/${r.results[0]!.handle}?${near(TAMPA)}`)).json()) as ProfileFull;
    const svc = p.services.find((x) => x.kind === 'lesson')!;
    const owner = store.profiles.get(p.id)!.ownerAccountId;
    const book = async (body: Record<string, unknown>, as = hirer) => call(`/api/bookings?${near(TAMPA)}`, { method: 'POST', as, body: JSON.stringify({ providerHandle: p.handle, serviceId: svc.id, eventDate: '2027-02-10', startTime: '18:00', ...body }) });
    const get = async (id: string, as = hirer) => (await (await call(`/api/bookings/${id}`, { as })).json()) as { status: string; lessons: { total: number; done: number; next: unknown } | null; money: { payouts: { status: string; amountCents: number; label: string | null }[]; canReportProblem: boolean } | null };
    const clock = async (hours: number) => (await (await call('/api/admin/money/clock', { method: 'POST', as: admin, body: JSON.stringify({ hours }) })).json()) as { reconcile: { matches: boolean } };
    return { ...t, hirer, admin, p, svc, owner, book, get, clock };
  }

  it('search finds teachers only, by filter and in plain English', async () => {
    const { call } = setup();
    const r = (await (await call(`/api/search?lessons=1&${near(TAMPA)}`)).json()) as SearchResult;
    expect(r.results.length).toBeGreaterThanOrEqual(5);
    expect(r.results.every((x) => x.teaches)).toBe(true);
    const ai = (await (await call(`/api/ai-search?${near(TAMPA)}`, { method: 'POST', body: JSON.stringify({ query: 'dj lessons' }) })).json()) as SearchResult;
    expect(ai.interpreted?.lessons).toBe(true);
    expect(ai.results.length).toBeGreaterThan(0);
    expect(ai.results.every((x) => x.teaches)).toBe(true);
    const guitar = (await (await call(`/api/ai-search?${near(TAMPA)}`, { method: 'POST', body: JSON.stringify({ query: 'learn guitar' }) })).json()) as SearchResult;
    expect(guitar.results.length).toBeGreaterThan(0);
    const es = interpret('clases de dj', buildSeed());
    expect(es.lessons).toBe(true);
  });

  it("lesson prices don't make a DJ look like a $40 night, in prices or the budget filter", async () => {
    const { call } = setup();
    const all = (await (await call(`/api/search?category=club-dj&${near(TAMPA)}`)).json()) as SearchResult;
    const les = (await (await call(`/api/search?category=club-dj&lessons=1&${near(TAMPA)}`)).json()) as SearchResult;
    const teacher = les.results[0]!;
    expect(teacher.fromCents).toBe(4000); // the class seat, when you're looking for lessons
    expect(all.results.find((x) => x.id === teacher.id)!.fromCents).toBeGreaterThan(4000);
    const cheap = (await (await call(`/api/search?category=club-dj&maxPrice=50&${near(TAMPA)}`)).json()) as SearchResult;
    expect(cheap.results.some((x) => x.id === teacher.id)).toBe(false);
    const cheapLessons = (await (await call(`/api/search?category=club-dj&lessons=1&maxPrice=50&${near(TAMPA)}`)).json()) as SearchResult;
    expect(cheapLessons.results.some((x) => x.id === teacher.id)).toBe(true);
  });

  it('a pack of 5: pay once, the teacher is paid lesson by lesson, and everything adds up', async () => {
    const { svc, book, call, owner, hirer, get, clock, p } = await teacher();
    const pack = svc.packages.find((x) => x.lesson?.type === 'pack')!;
    const b = await (await book({ packageId: pack.id, quantity: 3 })).json() as { id: string; status: string; price: { providerCents: number; totalCents: number }; lessons: { total: number } };
    expect(b).toMatchObject({ status: 'requested', lessons: { total: 5 } });
    expect(b.price.providerCents).toBe(pack.priceCents); // a pack is one booking, quantity ignored
    await call(`/api/bookings/${b.id}/accept`, { method: 'POST', as: owner });
    expect((await call(`/api/bookings/${b.id}/pay`, { method: 'POST', as: hirer, body: JSON.stringify({ agreeTerms: true, card: OK }) })).status).toBe(200);
    await call(`/api/me/profiles/${p.handle}/payouts/bank`, { method: 'POST', as: owner, body: JSON.stringify({ routing: '110000000', account: '000123456789' }) });
    expect((await call(`/api/bookings/${b.id}/complete`, { method: 'POST', as: owner })).status).toBe(200);
    let g = await get(b.id);
    expect(g.status).toBe('confirmed');
    expect(g.lessons).toMatchObject({ done: 1, next: null });
    expect(g.money!.payouts.find((x) => x.label === 'Lesson 1 of 5')).toMatchObject({ status: 'scheduled', amountCents: Math.round(pack.priceCents / 5) });
    expect(g.money!.canReportProblem).toBe(true);
    // Either side sets the next lesson.
    expect((await call(`/api/bookings/${b.id}/next-lesson`, { method: 'POST', as: hirer, body: JSON.stringify({ date: '2027-02-17', startTime: '18:00' }) })).status).toBe(200);
    expect((await get(b.id)).lessons!.next).toEqual({ date: '2027-02-17', startTime: '18:00' });
    for (let i = 0; i < 4; i++) await call(`/api/bookings/${b.id}/complete`, { method: 'POST', as: owner });
    g = await get(b.id);
    expect(g.status).toBe('completed');
    expect((await clock(73)).reconcile.matches).toBe(true);
    g = await get(b.id);
    expect(g.money!.payouts.every((x) => x.status === 'paid')).toBe(true);
    expect(g.money!.payouts.reduce((a, x) => a + x.amountCents, 0)).toBe(pack.priceCents);
  });

  it('the student cancels a pack after one lesson: the unused lessons come back, our fee kept', async () => {
    const { svc, book, call, owner, hirer, get } = await teacher();
    const pack = svc.packages.find((x) => x.lesson?.type === 'pack')!;
    const b = await (await book({ packageId: pack.id, eventDate: '2027-04-01' })).json() as { id: string; price: { providerCents: number; platformFeeCents: number } };
    await call(`/api/bookings/${b.id}/accept`, { method: 'POST', as: owner });
    await call(`/api/bookings/${b.id}/pay`, { method: 'POST', as: hirer, body: JSON.stringify({ agreeTerms: true, card: OK }) });
    await call(`/api/bookings/${b.id}/complete`, { method: 'POST', as: owner });
    await call(`/api/bookings/${b.id}/next-lesson`, { method: 'POST', as: owner, body: JSON.stringify({ date: '2027-04-08' }) });
    const pv = await (await call(`/api/bookings/${b.id}/cancel-preview`, { as: hirer })).json() as { refundCents: number; talentKeepsCents: number; lateLesson: boolean };
    const lesson1 = Math.round(b.price.providerCents / 5);
    expect(pv).toMatchObject({ refundCents: b.price.providerCents - lesson1, talentKeepsCents: lesson1, lateLesson: false });
    expect((await call(`/api/bookings/${b.id}/cancel`, { method: 'POST', as: hirer })).status).toBe(200);
    const g = await get(b.id);
    expect(g.status).toBe('cancelled');
    expect(g.money!.payouts.filter((x) => x.status !== 'cancelled').reduce((a, x) => a + x.amountCents, 0)).toBe(lesson1);
  });

  it('group class: a seat goes straight to paying, fills up, and is paid out when the class is done', async () => {
    const { svc, book, call, owner, hirer, get, p, demo, store } = await teacher();
    const group = svc.packages.find((x) => x.lesson?.type === 'group')!;
    expect((await book({ packageId: group.id })).status).toBe(400); // a class seat needs a class
    const cls = p.classes.find((x) => x.packageId === group.id)!;
    expect(cls).toMatchObject({ seatsTaken: 0, seats: group.lesson!.seats });
    const seat = await (await book({ classId: cls.id })).json() as { id: string; status: string; eventDate: string };
    expect(seat).toMatchObject({ status: 'accepted', eventDate: cls.date });
    expect((await book({ classId: cls.id })).status).toBe(409); // one seat booking each
    expect((await call(`/api/bookings/${seat.id}/pay`, { method: 'POST', as: hirer, body: JSON.stringify({ agreeTerms: true, card: OK }) })).status).toBe(200);
    // Someone else takes the rest of the seats with friends; then the class is full.
    const other = demo('Business');
    const rest = await (await book({ classId: cls.id, quantity: cls.seats - 1 }, other)).json() as { id: string };
    await call(`/api/bookings/${rest.id}/pay`, { method: 'POST', as: other, body: JSON.stringify({ agreeTerms: true, card: OK }) });
    const third = [...store.accounts.values()].find((a) => a.displayName.includes('in Miami'))!.id;
    expect((await book({ classId: cls.id }, third)).status).toBe(409);
    const mine = await (await call(`/api/me/profiles/${p.handle}/classes`, { as: owner })).json() as { id: string; seatsTaken: number; students: unknown[] }[];
    expect(mine.find((x) => x.id === cls.id)).toMatchObject({ seatsTaken: cls.seats });
    // Lessons don't block the day for other work.
    const av = await (await call(`/api/profiles/${p.handle}/availability`)).json() as { busy: string[] };
    expect(av.busy).not.toContain(cls.date);
    expect((await call(`/api/me/classes/${cls.id}/done`, { method: 'POST', as: owner })).status).toBe(200);
    expect(await get(seat.id)).toMatchObject({ status: 'completed', money: { payouts: [{ status: 'scheduled' }] } });
  });

  it('the teacher cancels a class: everyone who paid gets it all back', async () => {
    const { svc, book, call, owner, hirer, get, p } = await teacher();
    const group = svc.packages.find((x) => x.lesson?.type === 'group')!;
    const cls = p.classes.find((x) => x.packageId === group.id)!;
    const seat = await (await book({ classId: cls.id })).json() as { id: string; price: { totalCents: number } };
    await call(`/api/bookings/${seat.id}/pay`, { method: 'POST', as: hirer, body: JSON.stringify({ agreeTerms: true, card: OK }) });
    expect((await call(`/api/me/classes/${cls.id}/cancel`, { method: 'POST', as: hirer })).status).toBe(403);
    expect((await call(`/api/me/classes/${cls.id}/cancel`, { method: 'POST', as: owner })).status).toBe(200);
    const me = await (await call('/api/me/money', { as: hirer })).json() as { payments: { refundedCents: number; amountCents: number }[] };
    expect(me.payments[0]).toMatchObject({ refundedCents: seat.price.totalCents });
    expect((await get(seat.id)).status).toBe('cancelled');
  });

  it('teachers add lesson services and schedule classes; a class needs a group option', async () => {
    const { call, store } = setup();
    const p = [...store.profiles.values()].find((x) => x.cityId === 'c-tpa' && !store.services.some((s) => s.profileId === x.id && s.kind === 'lesson'))!;
    const as = p.ownerAccountId;
    const bad = await call(`/api/me/profiles/${p.handle}/services`, { method: 'POST', as, body: JSON.stringify({ categorySlug: 'club-dj', title: 'DJ lessons', description: '', pricingMode: 'packages', fromCents: 0, attributes: {}, kind: 'lesson', packages: [{ name: 'One', priceCents: 5000, durationMin: 60, includes: [] }] }) });
    expect(bad.status).toBe(400);
    const lesson = { level: 'Beginner', ages: 'Adults', where: ['online'] };
    const ok = await call(`/api/me/profiles/${p.handle}/services`, { method: 'POST', as, body: JSON.stringify({ categorySlug: 'club-dj', title: 'DJ lessons', description: '', pricingMode: 'packages', fromCents: 0, attributes: {}, kind: 'lesson', lesson,
      packages: [{ name: 'One', priceCents: 5000, durationMin: 60, includes: [], lesson: { type: 'single', count: 1 } }, { name: 'Four', priceCents: 18000, durationMin: 60, includes: [], lesson: { type: 'pack', count: 4 } }, { name: 'Group', priceCents: 3000, durationMin: 90, includes: [], lesson: { type: 'group', count: 1, seats: 5 } }] }) });
    expect(ok.status).toBe(201);
    const full = await ok.json() as ProfileFull;
    const svc = full.services.find((x) => x.kind === 'lesson')!;
    expect(svc.fromCents).toBe(3000); // the cheapest lesson or seat, not the pack
    expect(full.teaches).toBe(true);
    const date = new Date(Date.now() + 5 * 864e5).toISOString().slice(0, 10);
    const no = await call(`/api/me/profiles/${p.handle}/classes`, { method: 'POST', as, body: JSON.stringify({ serviceId: svc.id, packageId: svc.packages[0]!.id, date, startTime: '18:00', place: 'Online' }) });
    expect(no.status).toBe(400);
    const yes = await call(`/api/me/profiles/${p.handle}/classes`, { method: 'POST', as, body: JSON.stringify({ serviceId: svc.id, packageId: svc.packages[2]!.id, date, startTime: '18:00', place: 'Online' }) });
    expect(yes.status).toBe(201);
    expect(((await yes.json()) as { seats: number }[])[0]).toMatchObject({ seats: 5 });
  });
});

describe('team key (the shared test site)', () => {
  const KEY = 'team-key-for-tests';
  const sha = async (t: string) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(t)))].map((b) => b.toString(16).padStart(2, '0')).join('');
  async function locked() {
    const store = buildSeed();
    const app = createApp(store);
    const env = { LOCAL_RADIUS_MI: '40', TEAM_KEY_SHA256: await sha(KEY) };
    const call = (path: string, init: RequestInit = {}) => app.request(path, init, env);
    const team = [...store.accounts.values()].find((a) => a.isAdmin)!.id;
    const guest = [...store.accounts.values()].find((a) => a.displayName.includes('hiring in Tampa'))!.id;
    return { call, team, guest };
  }
  const cookieOf = (r: Response, name: string) => (r.headers.get('set-cookie') ?? '').split(/,(?=\s*\w+=)/).map((x) => x.trim()).find((x) => x.startsWith(name + '='))?.split(';')[0];

  it('naming the team account (cookie or header) gets nothing', async () => {
    const { call, team } = await locked();
    expect((await call('/api/admin/health', { headers: { 'x-demo-account': team } })).status).toBe(401);
    expect((await call('/api/admin/feedback', { headers: { cookie: `tt_demo=${team}` } })).status).toBe(401);
    expect((await (await call('/api/me', { headers: { cookie: `tt_demo=${team}` } })).json()).account).toBeNull();
  });
  it('demo sign-in to the team needs the right key', async () => {
    const { call, team } = await locked();
    const none = await call(`/api/demo/login/${team}`, { method: 'POST' });
    expect(none.status).toBe(403); expect((await none.json()).error).toBe('team_key_required');
    const wrong = await call(`/api/demo/login/${team}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ key: 'nope' }) });
    expect(wrong.status).toBe(403); expect((await wrong.json()).error).toBe('team_key_wrong');
    expect(cookieOf(wrong, 'tt_s')).toBeUndefined();
  });
  it('the key opens a session; the session works and signing out ends it', async () => {
    const { call, team } = await locked();
    const ok = await call(`/api/demo/login/${team}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ key: KEY }) });
    expect(ok.status).toBe(200);
    const c = cookieOf(ok, 'tt_s')!;
    expect(c).toMatch(/^tt_s=[0-9a-f]{64}$/);
    expect(ok.headers.get('set-cookie')).toMatch(/HttpOnly/i);
    expect(ok.headers.get('set-cookie')).toMatch(/Secure/i);
    expect((await call('/api/admin/health', { headers: { cookie: c } })).status).not.toBe(401);
    expect((await (await call('/api/me', { headers: { cookie: c } })).json()).account.isAdmin).toBe(true);
    await call('/api/demo/logout', { method: 'POST', headers: { cookie: c } });
    expect((await (await call('/api/me', { headers: { cookie: c } })).json()).account).toBeNull();
    expect((await call('/api/admin/health', { headers: { cookie: c } })).status).toBe(401);
  });
  it('scripts reach the team with the header and the key', async () => {
    const { call, team } = await locked();
    expect((await call('/api/admin/health', { headers: { 'x-demo-account': team, 'x-team-key': KEY } })).status).not.toBe(401);
    expect((await call('/api/admin/health', { headers: { 'x-demo-account': team, 'x-team-key': 'nope' } })).status).toBe(401);
  });
  it('everyone else still signs in by picking a person', async () => {
    const { call, guest } = await locked();
    const r = await call(`/api/demo/login/${guest}`, { method: 'POST' });
    expect(r.status).toBe(200);
    expect((await (await call('/api/me', { headers: { cookie: `tt_demo=${guest}` } })).json()).account.id).toBe(guest);
  });
  it('a made-up session token gets nothing', async () => {
    const { call } = await locked();
    expect((await (await call('/api/me', { headers: { cookie: `tt_s=${'a'.repeat(64)}` } })).json()).account).toBeNull();
  });
});

describe('team routes (roles)', () => {
  it('every /api/admin route: 401 signed out, 403 for a non-team account', async () => {
    const { call, store, demo } = setup();
    const app = createApp(store);
    const routes = app.routes.filter((r) => r.path.startsWith('/api/admin') && r.method !== 'ALL');
    expect(routes.length).toBeGreaterThanOrEqual(19);
    const hirer = demo('hiring in Tampa');
    for (const r of routes) {
      const path = r.path.replace(/:(\w+)(\{[^}]*\})?/g, (_m, _n, alt) => (alt ? alt.slice(1, -1).split('|')[0] : 'x'));
      const init = { method: r.method, ...(r.method === 'GET' ? {} : { body: '{}' }) };
      expect((await call(path, init)).status, `${r.method} ${path} signed out`).toBe(401);
      expect((await call(path, { ...init, as: hirer })).status, `${r.method} ${path} as a non-team account`).toBe(403);
    }
  });
  it('team changes are written to the audit log; reads are not', async () => {
    const { call, store } = setup();
    const admin = [...store.accounts.values()].find((a) => a.isAdmin)!.id;
    await call('/api/admin/reports', { as: admin });
    await call('/api/admin/categories', { method: 'POST', as: admin, body: JSON.stringify({ name: 'Magicians', group: 'perform' }) });
    const log = await (await call('/api/admin/audit', { as: admin })).json() as { action: string; target: string; accountId: string; status: number }[];
    expect(log).toHaveLength(1);
    expect(log[0]).toMatchObject({ action: 'POST /api/admin/categories', target: '/api/admin/categories', accountId: admin });
  });
});

describe('deals count only while they run', () => {
  it('an ended deal disappears for clients, stays for its owner, and is refused at booking', async () => {
    const { call, store, demo } = setup();
    const hirer = demo('hiring in Tampa');
    const deal = store.deals.find((d) => d.kind === 'percent_off')!;
    const p = store.profiles.get(deal.profileId)!;
    const svc = store.services.find((x) => x.id === deal.serviceId)!;
    const other = store.services.find((x) => x.profileId === p.id && x.id !== svc.id && x.packages.length && x.kind !== 'lesson');
    const req = (dealId: string, serviceId = svc.id, packageId = svc.packages[0]!.id) =>
      call(`/api/bookings/preview?${near(TAMPA)}`, { method: 'POST', as: hirer, body: JSON.stringify({ providerHandle: p.handle, serviceId, packageId, eventDate: '2027-03-10', venueId: 'v-ritz', dealId }) });
    expect((await req(deal.id)).status).toBe(200);
    if (other) expect((await req(deal.id, other.id, other.packages[0]!.id)).status).toBe(400); // another service's deal
    deal.endsOn = '2026-01-31';
    const r = await req(deal.id);
    expect(r.status).toBe(400);
    expect(((await r.json()) as { error: string }).error).toBe('deal_unavailable');
    const asClient = (await (await call(`/api/profiles/${p.handle}?${near(TAMPA)}`, { as: hirer })).json()) as ProfileFull;
    expect(asClient.deals.some((d) => d.id === deal.id)).toBe(false);
    const asOwner = (await (await call(`/api/profiles/${p.handle}?${near(TAMPA)}`, { as: p.ownerAccountId })).json()) as ProfileFull;
    expect(asOwner.deals.some((d) => d.id === deal.id)).toBe(true);
    const all = (await (await call(`/api/deals?${near(TAMPA)}`)).json()) as { deal: { id: string } }[];
    expect(all.some((x) => x.deal.id === deal.id)).toBe(false);
    deal.endsOn = null; deal.startsOn = '2099-01-01'; // not started yet
    expect((await req(deal.id)).status).toBe(400);
  });
});

describe("ownership: nobody can act on another person's things", () => {
  // Everything a request could change, as text, to prove a refused request changed nothing.
  const fingerprint = (s: ReturnType<typeof setup>['store']) => JSON.stringify(s, (k, v) => {
    if (k === 'events' || k === 'money' || k === 'fake') return undefined;
    if (v instanceof Map) return [...v.entries()];
    if (v instanceof Set) return [...v];
    if (v instanceof Uint8Array) return v.length;
    return v;
  });

  it('every owner-only route refuses an unrelated signed-in person (403/404) and changes nothing', async () => {
    const { call, store, demo } = setup();
    const hirer = demo('hiring in Tampa');
    // The victim: a talent with services, portfolio, rentals and a class. The attacker: a different talent owner.
    const victim = [...store.profiles.values()].find((p) => store.classes.some((c) => c.profileId === p.id) && store.rentals.some((r) => r.profileId === p.id))
      ?? [...store.profiles.values()].find((p) => store.classes.some((c) => c.profileId === p.id))!;
    const V = victim.ownerAccountId;
    const attacker = [...store.profiles.values()].find((p) => p.ownerAccountId !== V && p.ownerAccountId !== hirer && !store.accounts.get(p.ownerAccountId)!.isAdmin)!.ownerAccountId;
    const notMine = <T extends { profileId: string }>(xs: T[]) => xs.find((x) => store.profiles.get(x.profileId)!.ownerAccountId !== attacker)!;
    const svc = store.services.find((x) => x.profileId === victim.id)!;
    const pf = notMine(store.portfolio);
    const deal = notMine(store.deals);
    const rental = notMine(store.rentals);
    const cls = store.classes.find((c) => c.profileId === victim.id)!;
    const cmt = store.comments.find((c) => c.authorAccountId !== attacker && store.profiles.get(store.portfolio.find((i) => i.id === c.itemId)!.profileId)!.ownerAccountId !== attacker)!;
    const booking = store.bookings.all().find((b) => b.requesterAccountId !== attacker && store.profiles.get(b.providerProfileId)!.ownerAccountId !== attacker)!;
    const thread = store.threads.all().find((t) => !t.participantIds.includes(attacker))!;
    const app = store.applications.find((a) => store.posts.find((p) => p.id === a.postId)!.authorAccountId !== attacker)!;
    // A real payment waiting for the bank check, made by the hirer.
    const dj = victim.handle;
    const pkgSvc = store.services.find((x) => x.profileId === victim.id && x.packages.length && x.kind !== 'lesson')!;
    const bk = await (await call(`/api/bookings?${near(TAMPA)}`, { method: 'POST', as: hirer, body: JSON.stringify({ providerHandle: dj, serviceId: pkgSvc.id, packageId: pkgSvc.packages[0]!.id, eventDate: '2027-05-12', venueId: 'v-ritz' }) })).json() as { id: string };
    await call(`/api/bookings/${bk.id}/accept`, { method: 'POST', as: V });
    const pay = await (await call(`/api/bookings/${bk.id}/pay`, { method: 'POST', as: hirer, body: JSON.stringify({ agreeTerms: true, card: '4000002500003155' }) })).json() as { payment: { id: string; status: string } };
    expect(pay.payment.status).toBe('needs_bank_check');

    const B = booking.id;
    // A block the victim made, and a message in a conversation the attacker isn't in.
    store.blocks.set('blk-v', { id: 'blk-v', blockerAccountId: victim.ownerAccountId, blockedAccountId: hirer, at: new Date().toISOString() });
    const msg = store.messages.find((m) => m.threadId === thread.id && m.kind === 'text')!;
    const attacks: [string, string, unknown?][] = [
      ['DELETE', '/api/me/blocks/blk-v'],
      ['POST', '/api/reports', { kind: 'message', id: msg.id, reason: 'spam', note: '' }],
      ['PATCH', `/api/me/profiles/${dj}`, { name: 'Hacked' }],
      ['POST', `/api/me/profiles/${dj}/services`, {}],
      ['PUT', `/api/me/profiles/${dj}/services/${svc.id}`, {}],
      ['DELETE', `/api/me/profiles/${dj}/services/${svc.id}`],
      ['POST', `/api/me/profiles/${dj}/portfolio`, { mediaUrl: '/photos/x.jpg', caption: 'x' }],
      ['PATCH', `/api/me/portfolio/${pf.id}`, { caption: 'Hacked' }],
      ['DELETE', `/api/me/portfolio/${pf.id}`],
      ['POST', `/api/me/profiles/${dj}/deals`, { kind: 'percent_off', serviceId: null, pct: 90, endsOn: null }],
      ['DELETE', `/api/me/deals/${deal.id}`],
      ['POST', `/api/me/profiles/${dj}/rentals`, {}],
      ['PUT', `/api/me/rentals/${rental.id}`, {}],
      ['DELETE', `/api/me/rentals/${rental.id}`],
      ['POST', `/api/me/profiles/${dj}/featured`, {}],
      ['DELETE', `/api/me/profiles/${dj}/featured/cat-club-dj`],
      ['PUT', `/api/me/profiles/${dj}/availability`, { busy: ['2027-01-01'] }],
      ['POST', `/api/me/profiles/${dj}/classes`, {}],
      ['GET', `/api/me/profiles/${dj}/classes`],
      ['POST', `/api/me/classes/${cls.id}/done`],
      ['POST', `/api/me/classes/${cls.id}/cancel`],
      ['POST', `/api/me/profiles/${dj}/payouts/bank`, { routing: '110000000', account: '000123456789' }],
      ['GET', `/api/me/profiles/${dj}/payouts`],
      ['DELETE', `/api/comments/${cmt.id}`],
      ...(['accept', 'decline', 'accept-quote', 'confirm', 'complete', 'cancel', 'pay', 'quote', 'review', 'next-lesson', 'problem', 'cancel-request', 'cancel-request/accept', 'cancel-request/decline', 'cancel-request/withdraw'] as const)
        .map((s): [string, string, unknown] => ['POST', `/api/bookings/${B}/${s}`, {}]),
      ['GET', `/api/bookings/${B}`],
      ['GET', `/api/bookings/${B}/cancel-preview`],
      ['POST', `/api/payments/${pay.payment.id}/bank-check`, { approve: true }],
      ['POST', `/api/threads/${thread.id}/messages`, { body: 'hi' }],
      ['GET', `/api/threads/${thread.id}/messages`],
      ['POST', `/api/applications/${app.id}/status`, { status: 'declined' }],
      ['GET', `/api/me/profiles/${dj}/verification`],
      ['GET', `/api/me/profiles/${dj}/featured`],
      ['GET', `/api/feed/${app.postId}/applications`],
      ...(['phone', 'phone/confirm', 'id', 'business', 'submit'] as const).map((x): [string, string, unknown] => ['POST', `/api/me/profiles/${dj}/verification/${x}`, {}]),
    ];
    // Coverage: every route that changes data is attacked above or is open to any signed-in person on purpose.
    const openByDesign = new Set([
      'POST /api/demo/login/:id', 'POST /api/demo/logout', 'POST /api/auth/code', 'POST /api/auth/verify', 'POST /api/auth/signout', // sessions
      'POST /api/auth/signout-everywhere', 'PUT /api/me/email', 'PUT /api/me/lang', // your own sessions, email settings and language
      'POST /api/email/off', // the turn-off link: checked against the account's own token
      'POST /api/internal/check', // the cron trigger's checks: refused without the header the Worker strips from outside requests (alerts.test.ts)
      'POST /api/me/email/change', 'POST /api/me/email/verify', 'POST /api/me/delete', // act only on your own account
      'POST /api/me/profiles', 'POST /api/uploads', 'POST /api/notifications/read', // act on your own account
      'POST /api/subscriptions', 'DELETE /api/subscriptions/:plan',
      'POST /api/shortlists/:name/:handle', 'PUT /api/shortlists/:name/:handle', 'DELETE /api/shortlists/:name/:handle', 'DELETE /api/shortlists/:name', // keyed by your account
      'POST /api/ai-search', 'POST /api/bookings/preview', 'POST /api/events', 'POST /api/feedback', // read-only or anonymous logging
      'POST /api/bookings', 'POST /api/profiles/:handle/threads', 'POST /api/profiles/:handle/recommendations', 'POST /api/profiles/:handle/report',
      'POST /api/me/blocks', // your own block list
      'POST /api/portfolio/:id/comments', 'POST /api/feed', 'POST /api/feed/:id/apply', 'POST /api/feed/:id/replies', // reaching out to someone is the point
    ]);
    const covered = (method: string, route: string) => {
      const re = new RegExp(`^${route.replace(/:\w+(\{[^}]*\})?/g, '[^/]+')}$`);
      return attacks.some(([m, path]) => m === method && re.test(path));
    };
    const missing = createApp(store).routes
      .filter((r) => r.method !== 'GET' && r.method !== 'ALL' && r.path.startsWith('/api/') && !r.path.startsWith('/api/admin'))
      .filter((r) => !openByDesign.has(`${r.method} ${r.path}`) && !covered(r.method, r.path))
      .map((r) => `${r.method} ${r.path}`);
    expect(missing, 'routes that change data but are neither attacked nor open by design').toEqual([]);
    const before = fingerprint(store);
    const leaks: string[] = [];
    for (const [method, path, body] of attacks) {
      const r = await call(path, { method, as: attacker, ...(body !== undefined ? { body: JSON.stringify(body) } : method === 'GET' ? {} : { body: '{}' }) });
      if (r.status !== 403 && r.status !== 404) leaks.push(`${method} ${path} → ${r.status}`);
    }
    // Signed out: refused too.
    for (const [method, path, body] of attacks) {
      const r = await call(path, { method, ...(method === 'GET' ? {} : { body: JSON.stringify(body ?? {}) }) });
      if (![401, 403, 404].includes(r.status)) leaks.push(`signed out: ${method} ${path} → ${r.status}`);
    }
    expect(leaks).toEqual([]);
    expect(fingerprint(store) === before, 'a refused request changed data').toBe(true);
    // Lists keyed to the viewer hold only their own things.
    const myBookings = await (await call('/api/bookings', { as: attacker })).json() as { id: string }[];
    expect(Array.isArray(myBookings) && myBookings.length > 0).toBe(true);
    for (const b of myBookings) {
      const rec = store.bookings.get(b.id)!;
      expect(rec.requesterAccountId === attacker || store.profiles.get(rec.providerProfileId)!.ownerAccountId === attacker).toBe(true);
    }
    const myThreads = await (await call('/api/threads', { as: attacker })).json() as { id: string }[];
    expect(Array.isArray(myThreads)).toBe(true);
    for (const t of myThreads) expect(store.threads.get(t.id)!.participantIds).toContain(attacker);
    // And the payment still waits for its owner's bank check.
    const mine = await (await call(`/api/bookings/${bk.id}`, { as: hirer })).json() as { status: string };
    expect(mine.status).toBe('accepted');
  });

  it('each side of a booking can only take its own steps', async () => {
    const { call, store, demo } = setup();
    const hirer = demo('hiring in Tampa');
    const p = [...store.profiles.values()].find((x) => store.services.some((s) => s.profileId === x.id && s.packages.length && s.kind !== 'lesson') && x.ownerAccountId !== hirer)!;
    const svc = store.services.find((s) => s.profileId === p.id && s.packages.length && s.kind !== 'lesson')!;
    const bk = await (await call(`/api/bookings?${near(TAMPA)}`, { method: 'POST', as: hirer, body: JSON.stringify({ providerHandle: p.handle, serviceId: svc.id, packageId: svc.packages[0]!.id, eventDate: '2027-05-13', venueId: 'v-ritz' }) })).json() as { id: string };
    const step = (s: string, as: string, body: unknown = {}) => call(`/api/bookings/${bk.id}/${s}`, { method: 'POST', as, body: JSON.stringify(body) });
    expect((await step('accept', hirer)).status).toBe(403); // the client can't accept their own request
    expect((await step('pay', p.ownerAccountId, { card: '4242424242424242' })).status).toBe(403); // the talent can't pay
    expect((await step('accept', p.ownerAccountId)).status).toBe(200);
    expect((await step('complete', hirer)).status).toBe(403); // only the talent marks the job done
  });
});

describe('caching', () => {
  it('answers with personal data are never cached; photos keep their own long cache', async () => {
    const { call, demo } = setup();
    const me = demo('hiring in Tampa');
    for (const path of ['/api/me', '/api/bookings', '/api/threads', '/api/search?near=tampa&limit=1']) {
      expect((await call(path, { as: me })).headers.get('cache-control'), path).toBe('no-store');
    }
    expect((await call('/api/nope', { as: me })).headers.get('cache-control')).toBe('no-store');
    const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';
    const up = await (await call('/api/uploads', { method: 'POST', as: me, body: JSON.stringify({ dataUrl: png }) })).json() as { url: string };
    expect((await call(up.url)).headers.get('cache-control')).toMatch(/max-age=31536000/);
  });
});
