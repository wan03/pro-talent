// Search by language (PRD-4): profiles list the languages they work in; search filters on them; a Spanish search
// never shows English-only talent. Stores from before keep their "Speaks Spanish" answers, as languages.
import { describe, expect, it } from 'vitest';
import type { ProfileFull, SearchResult } from '@tt/contract';
import { createApp } from '../src/app.ts';
import { MemoryTables } from '../src/db/tables.ts';
import { buildBase } from '../src/seed/base.ts';
import { buildSeed } from '../src/seed/people.ts';
import { upgradeLanguages } from '../src/store.ts';

const NEAR = 'near=27.9506,-82.4572';

function seeded() {
  const store = buildSeed();
  const app = createApp(store);
  const call = (path: string, init: RequestInit & { as?: string } = {}) => {
    const headers = new Headers(init.headers);
    if (init.as) headers.set('x-demo-account', init.as);
    if (init.body) headers.set('content-type', 'application/json');
    return app.request(path, { ...init, headers }, { LOCAL_RADIUS_MI: '40' });
  };
  const search = async (q: string) => (await (await call(`/api/search?${NEAR}&limit=100&${q}`)).json()) as SearchResult;
  return { store, call, search };
}

describe('search by language', () => {
  it('every card says its languages; the seed has both English-only and Spanish-speaking talent', async () => {
    const { search } = seeded();
    const all = (await search('')).results;
    expect(all.length).toBeGreaterThan(10);
    expect(all.every((x) => x.languages.length >= 1 && x.languages[0] === 'en')).toBe(true);
    expect(all.some((x) => x.languages.includes('es'))).toBe(true);
    expect(all.some((x) => !x.languages.includes('es'))).toBe(true);
  });

  it('a Spanish search shows only people who work in Spanish, and still finds some', async () => {
    const { search } = seeded();
    const es = (await search('lang=es')).results;
    expect(es.length).toBeGreaterThan(0);
    expect(es.every((x) => x.languages.includes('es'))).toBe(true);
    const all = (await search('')).results;
    expect(es.length).toBe(all.filter((x) => x.languages.includes('es')).length);
    // Combined with a category, it narrows both ways.
    const djs = (await search('category=djs&lang=es')).results;
    expect(djs.every((x) => x.languages.includes('es') && x.categoryIds.some((c) => c.startsWith('cat-')))).toBe(true);
  });

  it('a language nobody lists finds nobody; an unknown code is refused', async () => {
    const { search, call } = seeded();
    expect((await search('lang=ru')).results).toEqual([]);
    const r = await call(`/api/search?${NEAR}&lang=xx`);
    expect(r.status).toBe(400);
    expect(await r.json()).toEqual({ error: 'bad_language' });
  });

  it('old links that asked for "Speaks Spanish" still work, as the language filter', async () => {
    const { search } = seeded();
    const old = (await search('attr.spanish=true')).results.map((x) => x.id);
    const now = (await search('lang=es')).results.map((x) => x.id);
    expect(old).toEqual(now);
  });

  it('the owner sets the languages; they show on the profile and in search right away', async () => {
    const { store, call, search } = seeded();
    const p = [...store.profiles.values()].find((x) => !x.languages?.includes('es') && x.status !== 'hidden')!;
    const patch = (as: string, b: unknown) => call(`/api/me/profiles/${p.handle}`, { method: 'PATCH', as, body: JSON.stringify(b) });
    // Not empty, not unknown.
    expect((await patch(p.ownerAccountId, { languages: [] })).status).toBe(400);
    expect((await patch(p.ownerAccountId, { languages: ['en', 'klingon'] })).status).toBe(400);
    // Duplicates collapse; English comes first whatever the order sent.
    const r = await patch(p.ownerAccountId, { languages: ['pt', 'en', 'pt'] });
    expect(r.status).toBe(200);
    expect(((await r.json()) as ProfileFull).languages).toEqual(['en', 'pt']);
    expect((await search('lang=pt')).results.map((x) => x.id)).toContain(p.id);
    expect((await search('lang=es')).results.map((x) => x.id)).not.toContain(p.id);
    // Someone else can't change them.
    const other = [...store.accounts.values()].find((a) => a.id !== p.ownerAccountId)!.id;
    expect((await patch(other, { languages: ['es'] })).status).toBe(403);
  });

  it('AI search reads the language from plain words, in English or Spanish', async () => {
    const { call } = seeded();
    const ask = async (query: string) => (await (await call(`/api/ai-search?${NEAR}`, { method: 'POST', body: JSON.stringify({ query }) })).json()) as SearchResult;
    const a = await ask('DJ who speaks Spanish');
    expect(a.interpreted?.lang).toBe('es');
    expect(a.results.every((x) => x.languages.includes('es'))).toBe(true);
    expect((await ask('fotógrafo que hable español')).interpreted?.lang).toBe('es');
    expect((await ask('photographer who speaks portuguese')).interpreted?.lang).toBe('pt');
  });
});

describe('new profiles', () => {
  it('start in English, or in the languages picked at sign-up', async () => {
    const store = buildBase();
    const tables = new MemoryTables(store);
    const app = createApp(store, { demo: false, tables });
    const ENV = { LOCAL_RADIUS_MI: '40' };
    const post = (path: string, json: unknown) => app.request(path, { method: 'POST', body: JSON.stringify(json), headers: { 'content-type': 'application/json' } }, ENV);
    const join = async (email: string, offer: Record<string, unknown>) => {
      await post('/api/auth/code', { email });
      const m = (await tables.outbox.recent(50)).find((x) => x.to === email)!;
      const code = /\b(\d{6})\b/.exec(m.subject)![1]!;
      return post('/api/auth/verify', { email, code, signup: { displayName: 'Nia', frontend: 'pro', adult: true, offer } });
    };
    const offer = { kind: 'person', categorySlug: 'event-photography', headline: 'Event photos' };
    expect((await join('a@example.com', { ...offer, name: 'Nia Shoots' })).status).toBe(200);
    expect((await join('b@example.com', { ...offer, name: 'Lia Shoots', languages: ['es', 'en', 'ht'] })).status).toBe(200);
    const langs = (h: string) => [...store.profiles.values()].find((p) => p.handle === h)!.languages;
    expect(langs('nia-shoots')).toEqual(['en']);
    expect(langs('lia-shoots')).toEqual(['es', 'en', 'ht']);
    // An unknown language stops the sign-up rather than being dropped quietly.
    expect((await join('c@example.com', { ...offer, name: 'Kia Shoots', languages: ['xx'] })).status).toBe(400);
  });
});

describe('stores from before languages', () => {
  it('get English, plus Spanish where a service said "Speaks Spanish", once; the detail leaves categories and services', () => {
    const s = buildSeed();
    const dj = s.categories.find((c) => c.slug === 'djs')!;
    // A new list: the seed's category lists are shared between builds.
    dj.attributes = [...dj.attributes, { key: 'spanish', label: 'Speaks Spanish', type: 'bool' }];
    const [p1, p2] = [...s.profiles.values()];
    for (const p of s.profiles.values()) delete p.languages;
    const svc1 = s.services.find((x) => x.profileId === p1!.id)!;
    const svc2 = s.services.find((x) => x.profileId === p2!.id)!;
    svc1.attributes.spanish = true;
    svc2.attributes.spanish = false;
    expect(upgradeLanguages(s)).toBe(true);
    expect(p1!.languages).toEqual(['en', 'es']);
    expect(p2!.languages).toEqual(['en']);
    expect(s.categories.some((c) => c.attributes.some((a) => a.key === 'spanish'))).toBe(false);
    expect(s.services.some((x) => 'spanish' in x.attributes)).toBe(false);
    // Nothing left to do the second time.
    expect(upgradeLanguages(s)).toBe(false);
  });
  it('the seed and the production start carry no "Speaks Spanish" detail', () => {
    for (const s of [buildSeed(), buildBase()]) {
      expect(s.categories.some((c) => c.attributes.some((a) => a.key === 'spanish'))).toBe(false);
      expect(s.services.some((x) => 'spanish' in x.attributes)).toBe(false);
      expect(upgradeLanguages(s)).toBe(false);
    }
  });
});
