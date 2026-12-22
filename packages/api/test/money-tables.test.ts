import { describe, expect, it } from 'vitest';
import { TAMPA, type ProfileFull, type SearchResult } from '@tt/contract';
import { createApp } from '../src/app.ts';
import { AppHost } from '../src/db/host.ts';
import { save } from '../src/db/persist.ts';
import type { Sql } from '../src/db/sql.ts';
import { MemoryFeedbackStore } from '../src/feedback.ts';
import { buildSeed } from '../src/seed/people.ts';
import { nodeSql } from './sqlite-node.ts';

const env = { LOCAL_RADIUS_MI: '40' };
const near = `near=${TAMPA.lat},${TAMPA.lng}`;
const CARD = '4242424242424242';

function db() {
  const sql = nodeSql();
  const c = { rows: 0 };
  const counted: Sql = { exec: (q, ...p) => { const rows = sql.exec(q, ...p).toArray(); c.rows += rows.length; return { toArray: () => rows as never }; } };
  const tx = <T,>(fn: () => T): T => { sql.db.exec('BEGIN'); try { const r = fn(); sql.db.exec('COMMIT'); return r; } catch (e) { sql.db.exec('ROLLBACK'); throw e; } };
  const q = <T,>(query: string, ...p: (string | number)[]) => sql.exec(query, ...p).toArray() as T[];
  return { sql, counted, c, tx, q };
}
type Call = (path: string, init?: RequestInit & { as?: string }) => Promise<Response>;
const caller = (handle: (r: Request) => Promise<Response>): Call => (path, init = {}) => {
  const headers = new Headers(init.headers);
  if (init.as) headers.set('x-demo-account', init.as);
  if (init.body) headers.set('content-type', 'application/json');
  return handle(new Request(`http://api${path}`, { ...init, headers }));
};
/** Book, accept and pay `n` gigs with one DJ; the first is done and paid out. */
async function paidGigs(call: Call, accounts: { id: string; displayName: string; isAdmin: boolean }[], owners: (profileId: string) => string, n: number) {
  const hirer = accounts.find((a) => a.displayName.includes('hiring in Tampa'))!.id;
  const admin = accounts.find((a) => a.isAdmin)!.id;
  const s = (await (await call(`/api/search?category=club-dj&${near}`)).json()) as SearchResult;
  const dj = (await (await call(`/api/profiles/${s.results[0]!.handle}?${near}`)).json()) as ProfileFull;
  const svc = dj.services.find((x) => x.packages.length && x.kind !== 'lesson')!;
  const owner = owners(dj.id);
  await call(`/api/me/profiles/${dj.handle}/payouts/bank`, { method: 'POST', as: owner, body: JSON.stringify({ routing: '110000000', account: '000123456789' }) });
  const ids: string[] = [];
  let day = 0;
  for (let i = 0; i < n; i++) {
    // The next day the DJ is free.
    let b: { id?: string; error?: string } = {};
    while (!b.id) {
      const date = new Date(Date.UTC(2028, 0, 10 + day++)).toISOString().slice(0, 10);
      b = await (await call(`/api/bookings?${near}`, { method: 'POST', as: hirer, body: JSON.stringify({ providerHandle: dj.handle, serviceId: svc.id, packageId: svc.packages[0]!.id, eventDate: date, venueId: 'v-ritz' }) })).json() as typeof b;
      if (!b.id && b.error !== 'date_busy') throw new Error(JSON.stringify(b));
    }
    await call(`/api/bookings/${b.id}/accept`, { method: 'POST', as: owner });
    expect((await call(`/api/bookings/${b.id}/pay`, { method: 'POST', as: hirer, body: JSON.stringify({ agreeTerms: true, card: CARD }) })).status).toBe(200);
    ids.push(b.id!);
  }
  await call(`/api/bookings/${ids[0]}/complete`, { method: 'POST', as: owner });
  await call('/api/admin/money/clock', { method: 'POST', as: admin, body: JSON.stringify({ hours: 80 }) });
  return { hirer, admin, owner, ids };
}
const hostOn = (d: ReturnType<typeof db>, counted = false) => new AppHost(counted ? d.counted : d.sql, d.tx, new MemoryFeedbackStore());
const run = async (h: AppHost, n: number) => {
  const call = caller((r) => h.handle(r, env));
  const ids = await paidGigs(call, [...h.store.accounts.values()], (pid) => h.store.profiles.get(pid)!.ownerAccountId, n);
  return { call, ...ids };
};

describe('money in real tables', () => {
  it('payments, payouts and the ledger are rows; the running totals match the lines and sum to zero', async () => {
    const d = db();
    const h = hostOn(d);
    const { ids } = await run(h, 2);
    expect(d.q<{ status: string }>('SELECT status FROM payment ORDER BY seq').map((r) => r.status)).toEqual(['paid', 'paid']);
    expect(d.q<{ status: string }>('SELECT status FROM payout WHERE booking_id = ?', ids[0]!)[0]!.status).toBe('paid');
    expect(d.q<{ status: string }>('SELECT status FROM payout WHERE booking_id = ?', ids[1]!)[0]!.status).toBe('waiting_for_job');
    const fromLines = Object.fromEntries(d.q<{ account: string; c: number }>('SELECT account, sum(amount_cents) AS c FROM ledger_line GROUP BY account').map((r) => [r.account, r.c]));
    const totals = Object.fromEntries(d.q<{ account: string; cents: number }>('SELECT account, cents FROM ledger_balance').map((r) => [r.account, r.cents]));
    expect(totals).toEqual(fromLines);
    expect(Object.values(totals).reduce((a, b) => a + b, 0)).toBe(0);
    expect(d.q<{ n: number }>("SELECT count(*) AS n FROM _snap WHERE k LIKE 'money.%'")[0]!.n).toBe(0);
  });

  it('the ledger cannot be changed or deleted, even by hand; a demo reset empties it and the guard comes back', async () => {
    const d = db();
    const h = hostOn(d);
    const { call, admin } = await run(h, 1);
    expect(() => d.sql.exec('UPDATE ledger_line SET amount_cents = 1')).toThrow(/append-only/);
    expect(() => d.sql.exec('DELETE FROM ledger_entry')).toThrow(/append-only/);
    expect((await call('/api/admin/demo/reset', { method: 'POST', as: admin })).status).toBe(200);
    expect(d.q<{ n: number }>('SELECT count(*) AS n FROM ledger_entry')[0]!.n).toBe(0);
    expect(d.q<{ n: number }>('SELECT count(*) AS n FROM payment')[0]!.n).toBe(0);
    await run(h, 1);
    expect(() => d.sql.exec('DELETE FROM ledger_line')).toThrow(/append-only/);
  });

  it('a start reads the same few rows however much money there is', async () => {
    const starts: number[] = [];
    for (const n of [1, 12]) {
      const d = db();
      await run(hostOn(d), n);
      d.c.rows = 0;
      const h2 = hostOn(d, true);
      starts.push(d.c.rows);
      // And the money is all there when asked for.
      const m = await (await caller((r) => h2.handle(r, env))('/api/admin/money', { as: [...h2.store.accounts.values()].find((a) => a.isAdmin)!.id })).json() as { payments: unknown[]; reconcile: { matches: boolean } };
      expect(m.payments).toHaveLength(n);
      expect(m.reconcile.matches).toBe(true);
    }
    expect(starts[1]).toBe(starts[0]);
    expect(starts[1]).toBeLessThan(100);
  });

  it('money an older database kept in the saved store moves to the tables, once', async () => {
    // An older server: money in memory, saved with the rest of the store.
    const store = buildSeed();
    const app = createApp(store);
    const call = caller((r) => app.fetch(r, env) as Promise<Response>);
    const { hirer } = await paidGigs(call, [...store.accounts.values()], (pid) => store.profiles.get(pid)!.ownerAccountId, 3);
    const before = await (await call('/api/me/money', { as: hirer })).json();
    const d = db();
    d.tx(() => save(d.sql, { app: store as unknown as Record<string, unknown>, money: store.money!.parts(), fake: store.fake!.parts() }, null));
    expect(d.q<{ n: number }>("SELECT count(*) AS n FROM _snap WHERE k LIKE 'money.%'")[0]!.n).toBeGreaterThan(0);
    const h = hostOn(d);
    expect(d.q<{ n: number }>('SELECT count(*) AS n FROM payment')[0]!.n).toBe(3);
    expect(d.q<{ n: number }>("SELECT count(*) AS n FROM _snap WHERE k LIKE 'money.%'")[0]!.n).toBe(0);
    expect(await (await caller((r) => h.handle(r, env))('/api/me/money', { as: hirer })).json()).toEqual(before);
    // A second start doesn't move anything again.
    hostOn(d);
    expect(d.q<{ n: number }>('SELECT count(*) AS n FROM payment')[0]!.n).toBe(3);
  });
});
