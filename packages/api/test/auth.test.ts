import { setEmail } from '../src/store.ts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app.ts';
import { buildSeed } from '../src/seed/people.ts';
import { CODE_TRIES, newCode } from '../src/routes/auth.ts';
import type { Env } from '../src/context.ts';
import { mailerFor } from '../src/mail.ts';
import { MemoryTables } from '../src/db/tables.ts';

function setup(env: Partial<Env> = {}) {
  const store = buildSeed();
  const app = createApp(store);
  const admin = [...store.accounts.values()].find((a) => a.isAdmin)!.id;
  const call = (path: string, init: RequestInit & { as?: string; cookie?: string } = {}) => {
    const headers = new Headers(init.headers);
    if (init.as) headers.set('x-demo-account', init.as);
    if (init.cookie) headers.set('cookie', init.cookie);
    if (init.body) headers.set('content-type', 'application/json');
    return app.request(path, { ...init, headers }, { LOCAL_RADIUS_MI: '40', ...env });
  };
  const post = (path: string, body: unknown, cookie?: string) => call(path, { method: 'POST', body: JSON.stringify(body), cookie });
  const ask = (email: string) => post('/api/auth/code', { email });
  const outbox = async () => (await (await call('/api/admin/outbox', { as: admin })).json()) as { to: string; subject: string; body: string }[];
  const lastCode = async (email: string) => /\b(\d{6})\b/.exec((await outbox()).find((m) => m.to === email)!.body)![1]!;
  const cookieOf = (r: Response) => /tt_s=([0-9a-f]{64})/.exec(r.headers.get('set-cookie') ?? '')?.[0];
  const me = async (cookie?: string) => ((await (await call('/api/me', { cookie })).json()) as { account: { id: string; isAdmin: boolean } | null }).account;
  const join = { displayName: 'Rosa Test', frontend: 'pro', adult: true };
  return { store, call, post, ask, outbox, lastCode, cookieOf, me, join };
}

afterEach(() => { vi.useRealTimers(); });

describe('sign-in with email codes', () => {
  it('codes are six random digits', () => {
    const seen = new Set(Array.from({ length: 200 }, newCode));
    for (const c of seen) expect(c).toMatch(/^\d{6}$/);
    expect(seen.size).toBeGreaterThan(190);
  });

  it('join with a code: account, real session cookie, signed in; the email holds the code, nothing else', async () => {
    const t = setup();
    const r = await t.ask('  Rosa@example.com ');
    expect(r.status).toBe(200);
    const mail = (await t.outbox())[0]!;
    expect(mail.to).toBe('rosa@example.com');
    expect(mail.subject).toMatch(/^\d{6} is your TampaTalent code$/);
    const v = await t.post('/api/auth/verify', { email: 'rosa@example.com', code: await t.lastCode('rosa@example.com'), signup: t.join });
    expect(v.status).toBe(200);
    const set = v.headers.get('set-cookie')!;
    expect(set).toMatch(/HttpOnly/i); expect(set).toMatch(/Secure/i); expect(set).toMatch(/SameSite=Lax/i); expect(set).toMatch(/Max-Age=2592000/);
    const acc = await t.me(t.cookieOf(v));
    expect(acc?.id).toBe(((await v.json()) as { id: string }).id);
    expect(t.store.accounts.get(acc!.id)!.email).toBe('rosa@example.com');
  });

  it("asking for a code answers the same whether or not the account exists", async () => {
    const t = setup();
    const known = [...t.store.accounts.values()][3]!; setEmail(t.store, known, 'known@example.com');
    const a = await (await t.ask('known@example.com')).json();
    const b = await (await t.ask('nobody@example.com')).json();
    expect(a).toEqual(b);
  });

  it('an existing account signs in with just the code; sign-up needs a name and 18+', async () => {
    const t = setup();
    const acc = [...t.store.accounts.values()].find((x) => !x.isAdmin)!; setEmail(t.store, acc, 'dj@example.com');
    await t.ask('dj@example.com');
    const v = await t.post('/api/auth/verify', { email: 'dj@example.com', code: await t.lastCode('dj@example.com') });
    expect(((await v.json()) as { id: string; created: boolean })).toMatchObject({ id: acc.id, created: false });
    await t.ask('new@example.com');
    const code = await t.lastCode('new@example.com');
    expect((await t.post('/api/auth/verify', { email: 'new@example.com', code })).status).toBe(409); // needs_signup, code kept
    expect((await t.post('/api/auth/verify', { email: 'new@example.com', code, signup: { ...t.join, adult: false } })).status).toBe(400);
    expect((await t.post('/api/auth/verify', { email: 'new@example.com', code, signup: t.join })).status).toBe(200);
  });

  it('a code works once', async () => {
    const t = setup();
    await t.ask('once@example.com');
    const code = await t.lastCode('once@example.com');
    expect((await t.post('/api/auth/verify', { email: 'once@example.com', code, signup: t.join })).status).toBe(200);
    expect((await t.post('/api/auth/verify', { email: 'once@example.com', code })).status).toBe(400);
  });

  it(`${CODE_TRIES} wrong tries lock the code, even the right one after`, async () => {
    const t = setup();
    await t.ask('lock@example.com');
    const code = await t.lastCode('lock@example.com');
    const wrong = code === '000000' ? '000001' : '000000';
    const answers: string[] = [];
    for (let i = 0; i < CODE_TRIES; i++) answers.push(((await (await t.post('/api/auth/verify', { email: 'lock@example.com', code: wrong })).json()) as { error: string }).error);
    expect(answers.at(-1)).toBe('code_locked');
    expect((await t.post('/api/auth/verify', { email: 'lock@example.com', code, signup: t.join })).status).toBe(400);
  });

  it('a code expires after 10 minutes', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2027-01-10T12:00:00Z'));
    const t = setup();
    await t.ask('late@example.com');
    const code = await t.lastCode('late@example.com');
    vi.setSystemTime(new Date('2027-01-10T12:10:01Z'));
    expect((await t.post('/api/auth/verify', { email: 'late@example.com', code, signup: t.join })).status).toBe(400);
  });

  it('one new code a minute, five an hour', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2027-01-10T12:00:00Z'));
    const t = setup();
    expect((await t.ask('spam@example.com')).status).toBe(200);
    expect((await t.ask('spam@example.com')).status).toBe(429);
    for (let i = 1; i <= 4; i++) { vi.setSystemTime(new Date(Date.parse('2027-01-10T12:00:00Z') + i * 61_000)); expect((await t.ask('spam@example.com')).status).toBe(200); }
    vi.setSystemTime(new Date(Date.parse('2027-01-10T12:00:00Z') + 5 * 61_000));
    expect(((await (await t.ask('spam@example.com')).json()) as { error: string }).error).toBe('too_many');
    vi.setSystemTime(new Date('2027-01-10T13:01:00Z'));
    expect((await t.ask('spam@example.com')).status).toBe(200);
  });

  it('a session lasts 30 days', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2027-01-10T12:00:00Z'));
    const t = setup();
    await t.ask('s@example.com');
    const cookie = t.cookieOf(await t.post('/api/auth/verify', { email: 's@example.com', code: await t.lastCode('s@example.com'), signup: t.join }));
    vi.setSystemTime(new Date('2027-02-08T12:00:00Z'));
    expect(await t.me(cookie)).not.toBeNull();
    vi.setSystemTime(new Date('2027-02-09T12:00:01Z'));
    expect(await t.me(cookie)).toBeNull();
  });

  it('sign out ends this session; sign out everywhere ends them all', async () => {
    const t = setup();
    const signIn = async () => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(Date.now() + 120_000); await t.ask('two@example.com'); vi.useRealTimers();
      return t.cookieOf(await t.post('/api/auth/verify', { email: 'two@example.com', code: await t.lastCode('two@example.com'), signup: t.join })); };
    const phone = await signIn(); const laptop = await signIn(); const tablet = await signIn();
    expect(await t.me(phone)).not.toBeNull();
    await t.post('/api/auth/signout', {}, phone);
    expect(await t.me(phone)).toBeNull();
    expect(await t.me(laptop)).not.toBeNull();
    const all = await (await t.post('/api/auth/signout-everywhere', {}, laptop)).json() as { ended: number };
    expect(all.ended).toBe(2);
    expect(await t.me(laptop)).toBeNull();
    expect(await t.me(tablet)).toBeNull();
  });

  it('team emails become team accounts when they sign in; nobody else does', async () => {
    const t = setup({ TEAM_EMAILS: 'lead@example.com, ops@example.com' });
    for (const [email, team] of [['ops@example.com', true], ['guest@example.com', false]] as const) {
      await t.ask(email);
      const cookie = t.cookieOf(await t.post('/api/auth/verify', { email, code: await t.lastCode(email), signup: t.join }));
      expect((await t.me(cookie))?.isAdmin).toBe(team);
    }
  });

  it('production refuses the outbox: nobody would get their code', () => {
    expect(() => mailerFor({ MONEY_ENV: 'production' }, new MemoryTables(buildSeed()))).toThrow(/outbox is not allowed in production/);
    expect(mailerFor({ MONEY_ENV: 'preview' }, new MemoryTables(buildSeed())).name).toBe('outbox');
  });
});

describe('an account id signs nobody in', () => {
  it('someone who signed up can only be reached through their own session, not the demo switcher', async () => {
    const t = setup();
    await t.ask('victim@example.com');
    const v = await t.post('/api/auth/verify', { email: 'victim@example.com', code: await t.lastCode('victim@example.com'), signup: t.join });
    const id = ((await v.json()) as { id: string }).id;
    const cookie = t.cookieOf(v)!;
    expect((await t.me(cookie))!.id).toBe(id);
    // The demo header, the demo cookie and the demo sign-in route all refuse a real account.
    expect(((await (await t.call('/api/me', { as: id })).json()) as { account: unknown }).account).toBeNull();
    expect(((await (await t.call('/api/me', { cookie: `tt_demo=${id}` })).json()) as { account: unknown }).account).toBeNull();
    expect((await t.call('/api/me/export', { as: id })).status).toBe(401);
    expect((await t.post('/api/me/email/change', { email: 'attacker@example.com' }, `tt_demo=${id}`)).status).toBe(401);
    expect((await t.post(`/api/demo/login/${id}`, {})).status).toBe(404);
    // Nor is it listed among the demo people.
    const listed = (await (await t.call('/api/demo/accounts')).json()) as { id: string }[];
    expect(listed.some((a) => a.id === id)).toBe(false);
    // The demo people still work.
    expect(listed.length).toBeGreaterThan(10);
    expect(((await (await t.call('/api/me', { as: listed[0]!.id })).json()) as { account: { id: string } }).account.id).toBe(listed[0]!.id);
  });
});

describe('limits per network address', () => {
  it('many addresses from one network get 20 codes an hour, then a 429; another network is unaffected', async () => {
    const t = setup();
    const from = (ip: string, email: string) => t.call('/api/auth/code', { method: 'POST', body: JSON.stringify({ email }), headers: { 'cf-connecting-ip': ip } });
    for (let i = 0; i < 20; i++) expect((await from('203.0.113.7', `n${i}@example.com`)).status).toBe(200);
    const r = await from('203.0.113.7', 'n20@example.com');
    expect(r.status).toBe(429);
    expect(((await r.json()) as { error: string }).error).toBe('too_many');
    expect((await from('198.51.100.9', 'n20@example.com')).status).toBe(200);
  });

  it('the database keeps the count, per window', async () => {
    const { SqlTables } = await import('../src/db/tables.ts');
    const { nodeSql } = await import('./sqlite-node.ts');
    const tables = SqlTables.open(nodeSql());
    for (let i = 0; i < 3; i++) expect(await tables.limits.hit('code:1.2.3.4', '2026-12-22T15', 3)).toBe(true);
    expect(await tables.limits.hit('code:1.2.3.4', '2026-12-22T15', 3)).toBe(false);
    expect(await tables.limits.hit('code:1.2.3.4', '2026-12-22T16', 3)).toBe(true);
    expect(await tables.limits.hit('code:5.6.7.8', '2026-12-22T15', 3)).toBe(true);
  });
});
