// Team → People: finding an account, and getting a hacked one back to its owner.
import { describe, expect, it } from 'vitest';
import type { AdminAccount } from '@tt/contract';
import { createApp } from '../src/app.ts';
import { MemoryTables } from '../src/db/tables.ts';
import { buildBase } from '../src/seed/base.ts';

const ENV = { LOCAL_RADIUS_MI: '40', TEAM_EMAILS: 'team@example.com' };
function setup() {
  const store = buildBase();
  const tables = new MemoryTables(store);
  const app = createApp(store, { demo: false, tables });
  const call = (path: string, init: RequestInit & { cookie?: string } = {}) => {
    const headers = new Headers(init.headers);
    if (init.cookie) headers.set('cookie', init.cookie);
    if (init.body) headers.set('content-type', 'application/json');
    return app.request(path, { ...init, headers }, ENV);
  };
  const codeFor = async (email: string) => { const m = (await tables.outbox.recent(50)).find((x) => x.to === email); const c = m && /\b(\d{6})\b/.exec(m.subject); if (!c) throw new Error(`no code for ${email}: ${JSON.stringify((await tables.outbox.recent(5)).map((x) => [x.to, x.subject]))}`); return c[1]!; };
  const signIn = async (email: string, displayName = 'Someone') => {
    await call('/api/auth/code', { method: 'POST', body: JSON.stringify({ email }) });
    const r = await call('/api/auth/verify', { method: 'POST', body: JSON.stringify({ email, code: await codeFor(email), signup: { displayName, frontend: 'pro', adult: true } }) });
    return { r, cookie: /tt_s=[0-9a-f]{64}/.exec(r.headers.get('set-cookie') ?? '')?.[0] ?? '' };
  };
  const me = async (cookie: string) => ((await (await call('/api/me', { cookie })).json()) as { account: { id: string } | null }).account;
  return { store, tables, call, signIn, me };
}

describe('Team → People', () => {
  it('finds an account by email, name or handle; only the team can look', async () => {
    const { call, signIn, me } = setup();
    const team = (await signIn('team@example.com', 'Team')).cookie;
    const rosa = (await signIn('rosa@example.com', 'Rosa Diaz')).cookie;
    await call('/api/me/profiles', { method: 'POST', cookie: rosa, body: JSON.stringify({ name: 'Rosa Lens', categorySlug: 'event-photography', headline: 'Event photos', areaSlug: 'ybor', fromCents: 30000 }) });
    const find = async (q: string) => (await (await call(`/api/admin/accounts?q=${encodeURIComponent(q)}`, { cookie: team })).json()) as AdminAccount[];
    for (const q of ['rosa@example.com', 'ROSA@example.com', 'diaz', 'rosa-lens']) expect((await find(q)).map((x) => x.email), q).toEqual(['rosa@example.com']);
    const [r] = await find('rosa@example.com');
    expect(r).toMatchObject({ displayName: 'Rosa Diaz', sessions: 1, pausedAt: null, profiles: [{ handle: 'rosa-lens', name: 'Rosa Lens' }] });
    expect((await call('/api/admin/accounts?q=rosa', { cookie: rosa })).status).toBe(403);
    expect((await me(rosa))?.id).toBe(r!.id);
  });

  it('a hacked account: sign it out and pause it, give it back by email, then lift the pause', async () => {
    const { tables, call, signIn, me } = setup();
    const team = (await signIn('team@example.com', 'Team')).cookie;
    const thief = (await signIn('rosa@example.com', 'Rosa')).cookie; // whoever holds a session
    const id = (await me(thief))!.id;
    const act = (path: string, body?: unknown, method = 'POST') => call(`/api/admin/accounts/${id}${path}`, { method, cookie: team, body: body ? JSON.stringify(body) : undefined });

    expect((await act('/pause', { paused: true, note: 'owner wrote in: not me signing in' })).status).toBe(200);
    expect(await me(thief)).toBeNull();
    const again = await signIn('rosa@example.com');
    expect(again.r.status).toBe(403);
    expect(((await again.r.json()) as { error: string }).error).toBe('account_paused');

    // The owner proved who they are (outside the app) and has a new address.
    expect((await act('/email', { email: 'rosa.new@example.com' }, 'PUT')).status).toBe(400); // not typed out
    const moved = await (await act('/email', { email: 'Rosa.New@example.com', confirm: 'CHANGE' }, 'PUT')).json() as AdminAccount;
    expect(moved.email).toBe('rosa.new@example.com');
    expect((await tables.outbox.recent(20)).some((m) => m.to === 'rosa@example.com' && /team changed your email/.test(m.subject))).toBe(true);
    // Another account's email can't be taken.
    expect((await act('/email', { email: 'team@example.com', confirm: 'CHANGE' }, 'PUT')).status).toBe(409);

    expect(((await (await act('/pause', { paused: false })).json()) as AdminAccount).pausedAt).toBeNull();
    const owner = await signIn('rosa.new@example.com');
    expect(owner.r.status).toBe(200);
    expect((await me(owner.cookie))!.id).toBe(id);
    // The old address no longer leads to this account.
    expect(await (await call('/api/admin/accounts?q=rosa@example.com', { cookie: team })).json()).toEqual([]);
  });

  it('sign out everywhere ends every device; the team can\'t pause itself', async () => {
    const { call, signIn, me } = setup();
    const team = (await signIn('team@example.com', 'Team')).cookie;
    const a = (await signIn('vee@example.com', 'Vee')).cookie;
    const b = (await signIn('vee@example.com')).cookie;
    const id = (await me(a))!.id;
    const out = await (await call(`/api/admin/accounts/${id}/signout`, { method: 'POST', cookie: team })).json() as AdminAccount & { ended: number };
    expect(out).toMatchObject({ ended: 2, sessions: 0 });
    expect(await me(a)).toBeNull(); expect(await me(b)).toBeNull();
    const self = (await me(team))!.id;
    expect((await call(`/api/admin/accounts/${self}/pause`, { method: 'POST', cookie: team, body: JSON.stringify({ paused: true }) })).status).toBe(400);
  });

  it('hides a profile with a reason its owner is told, and shows it again', async () => {
    const { store, call, signIn } = setup();
    const team = (await signIn('team@example.com', 'Team')).cookie;
    const nia = (await signIn('nia@example.com', 'Nia')).cookie;
    await call('/api/me/profiles', { method: 'POST', cookie: nia, body: JSON.stringify({ name: 'Nia Shoots', categorySlug: 'event-photography', headline: 'Event photos', areaSlug: 'ybor', fromCents: 30000 }) });
    expect((await call('/api/admin/profiles/nia-shoots/hide', { method: 'POST', cookie: team, body: JSON.stringify({ note: '' }) })).status).toBe(400);
    expect((await call('/api/admin/profiles/nia-shoots/hide', { method: 'POST', cookie: team, body: JSON.stringify({ note: 'Three clients said you never showed up.' }) })).status).toBe(200);
    expect((await call('/api/profiles/nia-shoots')).status).toBe(404);
    const map = async () => ((await (await call('/api/sitemap')).json()) as { handles: string[] }).handles;
    expect(await map()).not.toContain('nia-shoots'); // and out of the sitemap
    expect(store.notifications.some((n) => /never showed up/.test(n.text))).toBe(true);
    await call('/api/admin/profiles/nia-shoots/unhide', { method: 'POST', cookie: team });
    expect((await call('/api/profiles/nia-shoots')).status).toBe(200);
    expect(await map()).toContain('nia-shoots');
  });
});
