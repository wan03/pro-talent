// Team alerts (OPS-2, PAY-4): limits at 50% and 80%, the ledger and processor disagreeing, a run of server errors.
// Each reaches every team account in the app and by email, once a day.
import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app.ts';
import { MemoryTables } from '../src/db/tables.ts';
import { buildBase } from '../src/seed/base.ts';

const ENV = { LOCAL_RADIUS_MI: '40', TEAM_EMAILS: 'team@example.com,ops@example.com' };
function setup() {
  const store = buildBase();
  const tables = new MemoryTables(store);
  const usage = { requests: 1, rowsRead: 1, rowsWritten: 1 };
  let broken = false;
  const health = () => {
    if (broken) throw new Error('meter unreadable');
    return { today: { percent: { ...usage } }, resetsAt: new Date(Date.UTC(2027, 0, 11)).toISOString() };
  };
  const app = createApp(store, { demo: false, tables, health });
  const call = (path: string, init: RequestInit & { cookie?: string; json?: unknown } = {}) => {
    const headers = new Headers(init.headers);
    if (init.cookie) headers.set('cookie', init.cookie);
    const body = init.json !== undefined ? JSON.stringify(init.json) : init.body;
    if (body) headers.set('content-type', 'application/json');
    return app.request(path, { ...init, body, headers }, ENV);
  };
  const signIn = async (email: string) => {
    await call('/api/auth/code', { method: 'POST', json: { email } });
    const code = /\b(\d{6})\b/.exec((await tables.outbox.recent(50)).find((m) => m.to === email)!.subject)![1]!;
    const r = await call('/api/auth/verify', { method: 'POST', json: { email, code, signup: { displayName: email.split('@')[0], frontend: 'pro', adult: true } } });
    return /tt_s=[0-9a-f]{64}/.exec(r.headers.get('set-cookie') ?? '')![0];
  };
  const cron = async () => ((await (await call('/api/internal/check', { method: 'POST', headers: { 'x-tt-internal': 'cron' } })).json()) as { raised: string[] }).raised;
  const mailed = async (to: string) => (await tables.outbox.recent(100)).filter((m) => m.to === to && !/is your TampaTalent code/.test(m.subject));
  return { store, call, signIn, cron, mailed, usage, breakIt: (on: boolean) => { broken = on; } };
}

describe('team alerts', () => {
  it('a daily limit at 50% and then 80%: each told once, to every team account, in the app and by email', async () => {
    const { call, signIn, cron, mailed, usage } = setup();
    const team = await signIn('team@example.com'); await signIn('ops@example.com');
    expect(await cron()).toEqual([]);
    usage.rowsRead = 52.5;
    expect(await cron()).toEqual(['limit-rowsRead-50']);
    expect(await cron()).toEqual([]); // once a day
    usage.rowsRead = 81;
    expect(await cron()).toEqual(['limit-rowsRead-80']);
    const notes = (await (await call('/api/notifications', { cookie: team })).json()) as { items?: { kind: string; text: string }[] } | { kind: string; text: string }[];
    const list = Array.isArray(notes) ? notes : notes.items ?? [];
    expect(list.filter((n) => n.kind === 'alert').map((n) => n.text)).toEqual(expect.arrayContaining([expect.stringContaining("81% of today's free rows read are used")]));
    for (const to of ['team@example.com', 'ops@example.com']) expect((await mailed(to)).length, to).toBe(2);
    usage.rowsRead = 100;
    expect(await cron()).toEqual(['limit-rowsRead-100']);
    const shown = (await (await call('/api/admin/alerts', { cookie: team })).json()) as { key: string; text: string }[];
    expect(shown.map((x) => x.key)).toEqual(['limit-rowsRead-100', 'limit-rowsRead-80', 'limit-rowsRead-50']);
    expect(shown[0]!.text).toMatch(/used up: the site is paused until/);
  });

  it('the ledger and the processor disagree (a seeded mismatch): the team is told', async () => {
    const { store, signIn, cron, mailed } = setup();
    await signIn('team@example.com');
    expect(await cron()).toEqual([]);
    (store.fake as unknown as { balance: number }).balance += 500;
    expect(await cron()).toEqual(['reconcile']);
    expect((await mailed('team@example.com'))[0]!.body).toMatch(/ours says \$0\.00, theirs \$5\.00/);
  });

  it('ten server errors within an hour: the team is told', async () => {
    const { call, signIn, cron, breakIt } = setup();
    const team = await signIn('team@example.com');
    breakIt(true);
    for (let i = 0; i < 9; i++) expect((await call('/api/admin/health', { cookie: team })).status).toBe(500);
    breakIt(false);
    expect(await cron()).toEqual([]);
    breakIt(true); await call('/api/admin/health', { cookie: team }); breakIt(false);
    expect(await cron()).toEqual(['errors']);
  });

  it('only the cron trigger can ask for a check; only the team can read alerts', async () => {
    const { call, signIn } = setup();
    expect((await call('/api/internal/check', { method: 'POST' })).status).toBe(404);
    expect((await call('/api/internal/check', { method: 'POST', headers: { 'x-tt-internal': 'nope' } })).status).toBe(404);
    const someone = await signIn('someone@example.com');
    expect((await call('/api/admin/alerts', { cookie: someone })).status).toBe(403);
  });
});
