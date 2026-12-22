// The busy-day test: a scripted mix of what people do, counted with the same meter the live server
// uses, then scaled to a day at 1,000 monthly users (15,000 API requests, and a cold start every 2 minutes).
// It fails if that day would use more than 25% of any Cloudflare free daily limit, so a storage change can't
// quietly spend the allowance again (on 2026-12-22 one open tab spent the 5 million reads in ~7 hours).
import { describe, expect, it } from 'vitest';
import { writeFileSync } from 'node:fs';
import { TAMPA, type ProfileFull, type SearchResult } from '@tt/contract';
import { AppHost } from '../src/db/host.ts';
import { FREE_LIMITS } from '../src/db/meter.ts';
import { MemoryFeedbackStore } from '../src/feedback.ts';
import { nodeSql } from './sqlite-node.ts';

const env = { LOCAL_RADIUS_MI: '40' };
const near = `near=${TAMPA.lat},${TAMPA.lng}`;
const DAY_REQUESTS = 15_000;
const DAY_STARTS = 720;
const SHARE = 0.25;

describe('a busy day fits the free plan', () => {
  it('reads, writes and requests stay under a quarter of the daily limits', async () => {
    const sql = nodeSql();
    const tx = <T,>(fn: () => T): T => { sql.db.exec('BEGIN'); try { const r = fn(); sql.db.exec('COMMIT'); return r; } catch (e) { sql.db.exec('ROLLBACK'); throw e; } };
    const fb = new MemoryFeedbackStore();
    new AppHost(sql, tx, fb); // first start seeds
    // A cold start, counted on its own (Node hands back rows returned; Cloudflare counts rows scanned, close here).
    const counted = { read: 0, written: 0 };
    const countingSql = { exec: (q: string, ...p: never[]) => { const c = sql.exec(q, ...p) as unknown as { toArray(): unknown[]; rowsRead: number; rowsWritten: number }; counted.read += c.rowsRead; counted.written += c.rowsWritten; return c as never; } };
    const h = new AppHost(countingSql, tx, fb);
    const start = { ...counted };
    const base = { ...h.meter.usage };
    const call = (path: string, init: RequestInit & { as?: string } = {}) => {
      const headers = new Headers(init.headers);
      if (init.as) headers.set('x-demo-account', init.as);
      if (init.body) headers.set('content-type', 'application/json');
      return h.handle(new Request(`http://api${path}`, { ...init, headers }), env);
    };
    const accounts = [...h.store.accounts.values()];
    const hirer = accounts.find((a) => a.displayName.includes('hiring in Tampa'))!.id;
    const people = accounts.slice(0, 20).map((a) => a.id);
    const cats = ['club-dj', 'photography', 'live-music', 'videography'];
    let sid = 0;
    // Browsing: what most visits are.
    for (let i = 0; i < 40; i++) {
      const as = people[i % people.length]!;
      await call('/api/ref'); await call('/api/me', { as }); await call('/api/notifications', { as });
      await call('/api/events', { method: 'POST', body: JSON.stringify({ frontend: 'pro', sessionId: `busy-session-${sid++}`, name: 'visit' }) });
      const s = (await (await call(`/api/search?category=${cats[i % cats.length]}&${near}`)).json()) as SearchResult;
      const handle = s.results[i % Math.max(1, s.results.length)]?.handle;
      if (handle) await call(`/api/profiles/${handle}?${near}`, { as });
      await call(`/api/search?lessons=1&${near}`);
      await call('/api/notifications', { as });
    }
    // Booking and talking.
    const s = (await (await call(`/api/search?category=club-dj&${near}`)).json()) as SearchResult;
    for (let i = 0; i < 6; i++) {
      const dj = (await (await call(`/api/profiles/${s.results[i % s.results.length]!.handle}?${near}`)).json()) as ProfileFull;
      const svc = dj.services.find((x) => x.packages.length && x.kind !== 'lesson');
      if (!svc) continue;
      const r = await call(`/api/bookings?${near}`, { method: 'POST', as: hirer, body: JSON.stringify({ providerHandle: dj.handle, serviceId: svc.id, packageId: svc.packages[0]!.id, eventDate: `2027-04-${String(10 + i).padStart(2, '0')}`, venueId: 'v-ritz' }) });
      if (r.status >= 300) continue;
      const b = (await r.json()) as { id: string; threadId: string };
      const owner = h.store.profiles.get(dj.id)!.ownerAccountId;
      await call(`/api/bookings/${b.id}/accept`, { method: 'POST', as: owner });
      await call(`/api/bookings/${b.id}/pay`, { method: 'POST', as: hirer, body: JSON.stringify({ agreeTerms: true, card: '4242424242424242' }) });
      for (let m = 0; m < 6; m++) {
        await call(`/api/threads/${b.threadId}/messages`, { method: 'POST', as: m % 2 ? owner : hirer, body: JSON.stringify({ body: `Message ${m} about the night` }) });
        await call(`/api/threads/${b.threadId}`, { as: m % 2 ? hirer : owner });
        await call('/api/notifications', { as: m % 2 ? hirer : owner });
      }
      await call(`/api/bookings/${b.id}`, { as: hirer });
    }
    const u = h.meter.usage;
    const n = u.requests - base.requests;
    const perReq = { read: (u.rowsRead - base.rowsRead) / n, written: (u.rowsWritten - base.rowsWritten) / n };
    const day = {
      requests: DAY_REQUESTS,
      rowsRead: Math.round(perReq.read * DAY_REQUESTS + start.read * DAY_STARTS),
      rowsWritten: Math.round(perReq.written * DAY_REQUESTS + start.written * DAY_STARTS),
    };
    const share = { requests: day.requests / FREE_LIMITS.requests, rowsRead: day.rowsRead / FREE_LIMITS.rowsRead, rowsWritten: day.rowsWritten / FREE_LIMITS.rowsWritten };
    // BUDGET_OUT=<file> writes the numbers down (to report them).
    if (process.env.BUDGET_OUT) writeFileSync(process.env.BUDGET_OUT, JSON.stringify({ sampleRequests: n, perRequest: perReq, perStart: start, day, share }, null, 1));
    expect(n).toBeGreaterThan(300);
    expect(share.rowsRead).toBeLessThan(SHARE);
    expect(share.rowsWritten).toBeLessThan(SHARE);
    expect(share.requests).toBeLessThan(SHARE);
  }, 30_000); // a whole simulated day: seconds, not milliseconds, when the other files run alongside
});
