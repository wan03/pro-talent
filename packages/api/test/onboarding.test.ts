// A new talent from sign-up to bookable (launch plan PRD-1): what the owner is asked for, when it's noted, and what
// the team sees in Results.
import { describe, expect, it } from 'vitest';
import type { ProfileFull, Results } from '@tt/contract';
import { createApp } from '../src/app.ts';
import { MemoryTables } from '../src/db/tables.ts';
import { buildBase } from '../src/seed/base.ts';

const ENV = { LOCAL_RADIUS_MI: '40', TEAM_EMAILS: 'team@example.com' };
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

function setup() {
  const store = buildBase();
  const tables = new MemoryTables(store);
  const app = createApp(store, { demo: false, tables });
  const call = (path: string, init: RequestInit & { cookie?: string; json?: unknown } = {}) => {
    const headers = new Headers(init.headers);
    if (init.cookie) headers.set('cookie', init.cookie);
    const body = init.json !== undefined ? JSON.stringify(init.json) : init.body;
    if (body) headers.set('content-type', 'application/json');
    return app.request(path, { ...init, body, headers }, ENV);
  };
  const join = async (email: string, offer?: Record<string, unknown>) => {
    await call('/api/auth/code', { method: 'POST', json: { email } });
    const m = (await tables.outbox.recent(50)).find((x) => x.to === email)!;
    const code = /\b(\d{6})\b/.exec(m.subject)![1]!;
    const r = await call('/api/auth/verify', { method: 'POST', json: { email, code, signup: { displayName: 'Nia', frontend: 'pro', adult: true, ...(offer ? { offer } : {}) } } });
    return /tt_s=[0-9a-f]{64}/.exec(r.headers.get('set-cookie') ?? '')![0];
  };
  const profile = async (handle: string, cookie?: string) => (await (await call(`/api/profiles/${handle}?near=27.95,-82.45`, { cookie })).json()) as ProfileFull;
  return { store, call, join, profile };
}
const OFFER = { kind: 'person', name: 'Nia Shoots', categorySlug: 'event-photography', headline: 'Event photos' };

describe('getting bookable', () => {
  it('asks a new profile for a price, an area, a photo and a bank, in that order, and notes when all four are done', async () => {
    const { store, call, join, profile } = setup();
    const me = await join('nia@example.com', OFFER);
    const p = await profile('nia-shoots', me);
    expect(p.setup).toEqual({ missing: ['price', 'area', 'photo', 'payouts'], bookableAt: null });

    const svc = p.services[0]!;
    await call(`/api/me/profiles/nia-shoots/services/${svc.id}`, { method: 'PUT', cookie: me, json: { categorySlug: 'event-photography', title: 'Event photos', description: '', pricingMode: 'quote', fromCents: 25000, attributes: {}, packages: [] } });
    expect((await profile('nia-shoots', me)).setup!.missing).toEqual(['area', 'photo', 'payouts']);
    await call('/api/me/profiles/nia-shoots', { method: 'PATCH', cookie: me, json: { areaSlug: 'ybor' } });
    const { url } = (await (await call('/api/uploads', { method: 'POST', cookie: me, json: { dataUrl: PNG } })).json()) as { url: string };
    await call('/api/me/profiles/nia-shoots', { method: 'PATCH', cookie: me, json: { avatarUrl: url } });
    expect((await profile('nia-shoots', me)).setup).toEqual({ missing: ['payouts'], bookableAt: null });

    const before = Date.now();
    expect((await call('/api/me/profiles/nia-shoots/payouts/bank', { method: 'POST', cookie: me, json: { routing: '110000000', account: '000123456789' } })).status).toBe(200);
    const done = (await profile('nia-shoots', me)).setup!;
    expect(done.missing).toEqual([]);
    expect(Date.parse(done.bookableAt!)).toBeGreaterThanOrEqual(before - 1000);
    // Noted once: a later change doesn't move it.
    await call('/api/me/profiles/nia-shoots', { method: 'PATCH', cookie: me, json: { avatarUrl: null } });
    expect((await profile('nia-shoots', me)).setup).toEqual({ missing: ['photo'], bookableAt: done.bookableAt });
    expect([...store.profiles.values()].find((x) => x.handle === 'nia-shoots')!.createdAt).toBeTruthy();
  });

  it('a price and an area given at sign-up count; nobody but the owner sees what is missing', async () => {
    const { join, profile } = setup();
    const me = await join('sam@example.com', { ...OFFER, name: 'Sam Sax', areaSlug: 'ybor', fromCents: 30000 });
    expect((await profile('sam-sax', me)).setup!.missing).toEqual(['photo', 'payouts']);
    const other = await join('vee@example.com');
    expect((await profile('sam-sax', other)).setup).toBeUndefined();
    expect((await profile('sam-sax')).setup).toBeUndefined();
  });

  it('Team → Results: how many started, how many got bookable and how fast, and where the rest stopped', async () => {
    const { store, call, join } = setup();
    const team = await join('team@example.com');
    const a = await join('a@example.com', { ...OFFER, name: 'Ana', areaSlug: 'ybor', fromCents: 30000 });
    await join('b@example.com', { ...OFFER, name: 'Bo' }); // stops at the price
    await join('c@example.com', { ...OFFER, name: 'Cy', areaSlug: 'ybor', fromCents: 20000 }); // stops at the photo
    const { url } = (await (await call('/api/uploads', { method: 'POST', cookie: a, json: { dataUrl: PNG } })).json()) as { url: string };
    await call('/api/me/profiles/ana', { method: 'PATCH', cookie: a, json: { avatarUrl: url } });
    await call('/api/me/profiles/ana/payouts/bank', { method: 'POST', cookie: a, json: { routing: '110000000', account: '000123456789' } });
    // One more who took 25 minutes.
    const late = [...store.profiles.values()].find((x) => x.handle === 'cy')!;
    late.createdAt = new Date(Date.now() - 25 * 60_000).toISOString(); late.bookableAt = new Date().toISOString();
    const r = (await (await call('/api/admin/results', { cookie: team })).json()) as Results;
    expect(r.onboarding.started).toBe(3);
    expect(r.onboarding.bookable).toBe(2);
    expect(r.onboarding.under10).toBe(1);
    expect(r.onboarding.medianMinutes).toBeGreaterThanOrEqual(0);
    expect(r.onboarding.stuckAt).toEqual({ price: 1, area: 0, photo: 0, payouts: 0 });
  });
});
