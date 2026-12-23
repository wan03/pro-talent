// The server's words in Spanish: answers follow the reader's language, kept notes and system messages are read in
// the language of whoever reads them, and emails follow the account. Plus the dictionary's own checks, as the app's.
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { priceBooking, TAMPA, type TravelPolicy } from '@tt/contract';
import { createApp } from '../src/app.ts';
import { buildSeed } from '../src/seed/people.ts';
import { ES } from '../src/i18n/es.ts';
import { lineLabel, nameIn, tr, trn } from '../src/i18n.ts';
import type { Store } from '../src/store.ts';

/** A quoted string whose quote is capture group `g` (its text is group g + 1). */
const lit = (g = 1) => `(['"])((?:\\\\.|(?!\\${g}).)*?)\\${g}`;
const unescape = (k: string) => k.replace(/\\(['"\\])/g, '$1');
const filesIn = (dir: string): string[] => readdirSync(dir).flatMap((f) => {
  const p = join(dir, f);
  return statSync(p).isDirectory() ? filesIn(p) : /\.ts$/.test(f) ? [p] : [];
});
const API = filesIn(join(__dirname, '../src')).filter((f) => !f.endsWith('i18n/es.ts')).map((f) => ({ name: f, text: readFileSync(f, 'utf8') }));
const PAYMENTS = filesIn(join(__dirname, '../../payments/src')).map((f) => readFileSync(f, 'utf8')).join('\n');

/** tr()'s first argument: a language (l, x) or the request's (reqLang(c)). */
const LANG_ARG = String.raw`[\w.]+(?:\(\w*\))?`;
/** Every literal handed to tr() or trn(). */
function keysIn(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(new RegExp(String.raw`\btr\(\s*${LANG_ARG},\s*` + lit(), 'g'))) out.push(m[2]!);
  for (const m of text.matchAll(new RegExp(String.raw`\btrn\(\s*${LANG_ARG},\s*[^,]+,\s*` + lit(1) + String.raw`\s*,\s*` + lit(3), 'g'))) out.push(m[2]!, m[4]!);
  return out.map(unescape);
}
/** What the payment service says that people read: its errors, a card's failure, the test cards' names. */
function paymentTexts(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(new RegExp(String.raw`new (?:MoneyError|FakeError)\('\w+',\s*` + lit(), 'g'))) out.push(m[2]!);
  for (const m of text.matchAll(new RegExp(String.raw`\b(?:message|label):\s*` + lit(), 'g'))) out.push(m[2]!);
  for (const m of text.matchAll(new RegExp(String.raw`\?\?\s*` + lit(), 'g'))) if (/^[A-Z].* /.test(m[2]!)) out.push(m[2]!);
  return out.map(unescape).filter((s) => /^[A-Z]/.test(s));
}

describe('the dictionary', () => {
  const used = new Set(API.flatMap((f) => keysIn(f.text)));
  const fromPayments = new Set(paymentTexts(PAYMENTS));

  it('every text handed to tr() has a Spanish version', () => {
    expect([...used].filter((k) => !(k in ES)), 'add these to packages/api/src/i18n/es.ts').toEqual([]);
  });
  it("every message from the payment service people can read has a Spanish version", () => {
    expect([...fromPayments].filter((k) => !(k in ES)), 'add these to packages/api/src/i18n/es.ts').toEqual([]);
  });
  it('every Spanish entry is still used (keeps the dictionary honest)', () => {
    expect(Object.keys(ES).filter((k) => !used.has(k) && !fromPayments.has(k)), 'remove these from packages/api/src/i18n/es.ts, or use them').toEqual([]);
  });
  it('a Spanish version keeps the same {words} as its English', () => {
    const vars = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(',');
    expect(Object.entries(ES).filter(([en, es]) => vars(en) !== vars(es)).map(([en]) => en)).toEqual([]);
  });
  it('tr() is never handed a template with ${…} (it could not be looked up)', () => {
    expect(API.filter((f) => new RegExp(String.raw`\b(?:tr\(\s*${LANG_ARG}|trn\(\s*${LANG_ARG},[^,]+),\s*` + '`[^`]*\\$\\{').test(f.text)).map((f) => f.name)).toEqual([]);
  });
  it('fills in words and picks one or many', () => {
    expect(tr('en', 'Quote sent: {amount}', { amount: '$50' })).toBe('Quote sent: $50');
    expect(tr('es', 'Quote sent: {amount}', { amount: '$50' })).toBe(ES['Quote sent: {amount}']!.replace('{amount}', '$50'));
    expect(trn('en', 2, '{n} payout is still on the way to you. Delete after it is paid.', '{n} payouts are still on the way to you. Delete after they are paid.')).toMatch(/^2 payouts/);
  });
});

// ---------- through the API ----------
const fresh = () => { const s = buildSeed(); return { s, app: createApp(s) }; };
const as = (id: string, lang?: string, extra: Record<string, string> = {}) => ({ 'x-demo-account': id, 'content-type': 'application/json', ...(lang ? { 'x-lang': lang } : {}), ...extra });
/** A Tampa pro with packages, its owner, and a demo client in Tampa. */
const seedOwner = (s: Store) => {
  const client = [...s.accounts.values()].find((a) => a.displayName.includes('hiring in Tampa'))!;
  const svc = s.services.find((v) => {
    const p = s.profiles.get(v.profileId);
    return v.kind !== 'lesson' && v.pricingMode !== 'quote' && v.packages.length > 0 && p?.cityId === 'c-tpa' && p.status !== 'hidden' && p.ownerAccountId !== client.id;
  })!;
  const p = s.profiles.get(svc.profileId)!;
  return { p, svc, client, owner: s.accounts.get(p.ownerAccountId)! };
};
const BOOK = `/api/bookings?near=${TAMPA.lat},${TAMPA.lng}`;
const inAMonth = () => new Date(Date.now() + 30 * 864e5).toISOString().slice(0, 10);

describe('answers in the reader’s language', () => {
  it('an error message: Spanish with x-lang es, English without', async () => {
    const { app } = fresh();
    const es = await app.request('/api/auth/verify', { method: 'POST', headers: { 'content-type': 'application/json', 'x-lang': 'es' }, body: JSON.stringify({ email: 'nobody@example.com', code: '123456' }) });
    const en = await app.request('/api/auth/verify', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'nobody@example.com', code: '123456' }) });
    const e1 = await es.json() as { error: string; message: string }; const e2 = await en.json() as { error: string; message: string };
    expect(e1.error).toBe('wrong_code'); expect(e2.error).toBe('wrong_code'); // codes stay as they are
    expect(e2.message).toBe("That code isn't right, or it has expired. Check the newest email, or ask for a new code.");
    expect(e1.message).toBe(ES["That code isn't right, or it has expired. Check the newest email, or ask for a new code."]);
  });

  it('a signed-in account’s language wins over the header', async () => {
    const { s, app } = fresh();
    const { client } = seedOwner(s);
    client.lang = 'es'; client.email = 'me@example.com';
    const r = await app.request('/api/me/email/change', { method: 'POST', headers: as(client.id, 'en'), body: JSON.stringify({ email: 'me@example.com' }) });
    expect(r.status).toBe(400);
    expect(((await r.json()) as { message: string }).message).toBe(ES['That is already your email.']);
  });

  it('a system message reads in English for one person and in Spanish for the other', async () => {
    const { s, app } = fresh();
    const { p, svc, client, owner } = seedOwner(s);
    owner.lang = 'es';
    const made = await app.request(BOOK, { method: 'POST', headers: as(client.id), body: JSON.stringify({ providerHandle: p.handle, serviceId: svc.id, packageId: svc.packages[0]!.id, eventDate: inAMonth() }) });
    expect(made.status).toBe(201);
    const bk = await made.json() as { id: string; threadId: string };
    expect((await app.request(`/api/bookings/${bk.id}/accept`, { method: 'POST', headers: as(owner.id) })).status).toBe(200);
    const read = async (who: string) => (await (await app.request(`/api/threads/${bk.threadId}/messages`, { headers: as(who) })).json()) as { body: string; kind: string; bodyEs?: string }[];
    const forClient = (await read(client.id)).filter((m) => m.kind === 'system');
    const forOwner = (await read(owner.id)).filter((m) => m.kind === 'system');
    expect(forClient.map((m) => m.body)).toContain('Booking accepted');
    expect(forOwner.map((m) => m.body)).toContain(ES['Booking accepted']);
    expect(forOwner.some((m) => 'bodyEs' in m)).toBe(false); // only the reader's language goes out
    // The last message in the inbox list too.
    const threads = await (await app.request('/api/threads', { headers: as(owner.id) })).json() as { id: string; last: { body: string } | null }[];
    expect(threads.find((t) => t.id === bk.threadId)?.last?.body).toBe(ES['Booking accepted']);
  });

  it('an old system message without Spanish shows its English', async () => {
    const { s, app } = fresh();
    const { p, client, owner } = seedOwner(s);
    const t = { id: 'th-old', profileId: p.id, participantIds: [client.id, owner.id], bookingId: null };
    s.threads.set(t.id, t);
    s.messages.push({ id: 'msg-old', threadId: t.id, authorAccountId: null, body: 'Booking accepted', kind: 'system', at: new Date().toISOString() });
    const got = await (await app.request(`/api/threads/${t.id}/messages`, { headers: as(owner.id, 'es') })).json() as { body: string }[];
    expect(got.map((m) => m.body)).toContain('Booking accepted');
  });

  it('a notification in each language', async () => {
    const { s, app } = fresh();
    const { p, svc, client, owner } = seedOwner(s);
    const made = await app.request(BOOK, { method: 'POST', headers: as(client.id), body: JSON.stringify({ providerHandle: p.handle, serviceId: svc.id, packageId: svc.packages[0]!.id, eventDate: inAMonth() }) });
    const bk = await made.json() as { id: string };
    const notes = async (lang?: string) => ((await (await app.request('/api/notifications', { headers: as(owner.id, lang) })).json()) as { items: { text: string; link: string }[] }).items.filter((n) => n.link === `/bookings/${bk.id}`);
    const [en] = await notes(); const [es] = await notes('es');
    expect(en!.text).toMatch(new RegExp(`^${client.displayName} asked to book `));
    expect(es!.text).not.toBe(en!.text);
    expect(es!.text.startsWith(client.displayName)).toBe(true);
    expect(es!.text).toContain(ES['{who} asked to book {pkg} on {day}']!.split('{pkg}')[0]!.replace('{who}', client.displayName));
  });
});

describe('what a plain-words search understood', () => {
  it('is said in the reader’s language', async () => {
    const { app } = fresh();
    const ask = async (lang?: string) => ((await (await app.request('/api/ai-search', { method: 'POST', headers: { 'content-type': 'application/json', ...(lang ? { 'x-lang': lang } : {}) }, body: JSON.stringify({ query: 'cheapest dj who speaks spanish' }) })).json()) as { interpreted: { text: string } }).interpreted.text;
    expect(await ask()).toContain('speaks Spanish');
    expect(await ask()).toContain('cheapest first');
    expect(await ask('es')).toContain('habla español');
    expect(await ask('es')).toContain('más baratos primero');
  });
});

describe('emails in the recipient’s language', () => {
  const outbox = async (app: ReturnType<typeof createApp>, admin: string) =>
    (await (await app.request('/api/admin/outbox', { headers: as(admin) })).json()) as { to: string; subject: string; body: string }[];
  const team = (s: Store) => [...s.accounts.values()].find((a) => a.isAdmin && a.seed)!.id;

  it('a notice email: Spanish for an account in Spanish, English by default', async () => {
    const { s, app } = fresh();
    const { p, svc, client, owner } = seedOwner(s);
    owner.email = 'owner@example.com'; s.emails.set(owner.email, { email: owner.email, accountId: owner.id });
    client.email = 'client@example.com'; s.emails.set(client.email, { email: client.email, accountId: client.id });
    owner.lang = 'es';
    const bk = await (await app.request(BOOK, { method: 'POST', headers: as(client.id), body: JSON.stringify({ providerHandle: p.handle, serviceId: svc.id, packageId: svc.packages[0]!.id, eventDate: inAMonth() }) })).json() as { id: string };
    await app.request(`/api/bookings/${bk.id}/accept`, { method: 'POST', headers: as(owner.id) });
    const mail = await outbox(app, team(s));
    const toOwner = mail.find((m) => m.to === 'owner@example.com')!;
    const toClient = mail.find((m) => m.to === 'client@example.com')!;
    expect(toOwner.body).toContain(ES['You get this email about your bookings, payments and messages on TampaTalent.']);
    expect(toOwner.body).toContain(`${ES['Open TampaTalent']}:`);
    expect(toClient.subject).toMatch(/accepted your booking for .*\. Pay to lock the date\.$/);
    expect(toClient.body).toContain('You get this email about your bookings, payments and messages on TampaTalent.');
  });

  it('a sign-in code: the account’s language, or the app’s when there is no account yet', async () => {
    const { s, app } = fresh();
    const { client } = seedOwner(s);
    client.email = 'known@example.com'; s.emails.set(client.email, { email: client.email, accountId: client.id });
    client.lang = 'es';
    const ask = (email: string, lang?: string) => app.request('/api/auth/code', { method: 'POST', headers: { 'content-type': 'application/json', ...(lang ? { 'x-lang': lang } : {}) }, body: JSON.stringify({ email }) });
    await ask('known@example.com'); // no header: the account says Spanish
    await ask('new@example.com', 'es');
    await ask('other@example.com');
    const mail = await outbox(app, team(s));
    const subj = (to: string) => mail.find((m) => m.to === to)!.subject.replace(/^\d{6}/, '{code}');
    const esSubject = ES['{code} is your {site} code']!.replace('{site}', 'TampaTalent');
    expect(subj('known@example.com')).toBe(esSubject);
    expect(subj('new@example.com')).toBe(esSubject);
    expect(subj('other@example.com')).toBe('{code} is your TampaTalent code');
  });
});

describe('price lines and names', () => {
  it('a price reads in the reader\'s language, from its parts; an old line keeps its English label', () => {
    const policy = { freeRadiusMi: 10, flatFeeCents: 2000, feePerMiCents: 100, selfCoveredUpliftPct: 10 } as TravelPolicy;
    const p = priceBooking({ pkg: { id: 'k', name: 'Full day', priceCents: 100000 }, quantity: 2, travel: { policy, distanceMi: 32.4, choice: 'client_covers' },
      rentals: [{ item: { id: 'r', name: 'PA system', dayPriceCents: 5000 }, days: 3 }], trip: { flightCents: 30000, hotelCents: 15000, nights: 1 } as never });
    expect(p.lines.map((x) => lineLabel('es', x))).toEqual(['Full day × 2', 'Traslado (32 mi)', 'PA system × 3 días', 'Tarifa de servicio (10%)', 'Vuelo (ida y vuelta)', 'Hotel × 1 noche', 'Tarifa por reservar el viaje (5%)']);
    expect(p.lines.map((x) => lineLabel('en', x))).toEqual(p.lines.map((x) => x.label));
    expect(lineLabel('es', { kind: 'travel_fee', label: 'Travel (9 mi)', amountCents: 100 })).toBe('Travel (9 mi)');
  });
  it('names from data are in Spanish; place names stay', () => {
    expect(nameIn('es', 'Photography')).toBe('Fotografía');
    expect(nameIn('es', 'Ybor City')).toBe('Ybor City');
    expect(nameIn('en', 'Photography')).toBe('Photography');
  });
});
