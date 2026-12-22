import { describe, expect, it } from 'vitest';
import { TAMPA, type ProfileFull, type SearchResult } from '@tt/contract';
import { AppHost } from '../src/db/host.ts';
import { encode, type Roots } from '../src/db/persist.ts';
import { saveLegacy } from '../src/db/legacy.ts';
import type { Sql } from '../src/db/sql.ts';
import { MemoryFeedbackStore } from '../src/feedback.ts';
import { nodeSql } from './sqlite-node.ts';

const env = { LOCAL_RADIUS_MI: '40' };
const near = `near=${TAMPA.lat},${TAMPA.lng}`;

/** Counts the rows SELECTs hand back: what a Durable Object start would be charged for, near enough. */
function counting(sql: ReturnType<typeof nodeSql>) {
  const c = { rows: 0 };
  const wrapped: Sql & { db: typeof sql.db } = { db: sql.db, exec: (q, ...p) => { const r = sql.exec(q, ...p); const rows = r.toArray(); c.rows += rows.length; return { toArray: () => rows as never } } };
  return { wrapped, c };
}
function db() {
  const sql = nodeSql();
  const tx = <T,>(fn: () => T): T => { sql.db.exec('BEGIN'); try { const r = fn(); sql.db.exec('COMMIT'); return r; } catch (e) { sql.db.exec('ROLLBACK'); throw e; } };
  return { sql, tx };
}
const caller = (h: AppHost) => (path: string, init: RequestInit & { as?: string } = {}) => {
  const headers = new Headers(init.headers);
  if (init.as) headers.set('x-demo-account', init.as);
  if (init.body) headers.set('content-type', 'application/json');
  return h.handle(new Request(`http://api${path}`, { ...init, headers }), env);
};
/** The records as one string, minus live services, to compare two servers. */
const snapshot = (h: AppHost) => encode({ app: Object.fromEntries(Object.entries(h.store).filter(([k]) => k !== 'money' && k !== 'fake')), money: h.store.money!.parts(), fake: h.store.fake!.parts() });

async function busyServer() {
  const { sql, tx } = db();
  const fb = new MemoryFeedbackStore();
  const h = new AppHost(sql, tx, fb);
  const call = caller(h);
  const acc = [...h.store.accounts.values()];
  const hirer = acc.find((a) => a.displayName.includes('hiring in Tampa'))!.id;
  const admin = acc.find((a) => a.isAdmin)!.id;
  const s = (await (await call(`/api/search?category=club-dj&${near}`)).json()) as SearchResult;
  const dj = (await (await call(`/api/profiles/${s.results[0]!.handle}?${near}`)).json()) as ProfileFull;
  const svc = dj.services.find((x) => x.packages.length && x.kind !== 'lesson')!;
  const b = await (await call(`/api/bookings?${near}`, { method: 'POST', as: hirer, body: JSON.stringify({ providerHandle: dj.handle, serviceId: svc.id, packageId: svc.packages[0]!.id, eventDate: '2027-03-05', venueId: 'v-ritz' }) })).json() as { id: string };
  const owner = h.store.profiles.get(dj.id)!.ownerAccountId;
  await call(`/api/bookings/${b.id}/accept`, { method: 'POST', as: owner });
  expect((await call(`/api/bookings/${b.id}/pay`, { method: 'POST', as: hirer, body: JSON.stringify({ agreeTerms: true, card: '4242424242424242' }) })).status).toBe(200);
  await call(`/api/me/profiles/${dj.handle}/payouts/bank`, { method: 'POST', as: owner, body: JSON.stringify({ routing: '110000000', account: '000123456789' }) });
  await call(`/api/bookings/${b.id}/complete`, { method: 'POST', as: owner });
  await call('/api/admin/money/clock', { method: 'POST', as: admin, body: JSON.stringify({ hours: 80 }) });
  return { sql, tx, fb, h, call, hirer, admin, bookingId: b.id };
}

describe('the app in SQLite', () => {
  it('a second server on the same database has exactly the same records, money included', async () => {
    const { sql, tx, fb, h, hirer, admin, bookingId } = await busyServer();
    const h2 = new AppHost(sql, tx, fb);
    expect(h2.loaded).toBe(true);
    expect(snapshot(h2)).toBe(snapshot(h));
    const call2 = caller(h2);
    const b1 = await (await caller(h)(`/api/bookings/${bookingId}`, { as: hirer })).json() as { money: { payout: { status: string } } };
    const b2 = await (await call2(`/api/bookings/${bookingId}`, { as: hirer })).json();
    expect(b2).toEqual(b1);
    expect(b1.money.payout.status).toBe('paid');
    const m = await (await call2('/api/admin/money', { as: admin })).json() as { reconcile: { matches: boolean; ledgerCents: number } };
    expect(m.reconcile.matches).toBe(true);
    expect(m.reconcile.ledgerCents).toBeGreaterThan(0);
    // And it keeps working: a new id doesn't collide with an old one.
    const thread = (b2 as { threadId: string }).threadId;
    const r = await call2(`/api/threads/${thread}/messages`, { method: 'POST', as: hirer, body: JSON.stringify({ body: 'Thanks!' }) });
    expect(r.status).toBeLessThan(300);
  });

  it('after a request only what changed is written', async () => {
    const { h, call, hirer, bookingId } = await busyServer();
    const b = await (await call(`/api/bookings/${bookingId}`, { as: hirer })).json() as { threadId: string };
    expect(h.lastSave.written).toBe(0);
    await call(`/api/threads/${b.threadId}/messages`, { method: 'POST', as: hirer, body: JSON.stringify({ body: 'See you there' }) });
    expect(h.lastSave.written).toBeGreaterThan(0);
    expect(h.lastSave.written).toBeLessThan(8);
    expect(h.lastSave.ms).toBeLessThan(500);
  });

  it("the team can reset the demo; others can't", async () => {
    const { sql, tx, fb, h, call, hirer, admin, bookingId } = await busyServer();
    expect((await call('/api/admin/demo/reset', { method: 'POST', as: hirer })).status).toBe(403);
    expect((await call('/api/admin/demo/reset', { method: 'POST', as: admin })).status).toBe(200);
    expect(h.store.bookings.has(bookingId)).toBe(false);
    expect(h.store.money!.store.recentPayments(1)).toEqual([]);
    const h2 = new AppHost(sql, tx, fb);
    expect(snapshot(h2)).toBe(snapshot(h));
  });

  it('starting again reads a few dozen rows, not one per record', async () => {
    const { sql, tx, fb } = await busyServer();
    const { wrapped, c } = counting(sql);
    const h2 = new AppHost(wrapped, tx, fb);
    expect(h2.loaded).toBe(true);
    expect(c.rows).toBeLessThan(120);
  });

  it('a database in the first layout (one row per record) moves over intact, once', async () => {
    const { sql, tx } = db();
    const fb = new MemoryFeedbackStore();
    // Write a busy store in the old layout.
    const old = await busyServer();
    // Back then bookings and conversations were Maps, reviews and busy days lists.
    const st = old.h.store;
    const then = { bookings: new Map(st.bookings.all().map((b) => [b.id, b])), threads: new Map(st.threads.all().map((t) => [t.id, t])), reviews: st.reviews.all(), busy: st.busy.all() };
    const roots: Roots = { app: { ...Object.fromEntries(Object.entries(st).filter(([k]) => k !== 'money' && k !== 'fake')), ...then }, money: old.h.store.money!.parts(), fake: old.h.store.fake!.parts() };
    tx(() => saveLegacy(sql, roots, null));
    expect(sql.exec<{ n: number }>("SELECT count(*) AS n FROM sqlite_master WHERE name = 'bookings'").toArray()[0]!.n).toBe(1);
    const h = new AppHost(sql, tx, fb);
    expect(h.moved).toBe(true);
    expect(snapshot(h)).toBe(snapshot(old.h));
    // The old tables (named after the store's fields) are gone; the real tables stay.
    expect(sql.exec<{ n: number }>("SELECT count(*) AS n FROM sqlite_master WHERE type = 'table' AND name IN ('_scalars', 'bookings', 'messages', 'notifications', 'money_payments')").toArray()[0]!.n).toBe(0);
    const again = new AppHost(sql, tx, fb);
    expect(again.moved).toBe(false);
    expect(snapshot(again)).toBe(snapshot(old.h));
  });
});

describe('real tables', () => {
  it('events and uploads go to their own tables, not the saved store; reset empties them', async () => {
    const { sql, tx, h, call, admin } = await busyServer();
    const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';
    const up = await (await call('/api/uploads', { method: 'POST', as: admin, body: JSON.stringify({ dataUrl: png }) })).json() as { url: string };
    await call('/api/events', { method: 'POST', body: JSON.stringify({ frontend: 'pro', sessionId: 'session-xyz', name: 'visit' }) });
    expect(h.store.uploads.size).toBe(0);
    expect(h.store.events.length).toBe(0);
    const n = (t: string) => sql.exec<{ n: number }>(`SELECT count(*) AS n FROM ${t}`).toArray()[0]!.n;
    expect(n('upload')).toBe(1);
    expect(n('event')).toBe(1);
    const got = await call(up.url);
    expect(got.status).toBe(200);
    expect(got.headers.get('content-type')).toBe('image/png');
    expect((await call('/api/admin/demo/reset', { method: 'POST', as: admin })).status).toBe(200);
    expect(n('upload')).toBe(0);
    expect(n('event')).toBe(0);
    void tx;
  });

  it('events and uploads an older start kept in the store move to the tables', async () => {
    const { sql, tx } = db();
    const fb = new MemoryFeedbackStore();
    const h = new AppHost(sql, tx, fb);
    // Pretend an older version saved them in the store.
    h.store.events.push({ frontend: 'pro', sessionId: 'old-session', name: 'visit', at: '2026-12-21T00:00:00Z' });
    h.store.uploads.set('up-old', { id: 'up-old', accountId: 'a', mime: 'image/png', bytes: new Uint8Array([1, 2, 3]), at: '2026-12-21T00:00:00Z' });
    h.store.messages.push({ id: 'msg-old', threadId: 'th-old', authorAccountId: null, body: 'from before', kind: 'system', at: '2026-12-21T00:00:00Z' });
    h.store.notifications.push({ id: 'nt-old', accountId: 'acc-old', kind: 'message', text: 'old note', link: '/inbox/th-old', at: '2026-12-21T00:00:00Z', read: false });
    h.persist();
    const h2 = new AppHost(sql, tx, fb);
    expect(h2.store.events.length).toBe(0);
    expect((await h2.tables.events.all()).map((e) => e.sessionId)).toContain('old-session');
    expect([...(await h2.tables.uploads.get('up-old'))!.bytes]).toEqual([1, 2, 3]);
    expect((await h2.tables.messages.forThread('th-old')).map((m) => m.body)).toEqual(['from before']);
    expect((await h2.tables.notes.forAccount('acc-old', 10)).unread).toBe(1);
    expect(h2.store.messages.length + h2.store.notifications.length).toBe(0);
  });
});

describe('messages and notifications in tables', () => {
  it('a conversation, its newest message, one unread note per conversation, and marking read', async () => {
    const { sql, h, call, hirer, bookingId } = await busyServer();
    const b = await (await call(`/api/bookings/${bookingId}`, { as: hirer })).json() as { threadId: string };
    const owner = [...h.store.threads.get(b.threadId)!.participantIds].find((x) => x !== hirer)!;
    const before = (await (await call('/api/notifications', { as: owner })).json()) as { unread: number };
    await call(`/api/threads/${b.threadId}/messages`, { method: 'POST', as: hirer, body: JSON.stringify({ body: 'one' }) });
    await call(`/api/threads/${b.threadId}/messages`, { method: 'POST', as: hirer, body: JSON.stringify({ body: 'two' }) });
    const msgs = await (await call(`/api/threads/${b.threadId}/messages`, { as: owner })).json() as { body: string }[];
    expect(msgs.slice(-2).map((m) => m.body)).toEqual(['one', 'two']);
    const inbox = await (await call('/api/threads', { as: owner })).json() as { id: string; last: { body: string } | null }[];
    expect(inbox.find((t) => t.id === b.threadId)!.last!.body).toBe('two');
    const after = (await (await call('/api/notifications', { as: owner })).json()) as { unread: number; items: { link: string; read: boolean }[] };
    expect(after.items.filter((n) => n.link === `/inbox/${b.threadId}` && !n.read)).toHaveLength(1);
    expect(after.unread).toBeLessThanOrEqual(before.unread + 1);
    expect((await (await call('/api/notifications/read', { method: 'POST', as: owner, body: JSON.stringify({}) })).json() as { unread: number }).unread).toBe(0);
    // In tables, not in the saved store.
    expect(h.store.messages.length + h.store.notifications.length).toBe(0);
    expect(sql.exec<{ n: number }>('SELECT count(*) AS n FROM message').toArray()[0]!.n).toBeGreaterThan(100);
  });
});

describe('sessions table', () => {
  it('finds a live session by its hash, not an expired or removed one', async () => {
    const { SqlTables } = await import('../src/db/tables.ts');
    const t = SqlTables.open(nodeSql());
    const now = '2026-12-22T12:00:00.000Z';
    await t.sessions.create('h1', 'acc-1', '2027-01-21T12:00:00.000Z');
    await t.sessions.create('h2', 'acc-2', '2026-12-01T00:00:00.000Z');
    expect(await t.sessions.find('h1', now)).toBe('acc-1');
    expect(await t.sessions.find('h2', now)).toBeNull();
    expect(await t.sessions.find('nope', now)).toBeNull();
    await t.sessions.remove('h1');
    expect(await t.sessions.find('h1', now)).toBeNull();
  });
});

describe('audit table', () => {
  it('keeps rows newest first and refuses changes and deletes', async () => {
    const { SqlTables } = await import('../src/db/tables.ts');
    const sql = nodeSql();
    const t = SqlTables.open(sql);
    await t.audit.add({ at: '2026-12-22T12:00:00.000Z', accountId: 'acc-1', action: 'POST /api/admin/categories', target: '/api/admin/categories', status: 200, details: null });
    await t.audit.add({ at: '2026-12-22T12:01:00.000Z', accountId: 'acc-1', action: 'POST /api/admin/reports/:id', target: '/api/admin/reports/r-1', status: 200, details: null });
    expect((await t.audit.recent(10)).map((r) => r.target)).toEqual(['/api/admin/reports/r-1', '/api/admin/categories']);
    expect(() => sql.exec("UPDATE audit SET action = 'x'")).toThrow(/append-only/);
    expect(() => sql.exec('DELETE FROM audit')).toThrow(/append-only/);
  });
});

describe('sign-in tables', () => {
  it('codes replace per email, the outbox reads newest first, sign out everywhere ends only that account', async () => {
    const { SqlTables } = await import('../src/db/tables.ts');
    const t = SqlTables.open(nodeSql());
    const row = { email: 'a@example.com', codeHash: 'h1', expiresAt: '2027-01-01T00:10:00.000Z', tries: 0, sentAt: '2027-01-01T00:00:00.000Z', sentCount: 1, windowStart: '2027-01-01T00:00:00.000Z' };
    await t.codes.put(row);
    await t.codes.put({ ...row, codeHash: 'h2', tries: 3 });
    expect(await t.codes.get('a@example.com')).toEqual({ ...row, codeHash: 'h2', tries: 3 });
    await t.codes.remove('a@example.com');
    expect(await t.codes.get('a@example.com')).toBeNull();
    await t.outbox.add({ at: '1', to: 'a@example.com', kind: 'sign_in_code', subject: 'first', body: '' });
    await t.outbox.add({ at: '2', to: 'b@example.com', kind: 'sign_in_code', subject: 'second', body: '' });
    expect((await t.outbox.recent(5)).map((m) => m.subject)).toEqual(['second', 'first']);
    for (const [h, acc] of [['t1', 'acc-1'], ['t2', 'acc-1'], ['t3', 'acc-2']]) await t.sessions.create(h!, acc!, '2099-01-01T00:00:00.000Z');
    expect(await t.sessions.removeAllFor('acc-1')).toBe(2);
    expect(await t.sessions.find('t1', '2027-01-01')).toBeNull();
    expect(await t.sessions.find('t3', '2027-01-01')).toBe('acc-2');
  });
});

describe('mail counts', () => {
  it('counts per service per day', async () => {
    const { SqlTables } = await import('../src/db/tables.ts');
    const t = SqlTables.open(nodeSql());
    await t.mailCounts.bump('2027-01-08', 'resend'); await t.mailCounts.bump('2027-01-08', 'resend'); await t.mailCounts.bump('2027-01-08', 'brevo');
    await t.mailCounts.bump('2027-01-09', 'resend');
    expect(await t.mailCounts.forDay('2027-01-08')).toEqual({ resend: 2, brevo: 1 });
  });
});
