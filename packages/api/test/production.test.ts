// The production build: no demo. These tests run the same code with demo turned off at run time; the bundle test
// (scripts/check-prod-bundle.mjs) checks the production build leaves the demo out entirely.
import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app.ts';
import { AppHost } from '../src/db/host.ts';
import { MemoryTables } from '../src/db/tables.ts';
import { MemoryFeedbackStore } from '../src/feedback.ts';
import { buildBase } from '../src/seed/base.ts';
import { nodeSql } from './sqlite-node.ts';

const ENV = { LOCAL_RADIUS_MI: '40', TEAM_EMAILS: 'team@example.com' };
function prod() {
  const store = buildBase();
  const tables = new MemoryTables(store);
  const app = createApp(store, { demo: false, tables });
  const call = (path: string, init: RequestInit & { cookie?: string; as?: string } = {}) => {
    const headers = new Headers(init.headers);
    if (init.cookie) headers.set('cookie', init.cookie);
    if (init.as) headers.set('x-demo-account', init.as);
    if (init.body) headers.set('content-type', 'application/json');
    return app.request(path, { ...init, headers }, ENV);
  };
  /** Sign in the real way: a code by email (read from the outbox, as no email service runs in tests). */
  const signIn = async (email: string, displayName = 'Real Person') => {
    expect((await call('/api/auth/code', { method: 'POST', body: JSON.stringify({ email }) })).status).toBe(200);
    const mail = (await tables.outbox.recent(20)).find((m) => m.to === email)!;
    const code = /\b(\d{6})\b/.exec(mail.subject + mail.body)![1];
    const r = await call('/api/auth/verify', { method: 'POST', body: JSON.stringify({ email, code, signup: { displayName, frontend: 'pro', adult: true } }) });
    expect(r.status).toBe(200);
    return /tt_s=[0-9a-f]{64}/.exec(r.headers.get('set-cookie')!)![0];
  };
  return { store, call, signIn };
}

describe('production: no demo', () => {
  it('starts with places, categories and plans but no people', async () => {
    const { store, call } = prod();
    expect(store.accounts.size).toBe(0);
    expect(store.profiles.size).toBe(0);
    expect(store.bookings.all()).toHaveLength(0);
    expect(store.categories.length).toBeGreaterThan(10);
    expect(store.cities.length).toBeGreaterThan(0);
    const me = await (await call('/api/me')).json() as { demo: boolean; account: unknown };
    expect(me.demo).toBe(false);
    expect(me.account).toBeNull();
  });

  it('has none of the demo routes, even for the team', async () => {
    const { call, signIn } = prod();
    const team = await signIn('team@example.com', 'Team');
    expect(((await (await call('/api/me', { cookie: team })).json()) as { account: { isAdmin: boolean } }).account.isAdmin).toBe(true);
    for (const [method, path] of [['GET', '/api/demo/accounts'], ['POST', '/api/demo/login/acc-1'], ['POST', '/api/demo/logout'],
      ['POST', '/api/admin/demo/reset'], ['POST', '/api/admin/money/clock'], ['GET', '/api/admin/outbox']] as const) {
      const r = await call(path, { method, cookie: team, body: method === 'POST' ? JSON.stringify({ hours: 24 }) : undefined });
      expect(r.status, `${method} ${path}`).toBe(404);
    }
    // The team's real screens are there.
    expect((await call('/api/admin/money', { cookie: team })).status).toBe(200);
  });

  it('an account id in the demo header or cookie means nothing; ?near does not move you', async () => {
    const { call, signIn } = prod();
    const cookie = await signIn('rosa@example.com');
    const id = ((await (await call('/api/me', { cookie })).json()) as { account: { id: string } }).account.id;
    expect(((await (await call('/api/me', { as: id })).json()) as { account: unknown }).account).toBeNull();
    expect(((await (await call('/api/me', { cookie: `tt_demo=${id}` })).json()) as { account: unknown }).account).toBeNull();
    const v = ((await (await call('/api/me?near=40.7128,-74.006', { cookie })).json()) as { viewer: { source: string } }).viewer;
    expect(v.source).not.toBe('override');
  });

  it('a real person signs up, makes a profile and is found', async () => {
    const { call, signIn } = prod();
    const cookie = await signIn('nia@example.com', 'Nia');
    const made = await call('/api/me/profiles', { method: 'POST', cookie, body: JSON.stringify({ name: 'Nia Shoots', categorySlug: 'event-photography', headline: 'Event photos', areaSlug: 'ybor', fromCents: 30000 }) });
    expect(made.status).toBe(201);
    const found = await (await call('/api/search?category=photography', { headers: { 'x-viewer-point': '27.96,-82.44' } })).json() as { results: { handle: string }[] };
    expect(found.results.map((x) => x.handle)).toContain('nia-shoots');
  });

  it('the team confirms phones by hand: no code anyone could work out, and no badge before they answer', async () => {
    const { store, call, signIn } = prod();
    const cookie = await signIn('vee@example.com', 'Vee');
    const team = await signIn('team@example.com', 'Team');
    const made = await (await call('/api/me/profiles', { method: 'POST', cookie, body: JSON.stringify({ name: 'Vee Bartends', categorySlug: 'bartending', headline: 'Craft cocktails', areaSlug: 'ybor', fromCents: 20000 }) })).json() as { handle: string; id: string };
    const base = `/api/me/profiles/${made.handle}/verification`;
    const r = await call(`${base}/phone`, { method: 'POST', cookie, body: JSON.stringify({ phone: '(813) 555-0100' }) });
    expect(r.status).toBe(200);
    const out = await r.json() as { phoneCheck: string; phoneConfirmed: boolean; phoneLast4: string; demoCode?: string };
    expect(out).toMatchObject({ phoneCheck: 'team', phoneConfirmed: false, phoneLast4: '0100' });
    expect(out.demoCode).toBeUndefined();
    expect((await call(`${base}/phone/confirm`, { method: 'POST', cookie, body: JSON.stringify({ code: '123456' }) })).status).toBe(409);
    // No free pass on the ID check while Stripe Identity isn't connected.
    const id = await call(`${base}/id`, { method: 'POST', cookie });
    expect(id.status).toBe(503);
    expect(((await (await call(base, { cookie })).json()) as { idChecked: boolean; idCheck: string })).toMatchObject({ idChecked: false, idCheck: 'off' });
    expect((await call(`${base}/submit`, { method: 'POST', cookie })).status).toBe(409);
    // Once the ID check passes (Stripe Identity, later), the request goes to the team with the number to call.
    store.verifications.get(made.id)!.idChecked = true;
    expect((await call(`${base}/submit`, { method: 'POST', cookie })).status).toBe(200);
    const q = await (await call('/api/admin/verifications', { cookie: team })).json() as { profile: { handle: string }; phone: string }[];
    expect(q.find((x) => x.profile.handle === made.handle)?.phone).toBe('(813) 555-0100');
    const decide = (action: string) => call(`/api/admin/verifications/${made.handle}`, { method: 'POST', cookie: team, body: JSON.stringify({ action }) });
    expect((await decide('approve')).status).toBe(409); // not before the phone is confirmed
    expect((await call(`/api/admin/verifications/${made.handle}`, { method: 'POST', cookie, body: JSON.stringify({ action: 'phone' }) })).status).toBe(403);
    expect(((await (await decide('phone')).json()) as { phoneConfirmed: boolean }).phoneConfirmed).toBe(true);
    expect(((await (await decide('approve')).json()) as { status: string }).status).toBe('verified');
  });

  it('a production database starts empty of people and stays so after a restart', () => {
    const sql = nodeSql();
    const tx = <T,>(fn: () => T): T => { sql.db.exec('BEGIN'); try { const r = fn(); sql.db.exec('COMMIT'); return r; } catch (e) { sql.db.exec('ROLLBACK'); throw e; } };
    const h = new AppHost(sql, tx, new MemoryFeedbackStore(), false);
    expect(h.store.profiles.size).toBe(0);
    expect(sql.exec<{ n: number }>('SELECT count(*) AS n FROM booking').toArray()[0]!.n).toBe(0);
    const again = new AppHost(sql, tx, new MemoryFeedbackStore(), false);
    expect(again.loaded).toBe(true);
    expect(again.store.accounts.size).toBe(0);
    expect(again.store.categories.length).toBeGreaterThan(10);
  });
});
