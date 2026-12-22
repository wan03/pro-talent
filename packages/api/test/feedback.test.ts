import { beforeEach, describe, expect, it } from 'vitest';
const beforeEachMake = (make: () => FeedbackStore) => beforeEach(() => { makeStore = make; });
import type { FeedbackIn, FeedbackNote } from '@tt/contract';
import { createApp } from '../src/app.ts';
import { buildSeed } from '../src/seed/people.ts';
import { MemoryFeedbackStore, type FeedbackStore } from '../src/feedback.ts';
import { FEEDBACK_MIGRATIONS, SqlFeedbackStore } from '../src/feedback-sql.ts';
import { migrate } from '../src/db/sql.ts';
import { nodeSql } from './sqlite-node.ts';

const kinds: [string, () => FeedbackStore][] = [['in memory', () => new MemoryFeedbackStore()], ['SQLite', () => SqlFeedbackStore.open(nodeSql())]];
let makeStore = kinds[0]![1];

function setup() {
  const store = buildSeed();
  const feedback = makeStore();
  const app = createApp(store, feedback);
  const call = (path: string, init: RequestInit & { as?: string } = {}) => {
    const headers = new Headers(init.headers);
    if (init.as) headers.set('x-demo-account', init.as);
    if (init.body) headers.set('content-type', 'application/json');
    return app.request(path, { ...init, headers }, { LOCAL_RADIUS_MI: '40' });
  };
  const demo = (label: string) => [...store.accounts.values()].find((a) => a.displayName.includes(label))!.id;
  const admin = [...store.accounts.values()].find((a) => a.isAdmin)!.id;
  return { store, call, demo, admin, feedback };
}

const note = (x: Partial<FeedbackIn> = {}): FeedbackIn => ({
  testerId: 'tester-123456', testerName: 'Ana', kind: 'confusing', face: 2, text: 'I could not tell if I had paid.', moment: null,
  where: { screen: 'booking', label: 'Booking page · DJ Mango · Accepted', route: '/bookings/x', ids: {}, state: { status: 'accepted' } },
  trail: { steps: [{ at: 5000, kind: 'press', text: 'Pay $330' }], calls: [{ at: 4000, method: 'POST', path: '/bookings/x/pay', status: 402, code: 'payment_failed', ms: 120 }], errors: [{ at: 3900, kind: 'shown', text: 'The card was declined.' }] },
  device: { userAgent: 'test', width: 390, height: 844, pixelRatio: 3, touch: true, theme: 'dark', language: 'en-US', timeZone: 'America/New_York' },
  frontend: 'pro', build: 'abc123', near: 'Tampa', onScreenMs: 40_000, visitMs: 300_000, pointed: null,
  screenshot: 'data:image/jpeg;base64,/9j/4AAQ', voice: { dataUrl: 'data:audio/webm;base64,GkXfow==', seconds: 7 }, ...x,
});

for (const [name, make] of kinds) describe(`tester feedback (${name})`, () => {
  makeStore = make;
  beforeEachMake(make);
  it('anyone can send a note; the team sees it with who they were, a copy of the booking, the picture and the voice', async () => {
    const { call, demo, admin, store } = setup();
    const b = store.bookings.all()[0]!;
    const hirer = b.requesterAccountId;
    void demo;
    const sent = await call('/api/feedback', { method: 'POST', as: hirer, body: JSON.stringify(note({ where: { ...note().where, ids: { bookingId: b.id } } })) });
    expect(sent.status).toBe(201);
    const { id } = await sent.json() as { id: string };

    expect((await call('/api/admin/feedback', { as: hirer })).status).toBe(403);
    const list = await (await call('/api/admin/feedback', { as: admin })).json() as FeedbackNote[];
    const n = list.find((x) => x.id === id)!;
    expect(n.viewingAs?.accountId).toBe(hirer);
    expect((n.snapshot.booking as { id: string }).id).toBe(b.id);
    expect(n.hasScreenshot && n.hasVoice).toBe(true);
    expect(n.voiceSeconds).toBe(7);
    expect(n.status).toBe('new');
    expect('screenshot' in n).toBe(false); // files come separately, not in the list

    const pic = await call(`/api/admin/feedback/${id}/screenshot`, { as: admin });
    expect(pic.headers.get('content-type')).toBe('image/jpeg');
    expect((await call(`/api/admin/feedback/${id}/voice`, { as: admin })).headers.get('content-type')).toBe('audio/webm');

    const md = await (await call('/api/admin/feedback?format=md', { as: admin })).text();
    expect(md).toContain('I could not tell if I had paid.');
    expect(md).toContain('payment_failed');
    expect(md).toContain('The card was declined.');

    const upd = await (await call(`/api/admin/feedback/${id}`, { method: 'PATCH', as: admin, body: JSON.stringify({ status: 'fixed', teamNote: 'Paid banner added' }) })).json() as FeedbackNote;
    expect(upd.status).toBe('fixed');
    expect(upd.teamNote).toBe('Paid banner added');
  });

  it('signed out works; a one-tap face with no text is fine; an empty note is not', async () => {
    const { call } = setup();
    expect((await call('/api/feedback', { method: 'POST', body: JSON.stringify(note({ text: '', voice: null, face: 4, moment: 'Paying for a booking' })) })).status).toBe(201);
    expect((await call('/api/feedback', { method: 'POST', body: JSON.stringify(note({ text: '  ', voice: null, face: null })) })).status).toBe(400);
  });

  it('a screenshot or voice note must be a picture or sound the app makes: SVG and HTML are refused', async () => {
    const { call } = setup();
    const send = (x: object) => call('/api/feedback', { method: 'POST', body: JSON.stringify(note(x)) });
    const svg = `data:image/svg+xml;base64,${btoa('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>')}`;
    expect((await send({ screenshot: svg })).status).toBe(400);
    expect((await send({ voice: { dataUrl: 'data:audio/x-html;base64,PGh0bWw+', seconds: 1 } })).status).toBe(400);
    expect((await send({ screenshot: 'data:image/png;base64,iVBORw0KGgo=' })).status).toBe(201);
  });

  it('caps how many notes one tester sends an hour', async () => {
    const { call } = setup();
    const one = () => call('/api/feedback', { method: 'POST', body: JSON.stringify(note({ screenshot: null, voice: null })) });
    for (let i = 0; i < 40; i++) expect((await one()).status).toBe(201);
    expect((await one()).status).toBe(429);
  });
});

describe('feedback database', () => {
  it('migrations run once; a second open changes nothing; bad statuses are refused', () => {
    const sql = nodeSql();
    expect(migrate(sql, FEEDBACK_MIGRATIONS)).toEqual([1]);
    expect(migrate(sql, FEEDBACK_MIGRATIONS)).toEqual([]);
    expect(() => sql.exec("INSERT INTO feedback_note (id, at, tester_id, tester_name, screen, status, body) VALUES ('x', 'now', 't', 'n', 's', 'lost', '{}')")).toThrow();
  });
});
