// Per-account limits (ID-4): messages, new conversations and reports stop at the account's hourly and daily caps,
// whatever network the requests come from, with words that say what was limited. Other people are unaffected.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app.ts';
import { ACCOUNT_LIMITS } from '../src/context.ts';
import { buildSeed } from '../src/seed/people.ts';

const NEAR = 'near=27.9506,-82.4572';
function setup() {
  const store = buildSeed();
  const app = createApp(store);
  let ip = 0;
  const call = (path: string, init: RequestInit & { as?: string; json?: unknown } = {}) => {
    const headers = new Headers(init.headers);
    if (init.as) headers.set('x-demo-account', init.as);
    headers.set('cf-connecting-ip', `198.51.100.${(ip++ % 250) + 1}`); // a new network on every request
    const body = init.json !== undefined ? JSON.stringify(init.json) : init.body;
    if (body) headers.set('content-type', 'application/json');
    return app.request(path, { ...init, method: init.method ?? (body ? 'POST' : 'GET'), body, headers }, { LOCAL_RADIUS_MI: '40' });
  };
  const demo = (label: string) => [...store.accounts.values()].find((a) => a.displayName.includes(label))!.id;
  return { store, call, demo };
}
async function djs(call: ReturnType<typeof setup>['call'], as: string) {
  return ((await (await call(`/api/search?category=club-dj&${NEAR}&limit=200`, { as })).json()) as { results: { handle: string }[] }).results.map((x) => x.handle);
}

afterEach(() => { vi.useRealTimers(); });

describe('per-account limits', () => {
  it('messages: 60 an hour, then 429 with the reason; someone else can still write; a new hour opens again; 300 a day', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2027-01-12T09:00:00Z'));
    const { call, demo } = setup();
    const me = demo('hiring in Tampa');
    const [dj] = await djs(call, me);
    const th = ((await (await call(`/api/profiles/${dj}/threads?${NEAR}`, { as: me, method: 'POST' })).json()) as { id: string }).id;
    const send = (i: number) => call(`/api/threads/${th}/messages`, { as: me, json: { body: `hello ${i}` } });
    const [perHour, perDay] = ACCOUNT_LIMITS.message;
    for (let i = 0; i < perHour; i++) expect((await send(i)).status, `message ${i + 1}`).toBe(201);
    const r = await send(perHour);
    expect(r.status).toBe(429);
    expect(((await r.json()) as { message: string }).message).toBe(`That's the most messages for now: up to ${perHour} an hour and ${perDay} a day. Try again later.`);
    for (let h = 1; h < perDay / perHour; h++) {
      vi.setSystemTime(new Date(`2027-01-12T${String(9 + h).padStart(2, '0')}:00:00Z`));
      for (let i = 0; i < perHour; i++) expect((await send(h * 100 + i)).status, `hour ${h}, message ${i + 1}`).toBe(201);
    }
    vi.setSystemTime(new Date('2027-01-12T20:00:00Z'));
    expect((await send(999)).status, 'the day\'s cap').toBe(429);
    vi.setSystemTime(new Date('2027-01-13T00:00:01Z'));
    expect((await send(1000)).status, 'a new day').toBe(201);
  });

  it('a refused message is not stored, and another person can still write in the same hour', async () => {
    const { call, demo, store } = setup();
    const me = demo('hiring in Tampa');
    const [dj] = await djs(call, me);
    const th = ((await (await call(`/api/profiles/${dj}/threads?${NEAR}`, { as: me, method: 'POST' })).json()) as { id: string }).id;
    for (let i = 0; i < ACCOUNT_LIMITS.message[0]; i++) await call(`/api/threads/${th}/messages`, { as: me, json: { body: `m${i}` } });
    expect((await call(`/api/threads/${th}/messages`, { as: me, json: { body: 'one too many' } })).status).toBe(429);
    const bodies = ((await (await call(`/api/threads/${th}/messages`, { as: me })).json()) as { body: string }[]).map((m) => m.body);
    expect(bodies).not.toContain('one too many');
    const djOwner = store.threads.get(th)!.participantIds.find((x) => x !== me)!;
    expect((await call(`/api/threads/${th}/messages`, { as: djOwner, json: { body: 'I can still answer' } })).status).toBe(201);
  });

  it('new conversations: 20 an hour; opening one you already have does not count', async () => {
    const { call, demo } = setup();
    const me = demo('hiring in Tampa');
    const all = [...new Set([...(await djs(call, me)), ...((await (await call(`/api/search?${NEAR}&limit=200`, { as: me })).json()) as { results: { handle: string }[] }).results.map((x) => x.handle)])];
    const [perHour] = ACCOUNT_LIMITS.thread;
    expect(all.length).toBeGreaterThan(perHour + 1);
    const open = (h: string) => call(`/api/profiles/${h}/threads?${NEAR}`, { as: me, method: 'POST' });
    let made = 0; const opened: string[] = [];
    for (const h of all) { const r = await open(h); if (r.status === 201) { made++; opened.push(h); } if (made === perHour) break; }
    expect(made).toBe(perHour);
    expect((await open(opened[0]!)).status, 'reopening one I have').toBe(201);
    const next = all.find((h) => !opened.includes(h))!;
    const r = await open(next);
    expect(r.status).toBe(429);
    expect(((await r.json()) as { message: string }).message).toMatch(/most new conversations/);
  });

  it('reports: 10 an hour per account', async () => {
    const { call, demo } = setup();
    const me = demo('hiring in Tampa');
    const handles = ((await (await call(`/api/search?${NEAR}&limit=200`, { as: me })).json()) as { results: { handle: string }[] }).results.map((x) => x.handle);
    const [perHour] = ACCOUNT_LIMITS.report;
    expect(handles.length).toBeGreaterThan(perHour + 1);
    const report = (h: string) => call(`/api/profiles/${h}/report`, { as: me, json: { reason: 'spam', note: 'test' } });
    let filed = 0, i = 0;
    while (filed < perHour && i < handles.length) if ((await report(handles[i++]!)).status < 300) filed++;
    expect(filed).toBe(perHour);
    expect((await report(handles[i]!)).status, 'the next report').toBe(429);
  });

  it('a duplicate report is refused as a duplicate and does not use up the allowance', async () => {
    const { call, demo } = setup();
    const me = demo('hiring in Tampa');
    const handles = ((await (await call(`/api/search?${NEAR}&limit=200`, { as: me })).json()) as { results: { handle: string }[] }).results.map((x) => x.handle);
    const report = (h: string) => call(`/api/profiles/${h}/report`, { as: me, json: { reason: 'spam', note: 'test' } });
    expect((await report(handles[0]!)).status).toBe(201);
    for (let k = 0; k < 15; k++) expect((await report(handles[0]!)).status, 'duplicate').toBe(409);
    let filed = 1, i = 1;
    while (filed < ACCOUNT_LIMITS.report[0] && i < handles.length) if ((await report(handles[i++]!)).status === 201) filed++;
    expect(filed, 'all 10 real reports went through after 15 duplicates').toBe(ACCOUNT_LIMITS.report[0]);
  });
});
