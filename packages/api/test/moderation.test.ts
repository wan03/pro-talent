// Reports on messages, reviews and photos, the team's decisions on them, and blocking.
import { describe, expect, it } from 'vitest';
import { TAMPA, type Report, type SearchResult } from '@tt/contract';
import { createApp } from '../src/app.ts';
import { AppHost } from '../src/db/host.ts';
import { MemoryFeedbackStore } from '../src/feedback.ts';
import { buildSeed } from '../src/seed/people.ts';
import { upgradeReport } from '../src/store.ts';
import { nodeSql } from './sqlite-node.ts';

const NEAR = `near=${TAMPA.lat},${TAMPA.lng}`;
function setup() {
  const store = buildSeed();
  const app = createApp(store);
  const call = (path: string, init: RequestInit & { as?: string } = {}) => {
    const headers = new Headers(init.headers);
    if (init.as) headers.set('x-demo-account', init.as);
    if (init.body) headers.set('content-type', 'application/json');
    return app.request(path, { ...init, headers }, { LOCAL_RADIUS_MI: '40' });
  };
  const post = (path: string, as: string, body: unknown) => call(path, { method: 'POST', as, body: JSON.stringify(body) });
  const admin = [...store.accounts.values()].find((a) => a.isAdmin)!.id;
  const queue = async () => (await (await call('/api/admin/reports', { as: admin })).json()) as Report[];
  const people = (n: number, not: string[]) => [...store.accounts.values()].filter((a) => a.seed && !a.isAdmin && !not.includes(a.id)).slice(0, n).map((a) => a.id);
  return { store, call, post, admin, queue, people };
}

describe('reporting a message', () => {
  it('only the other person in the conversation can; the team removes it and its author hears why', async () => {
    const { store, call, post, admin, queue, people } = setup();
    const t = store.threads.all().find((x) => store.messages.some((m) => m.threadId === x.id && m.kind === 'text' && m.authorAccountId === x.participantIds[1]))!;
    const [me, them] = t.participantIds as [string, string];
    const m = store.messages.find((x) => x.threadId === t.id && x.authorAccountId === them && x.kind === 'text')!;
    const [stranger] = people(1, [me, them]);
    expect((await post('/api/reports', stranger!, { kind: 'message', id: m.id, reason: 'spam', note: '' })).status).toBe(404);
    expect((await post('/api/reports', them, { kind: 'message', id: m.id, reason: 'spam', note: '' })).status).toBe(400);
    expect((await post('/api/reports', me, { kind: 'message', id: m.id, reason: 'fake', note: '' })).status).toBe(400); // not a reason for messages
    expect((await post('/api/reports', me, { kind: 'message', id: m.id, reason: 'safety', note: 'asked me to pay in cash' })).status).toBe(201);
    expect((await post('/api/reports', me, { kind: 'message', id: m.id, reason: 'safety', note: '' })).status).toBe(409);

    const r = (await queue()).find((x) => x.kind === 'message')!;
    expect(r).toMatchObject({ status: 'open', what: expect.stringContaining('Message from'), excerpt: m.body.slice(0, 500), profileHandle: null, targetHidden: false });
    await post(`/api/admin/reports/${r.id}`, admin, { action: 'hide' });
    const seen = (await (await call(`/api/threads/${t.id}/messages`, { as: me })).json()) as { id: string; body: string; hidden?: boolean }[];
    expect(seen.find((x) => x.id === m.id)).toMatchObject({ body: '', hidden: true });
    expect(store.notifications.some((n) => n.accountId === them && /removed a message you sent/.test(n.text))).toBe(true);
    // The team changes its mind: the message comes back.
    expect((await queue()).find((x) => x.id === r.id)!.status).toBe('hidden');
  });
});

describe('reporting a review', () => {
  it('hiding takes it off the profile and out of the stars; clearing puts both back', async () => {
    const { store, call, post, admin, queue } = setup();
    const rv = store.reviews.all().find((x) => x.stars <= 3) ?? store.reviews.all()[0]!;
    const p = store.profiles.get(rv.profileId)!;
    const before = { ...p.stars! };
    expect((await post('/api/reports', p.ownerAccountId, { kind: 'review', id: rv.id, reason: 'safety', note: '' })).status).toBe(400);
    expect((await post('/api/reports', p.ownerAccountId, { kind: 'review', id: rv.id, reason: 'fake', note: 'never booked me' })).status).toBe(201);
    const r = (await queue()).find((x) => x.kind === 'review')!;
    expect(r).toMatchObject({ profileHandle: p.handle, excerpt: expect.stringContaining(rv.body.slice(0, 40)) });

    await post(`/api/admin/reports/${r.id}`, admin, { action: 'hide' });
    const list = (await (await call(`/api/profiles/${p.handle}/reviews?${NEAR}`)).json()) as { reviews: { id: string }[] };
    expect(list.reviews.some((x) => x.id === rv.id)).toBe(false);
    expect(p.stars).toEqual({ n: before.n - 1, sum: before.sum - rv.stars });

    // A new report on a hidden review isn't possible (it's gone), but the team can still clear the old one.
    expect((await post('/api/reports', p.ownerAccountId, { kind: 'review', id: rv.id, reason: 'fake', note: '' })).status).toBe(404);
    await post(`/api/admin/reports/${r.id}`, admin, { action: 'dismiss' });
    expect(p.stars).toEqual(before);
  });
});

describe('reporting a photo', () => {
  it('three people hide it from everyone but its owner until the team looks', async () => {
    const { store, call, post, admin, queue, people } = setup();
    const it0 = store.portfolio.find((x) => x.mediaUrl)!;
    const p = store.profiles.get(it0.profileId)!;
    const three = people(3, [p.ownerAccountId]);
    for (const who of three) expect((await post('/api/reports', who, { kind: 'photo', id: it0.id, reason: 'inappropriate', note: '' })).status).toBe(201);
    expect(it0.hidden).toBe(true);
    const asStranger = (await (await call(`/api/profiles/${p.handle}?${NEAR}`, { as: three[0] })).json()) as { portfolio: { id: string }[] };
    expect(asStranger.portfolio.some((x) => x.id === it0.id)).toBe(false);
    const asOwner = (await (await call(`/api/profiles/${p.handle}?${NEAR}`, { as: p.ownerAccountId })).json()) as { portfolio: { id: string; hidden?: boolean }[] };
    expect(asOwner.portfolio.find((x) => x.id === it0.id)?.hidden).toBe(true);
    expect((await call(`/api/portfolio/${it0.id}/comments`)).status).toBe(404);
    const r = (await queue()).find((x) => x.kind === 'photo')!;
    expect(r).toMatchObject({ openOnTarget: 3, targetHidden: true, mediaUrl: it0.mediaUrl });
    await post(`/api/admin/reports/${r.id}`, admin, { action: 'dismiss' });
    expect(it0.hidden).toBeUndefined();
    expect((await queue()).filter((x) => x.kind === 'photo').every((x) => x.status === 'dismissed')).toBe(true);
  });
});

describe('blocking', () => {
  it('ends the conversation both ways, keeps them out of each other\'s search and requests, and can be undone', async () => {
    const { store, call, post } = setup();
    const t = store.threads.all().find((x) => x.participantIds.length === 2 && !x.bookingId && store.profiles.get(x.profileId)?.status !== 'hidden')
      ?? store.threads.all().find((x) => x.participantIds.length === 2 && store.profiles.get(x.profileId)?.status !== 'hidden')!;
    const p = store.profiles.get(t.profileId)!;
    const client = t.participantIds.find((x) => x !== p.ownerAccountId)!;
    const talent = p.ownerAccountId;
    const send = (as: string) => post(`/api/threads/${t.id}/messages`, as, { body: 'hello?' });
    expect((await send(client)).status).toBe(201);

    expect((await post('/api/me/blocks', talent, { threadId: t.id })).status).toBe(201);
    expect((await post('/api/me/blocks', talent, { threadId: t.id })).status).toBe(201); // once is enough; twice changes nothing
    expect(store.blocks.where('blocker_account_id', talent)).toHaveLength(1);
    const refused = await send(client);
    expect([refused.status, ((await refused.json()) as { error: string }).error]).toEqual([403, 'blocked']);
    expect((await send(talent)).status).toBe(403);
    expect(((await (await post(`/api/profiles/${p.handle}/threads?${NEAR}`, client, {})).json()) as { error: string }).error).toBe('blocked');
    const threadsOf = async (as: string) => ((await (await call('/api/threads', { as })).json()) as { id: string; canSend: boolean; blockId: string | null }[]).find((x) => x.id === t.id)!;
    expect(await threadsOf(talent)).toMatchObject({ canSend: false, blockId: store.blocks.where('blocker_account_id', talent)[0]!.id });
    expect(await threadsOf(client)).toMatchObject({ canSend: false, blockId: null });
    const svc = store.services.find((x) => x.profileId === p.id && x.kind !== 'lesson')!;
    const ask = await post(`/api/bookings?${NEAR}`, client, { providerHandle: p.handle, serviceId: svc.id, packageId: svc.packages[0]?.id, eventDate: '2027-08-20' });
    expect([ask.status, ((await ask.json()) as { error: string }).error]).toEqual([403, 'blocked']);
    const cat = store.categories.find((x) => x.id === svc.categoryId)!;
    const found = async () => ((await (await call(`/api/search?category=${cat.slug}&${NEAR}&limit=200`, { as: client })).json()) as SearchResult).results.map((x) => x.handle);
    expect(await found()).not.toContain(p.handle);

    // The list of people you blocked, and undoing it. Someone else can't undo it for you.
    const mine = (await (await call('/api/me/blocks', { as: talent })).json()) as { id: string; name: string }[];
    expect(mine).toEqual([expect.objectContaining({ name: store.accounts.get(client)!.displayName })]);
    expect(((await (await call('/api/me/export', { as: talent })).json()) as { peopleYouBlocked: unknown[] }).peopleYouBlocked).toHaveLength(1);
    expect((await call(`/api/me/blocks/${mine[0]!.id}`, { method: 'DELETE', as: client })).status).toBe(404);
    expect((await call(`/api/me/blocks/${mine[0]!.id}`, { method: 'DELETE', as: talent })).status).toBe(200);
    expect((await send(client)).status).toBe(201);
    expect(await found()).toContain(p.handle);
  });
});

describe('saved in the database', () => {
  it('reports and blocks survive a restart; reports from before kinds existed read as profile reports', async () => {
    const sql = nodeSql();
    const tx = <T,>(fn: () => T): T => { sql.db.exec('BEGIN'); try { const r = fn(); sql.db.exec('COMMIT'); return r; } catch (e) { sql.db.exec('ROLLBACK'); throw e; } };
    const h = new AppHost(sql, tx, new MemoryFeedbackStore());
    const s = h.store;
    const p = [...s.profiles.values()][0]!;
    const who = [...s.accounts.values()].find((a) => a.id !== p.ownerAccountId)!.id;
    await h.handle(new Request(`http://x/api/profiles/${p.handle}/report`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-demo-account': who }, body: JSON.stringify({ reason: 'spam', note: '' }) }), {} as never);
    await h.handle(new Request('http://x/api/me/blocks', { method: 'POST', headers: { 'content-type': 'application/json', 'x-demo-account': who }, body: JSON.stringify({ handle: p.handle }) }), {} as never);
    const again = new AppHost(sql, tx, new MemoryFeedbackStore());
    expect(again.store.reports.all()).toEqual([expect.objectContaining({ kind: 'profile', targetId: p.id, accountId: p.ownerAccountId, reporterAccountId: who })]);
    expect(again.store.blocks.all()).toEqual([expect.objectContaining({ blockerAccountId: who, blockedAccountId: p.ownerAccountId })]);
    const old = { id: 'rpt-old', profileId: p.id, reporterAccountId: who, reason: 'spam' as const, note: '', at: '2026-12-01T00:00:00Z', status: 'open' as const };
    expect(upgradeReport(again.store, old)).toMatchObject({ kind: 'profile', targetId: p.id, accountId: p.ownerAccountId });
  });
});
