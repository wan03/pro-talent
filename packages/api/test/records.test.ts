import { describe, expect, it } from 'vitest';
import { TAMPA, type ProfileFull, type SearchResult } from '@tt/contract';
import { AppHost } from '../src/db/host.ts';
import { save } from '../src/db/persist.ts';
import type { Sql } from '../src/db/sql.ts';
import { MemoryFeedbackStore } from '../src/feedback.ts';
import { buildSeed } from '../src/seed/people.ts';
import { setEmail } from '../src/store.ts';
import { nodeSql } from './sqlite-node.ts';

const env = { LOCAL_RADIUS_MI: '40' };
const near = `near=${TAMPA.lat},${TAMPA.lng}`;

function db() {
  const sql = nodeSql();
  const c = { rows: 0 };
  const counted: Sql = { exec: (q, ...p) => { const rows = sql.exec(q, ...p).toArray(); c.rows += rows.length; return { toArray: () => rows as never }; } };
  const tx = <T,>(fn: () => T): T => { sql.db.exec('BEGIN'); try { const r = fn(); sql.db.exec('COMMIT'); return r; } catch (e) { sql.db.exec('ROLLBACK'); throw e; } };
  const n = (q: string, ...p: (string | number)[]) => (sql.exec<{ n: number }>(q, ...p).toArray()[0]!.n);
  return { sql, counted, c, tx, n };
}
const host = (d: ReturnType<typeof db>, counted = false) => new AppHost(counted ? d.counted : d.sql, d.tx, new MemoryFeedbackStore());
function caller(h: AppHost) {
  return (path: string, init: RequestInit & { as?: string; json?: unknown } = {}) => {
    const headers = new Headers(init.headers);
    if (init.as) headers.set('x-demo-account', init.as);
    if (init.json !== undefined) headers.set('content-type', 'application/json');
    return h.handle(new Request(`http://api${path}`, { ...init, headers, body: init.json !== undefined ? JSON.stringify(init.json) : init.body }), env);
  };
}
/** A client, a DJ they can book, and helpers. */
async function people(h: AppHost) {
  const call = caller(h);
  const acc = [...h.store.accounts.values()];
  const client = acc.find((a) => a.displayName.includes('hiring in Tampa'))!.id;
  const admin = acc.find((a) => a.isAdmin)!.id;
  const s = (await (await call(`/api/search?category=club-dj&${near}`)).json()) as SearchResult;
  const dj = (await (await call(`/api/profiles/${s.results[0]!.handle}?${near}`)).json()) as ProfileFull;
  const svc = dj.services.find((x) => x.packages.length && x.kind !== 'lesson')!;
  const owner = h.store.profiles.get(dj.id)!.ownerAccountId;
  let day = 0;
  /** Book the DJ on their next free day. */
  const book = async () => {
    for (;;) {
      const date = new Date(Date.UTC(2028, 1, 1 + day++)).toISOString().slice(0, 10);
      const b = await (await call(`/api/bookings?${near}`, { method: 'POST', as: client, json: { providerHandle: dj.handle, serviceId: svc.id, packageId: svc.packages[0]!.id, eventDate: date, venueId: 'v-ritz' } })).json() as { id?: string; error?: string };
      if (b.id) return { id: b.id, date };
      if (b.error !== 'date_busy') throw new Error(JSON.stringify(b));
    }
  };
  return { call, client, admin, dj, owner, book };
}

describe('bookings, conversations, reviews and busy days in tables', () => {
  it('they are rows, not part of the saved store, and a start reads the same rows however many there are', async () => {
    const d = db();
    const h = host(d);
    const before = d.n('SELECT count(*) AS n FROM booking');
    expect(before).toBeGreaterThan(20);
    expect(d.n('SELECT count(*) AS n FROM review')).toBeGreaterThan(20);
    expect(d.n('SELECT count(*) AS n FROM busy_day')).toBeGreaterThan(100);
    expect(d.n("SELECT count(*) AS n FROM _snap WHERE k IN ('app.bookings', 'app.threads', 'app.reviews', 'app.busy', 'app.emails')")).toBe(0);
    d.c.rows = 0; host(d, true); const start1 = d.c.rows;
    const p = await people(h);
    for (let i = 0; i < 15; i++) await p.book();
    expect(d.n('SELECT count(*) AS n FROM booking')).toBe(before + 15);
    d.c.rows = 0; host(d, true); const start2 = d.c.rows;
    expect(start2).toBe(start1);
    expect(start2).toBeLessThan(100);
  });

  it('a restart has the same bookings, conversation, review, star rating and busy days', async () => {
    const d = db();
    const h = host(d);
    const p = await people(h);
    const b = await p.book();
    await p.call(`/api/bookings/${b.id}/accept`, { method: 'POST', as: p.owner });
    expect((await p.call(`/api/bookings/${b.id}/pay`, { method: 'POST', as: p.client, json: { agreeTerms: true, card: '4242424242424242' } })).status).toBe(200);
    await p.call(`/api/bookings/${b.id}/complete`, { method: 'POST', as: p.owner });
    expect((await p.call(`/api/bookings/${b.id}/review`, { method: 'POST', as: p.client, json: { stars: 1, body: 'Arrived two hours late and left early.' } })).status).toBe(201);
    expect((await p.call(`/api/me/profiles/${p.dj.handle}/availability`, { method: 'PUT', as: p.owner, json: { busy: ['2028-12-24', '2028-12-25'] } })).status).toBe(200);
    const look = async (call: ReturnType<typeof caller>) => ({
      bookings: await (await call('/api/bookings', { as: p.client })).json(),
      threads: await (await call('/api/threads', { as: p.client })).json(),
      reviews: await (await call(`/api/profiles/${p.dj.handle}/reviews`)).json(),
      card: ((await (await call(`/api/search?category=club-dj&${near}&limit=100`)).json()) as SearchResult).results.find((x) => x.handle === p.dj.handle),
      busy: await (await call(`/api/profiles/${p.dj.handle}/availability`)).json(),
      christmasEve: ((await (await call(`/api/search?category=club-dj&${near}&date=2028-12-24&limit=100`)).json()) as SearchResult).results.some((x) => x.handle === p.dj.handle),
    });
    const was = await look(p.call);
    const again = await look(caller(host(d)));
    expect(again).toEqual(was);
    expect((was.reviews as { reviews: { body: string }[] }).reviews.some((r) => r.body.startsWith('Arrived two hours late'))).toBe(true);
    expect(was.card!.reviewCount).toBe(d.n('SELECT count(*) AS n FROM review WHERE profile_id = ?', p.dj.id));
    expect(was.christmasEve).toBe(false);
  });

  it('an email belongs to one account: the app says so, and the database refuses a second one even if the code forgets', async () => {
    const d = db();
    const h = host(d);
    const [a, b] = [...h.store.accounts.values()].filter((x) => !x.isAdmin);
    setEmail(h.store, a!, 'one@example.com');
    h.persist();
    expect(d.n("SELECT count(*) AS n FROM account_email WHERE id = 'one@example.com'")).toBe(1);
    setEmail(h.store, b!, 'ONE@example.com');
    expect(() => h.persist()).toThrow(/UNIQUE|constraint/i);
    // Nothing from that save was kept.
    expect(d.n("SELECT count(*) AS n FROM account_email WHERE account_id = ?", b!.id)).toBe(0);
  });

  it('records an older start kept in the saved store move to their tables once, with star totals and emails', async () => {
    const store = buildSeed();
    setEmail(store, [...store.accounts.values()][2]!, 'older@example.com');
    const then = { bookings: new Map(store.bookings.all().map((b) => [b.id, b])), threads: new Map(store.threads.all().map((t) => [t.id, t])), reviews: store.reviews.all(), busy: store.busy.all() };
    const app: Record<string, unknown> = { ...store, ...then };
    delete app.emails; delete app.money; delete app.fake;
    for (const p of store.profiles.values()) delete p.stars; // profiles back then had no totals
    const d = db();
    d.tx(() => save(d.sql, { app }, null));
    const h = host(d);
    expect(h.loaded).toBe(true);
    expect(d.n('SELECT count(*) AS n FROM booking')).toBe(then.bookings.size);
    expect(d.n('SELECT count(*) AS n FROM review')).toBe(then.reviews.length);
    expect(d.n('SELECT count(*) AS n FROM busy_day')).toBe(then.busy.length);
    expect(d.n("SELECT count(*) AS n FROM account_email WHERE id = 'older@example.com'")).toBe(1);
    expect(d.n("SELECT count(*) AS n FROM _snap WHERE k IN ('app.bookings', 'app.threads', 'app.reviews', 'app.busy')")).toBe(0);
    const withReviews = [...h.store.profiles.values()].filter((p) => p.stars);
    expect(withReviews.length).toBeGreaterThan(5);
    for (const p of withReviews) expect(p.stars!.n).toBe(d.n('SELECT count(*) AS n FROM review WHERE profile_id = ?', p.id));
    host(d);
    expect(d.n('SELECT count(*) AS n FROM booking')).toBe(then.bookings.size);
  });

  it('deleting an account clears its rows in the tables too', async () => {
    const d = db();
    const h = host(d);
    const p = await people(h);
    setEmail(h.store, h.store.accounts.get(p.owner)!, 'leaving@example.com');
    await p.call(`/api/me/profiles/${p.dj.handle}/availability`, { method: 'PUT', as: p.owner, json: { busy: ['2028-12-24'] } });
    expect(d.n('SELECT count(*) AS n FROM busy_day WHERE profile_id = ?', p.dj.id)).toBeGreaterThan(0);
    const r = await p.call('/api/me/delete', { method: 'POST', as: p.owner, json: { confirm: 'DELETE' } });
    expect(r.status).toBe(200);
    expect(d.n('SELECT count(*) AS n FROM busy_day WHERE profile_id = ?', p.dj.id)).toBe(0);
    expect(d.n("SELECT count(*) AS n FROM account_email WHERE id = 'leaving@example.com'")).toBe(0);
    // The email can be used again.
    const other = [...h.store.accounts.values()].find((x) => !x.isAdmin && x.id !== p.owner && !x.deletedAt)!;
    setEmail(h.store, other, 'leaving@example.com');
    expect(() => h.persist()).not.toThrow();
  });
});
