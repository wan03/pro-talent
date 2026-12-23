// Finding talent: search, AI search, and the browse lists (work, venues, recommendations, rentals, featured, deals).
import { type Context } from 'hono';
import { AiSearchSchema, distanceMi, isLanguage, parsePoint, type LanguageCode, type Point, type ProfileCard, type SearchResult } from '@tt/contract';
import { interpret } from '../ai.ts';
import { type App, type Ctx, type Env } from '../context.ts';
import { reqLang } from '../i18n.ts';
import { blockedWith } from '../store.ts';

export function register(app: App, ctx: Ctx) {
  const { s, radius, viewerAccount, viewerPoint, hasPassport, ownerHasPassport, descendants, dealLive, liveDealsOf, liveSlot,
    servicesOf, card, visible, body, busyOn, languagesOf } = ctx;
  // ---------- search ----------
  const runSearch = (c: Context<{ Bindings: Env }>, q: { text?: string; category?: string; maxPriceCents?: number; attrs?: Record<string, string>; lang?: LanguageCode; areaSlug?: string; sort?: string; includePreview?: boolean; limit?: number; travelsTo?: string; around?: Point; availableOn?: string; verified?: boolean; hasDeal?: boolean; lessons?: boolean }) => {
    const catIds = q.category ? (() => { const cat = s.categories.find((x) => x.slug === q.category); return cat ? descendants(cat.id) : new Set<string>(['__none__']); })() : null;
    const text = q.text?.toLowerCase().trim();
    const busy = q.availableOn ? busyOn(q.availableOn) : null;
    // Neither side of a block sees the other.
    const viewer = viewerAccount(c);
    const apart = viewer ? blockedWith(s, viewer.id) : null;
    let list = visible().filter((p) => {
      if (apart?.has(p.ownerAccountId)) return false;
      // Looking for lessons: only their lesson services count (a DJ who teaches, in DJs, under the budget).
      const svcs = servicesOf(p.id).filter((x) => !q.lessons || x.kind === 'lesson');
      if (q.lessons && !svcs.length) return false;
      if (catIds && !svcs.some((x) => catIds.has(x.categoryId))) return false;
      if (busy?.has(p.id)) return false;
      if (q.verified && !p.verified) return false;
      // Works in that language (PRD-4): a Spanish search never shows English-only talent.
      if (q.lang && !languagesOf(p).includes(q.lang)) return false;
      if (q.hasDeal && !liveDealsOf(p.id).length) return false;
      // A budget is for what you came for: lessons only when looking for lessons.
      if (q.maxPriceCents && !svcs.some((x) => (q.lessons || x.kind !== 'lesson') && x.fromCents <= q.maxPriceCents!)) return false;
      if (q.areaSlug) { const a = s.areas.find((x) => x.slug === q.areaSlug); if (a && p.areaId !== a.id) return false; }
      // Based near a place (a city page), without moving the viewer: access stays the viewer's.
      if (q.around && distanceMi(p.point, q.around) > radius(c)) return false;
      // Counts as local in that city: they listed it and they have Passport.
      if (q.travelsTo && !(p.travel.willTravelCityIds.includes(q.travelsTo) && ownerHasPassport(p))) return false;
      for (const [k, v] of Object.entries(q.attrs ?? {})) {
        if (!svcs.some((x) => String(x.attributes[k]).toLowerCase() === v.toLowerCase())) return false;
      }
      if (text) {
        const hay = [p.name, p.headline, p.about, ...svcs.flatMap((x) => [x.title, ...Object.values(x.attributes).map(String)]),
          ...svcs.map((x) => s.categories.find((k) => k.id === x.categoryId)?.name ?? '')].join(' ').toLowerCase();
        if (!text.split(/\s+/).every((w) => hay.includes(w))) return false;
      }
      return true;
    }).map((p) => card(c, p, { lessons: q.lessons }));
    if (!q.includePreview) list = list.filter((x) => x.access === 'local');
    const sorters: Record<string, (a: ProfileCard, b: ProfileCard) => number> = {
      nearest: (a, b) => a.distanceMi - b.distanceMi,
      price: (a, b) => (a.fromCents ?? 1e12) - (b.fromCents ?? 1e12),
      rating: (a, b) => (b.rating ?? 0) - (a.rating ?? 0) || b.reviewCount - a.reviewCount,
      best: (a, b) => (a.access === b.access ? 0 : a.access === 'local' ? -1 : 1) || (b.rating ?? 0) * Math.log2(2 + b.reviewCount) + b.recommendationCount * 0.3 - ((a.rating ?? 0) * Math.log2(2 + a.reviewCount) + a.recommendationCount * 0.3) || a.distanceMi - b.distanceMi,
    };
    list.sort(sorters[q.sort ?? 'best'] ?? sorters.best!);
    const featured = list.filter((x) => x.featured && x.access === 'local');
    const v = viewerPoint(c);
    const out: SearchResult = {
      results: list.slice(0, Math.min(q.limit ?? 50, 100)), featured,
      viewer: { point: v.point, source: v.source, radiusMi: radius(c), hasPassport: hasPassport(viewerAccount(c)) },
    };
    return out;
  };

  app.get('/api/search', (c) => {
    const attrs: Record<string, string> = {};
    for (const [k, v] of Object.entries(c.req.queries())) if (k.startsWith('attr.') && v[0]) attrs[k.slice(5)] = v[0];
    // Links from before languages moved to the profile asked for attr.spanish=true.
    let lang = c.req.query('lang') || undefined;
    if (attrs.spanish !== undefined) { if (attrs.spanish === 'true') lang ??= 'es'; delete attrs.spanish; }
    if (lang !== undefined && !isLanguage(lang)) return c.json({ error: 'bad_language' }, 400);
    const max = Number(c.req.query('maxPrice'));
    return c.json(runSearch(c, {
      text: c.req.query('q'), category: c.req.query('category'), maxPriceCents: max > 0 ? max * 100 : undefined, attrs, lang,
      areaSlug: c.req.query('area'), sort: c.req.query('sort'), includePreview: c.req.query('preview') === '1',
      limit: Number(c.req.query('limit')) || undefined, travelsTo: c.req.query('travelsTo'), around: parsePoint(c.req.query('around')) ?? undefined,
      availableOn: /^\d{4}-\d{2}-\d{2}$/.test(c.req.query('date') ?? '') ? c.req.query('date') : undefined,
      verified: c.req.query('verified') === '1' || undefined, hasDeal: c.req.query('deal') === '1' || undefined,
      lessons: c.req.query('lessons') === '1' || undefined,
    }));
  });

  // Plain-English search. Scripted interpretation for now; a model call replaces `interpret` later.
  app.post('/api/ai-search', async (c) => {
    const b = await body(c, AiSearchSchema); if (b instanceof Response) return b;
    const i = interpret(b.query, s, new Date(), reqLang(c));
    const around = i.cityId ? s.cities.find((x) => x.id === i.cityId)!.center : undefined;
    const must = { category: i.category, maxPriceCents: i.maxPriceCents, lang: i.lang, availableOn: i.date, verified: i.verified, hasDeal: i.hasDeal, sort: i.sort, around, includePreview: true, lessons: i.lessons };
    const r = runSearch(c, { ...must, text: i.leftover || undefined, attrs: i.attrs, areaSlug: i.area });
    // Nothing matched: drop the area and leftover words, then the details, so the person still sees something close.
    // The day, budget, category and city stay: showing busy or out-of-budget people would be wrong.
    const relaxed = r.results.length ? r
      : [runSearch(c, { ...must, attrs: i.attrs }), runSearch(c, must)].find((x) => x.results.length) ?? r;
    return c.json({ ...relaxed, interpreted: { category: i.category, maxPriceCents: i.maxPriceCents, attrs: i.attrs, lang: i.lang, area: i.area, date: i.date, sort: i.sort, verified: i.verified, hasDeal: i.hasDeal, cityId: i.cityId, lessons: i.lessons, text: i.summary } } satisfies SearchResult);
  });

  app.get('/api/featured', (c) => {
    const cat = c.req.query('category');
    const ids = cat ? descendants(`cat-${cat}`) : null;
    return c.json(s.featured.filter(liveSlot).filter((f) => !ids || ids.has(f.categoryId)).sort((a, b) => a.position - b.position)
      .map((f) => card(c, s.profiles.get(f.profileId)!)).filter((x) => x.access === 'local'));
  });
  app.get('/api/deals', (c) => c.json(s.deals.filter((d) => dealLive(d)).map((d) => ({ deal: d, profile: card(c, s.profiles.get(d.profileId)!) })).filter((x) => x.profile.access === 'local')));

  // ---------- browsing by work, venue and word of mouth (the artist, nightlife and local front ends) ----------
  // Work pieces with a picture, from people the viewer can book; newest first, one profile at most twice in a row.
  app.get('/api/work', (c) => {
    const cat = c.req.query('category'); const ids = cat ? descendants(`cat-${cat}`) : null;
    const limit = Math.min(Number(c.req.query('limit')) || 48, 120);
    const out = s.portfolio.filter((x) => x.mediaUrl && !x.hidden).map((item) => ({ item, p: s.profiles.get(item.profileId)! }))
      .filter(({ p }) => p.status !== 'hidden' && (!ids || servicesOf(p.id).some((x) => ids.has(x.categoryId))))
      .map(({ item, p }) => ({ item, profile: card(c, p) })).filter((x) => x.profile.access === 'local');
    // Interleave profiles so one person doesn't fill the wall.
    const byProfile = new Map<string, typeof out>();
    for (const x of out) byProfile.set(x.profile.id, [...(byProfile.get(x.profile.id) ?? []), x]);
    const lanes = [...byProfile.values()];
    const mixed: typeof out = [];
    for (let i = 0; mixed.length < out.length; i++) for (const l of lanes) if (l[i]) mixed.push(l[i]!);
    return c.json(mixed.slice(0, limit));
  });
  // A real venue: facts only (name, area, kind), plus the work talent here posted from it. Never invented claims about the place.
  app.get('/api/venues/:id', (c) => {
    const v = s.venues.find((x) => x.id === c.req.param('id')); if (!v) return c.json({ error: 'not_found' }, 404);
    const work = s.portfolio.filter((x) => x.venueId === v.id && !x.hidden).map((item) => ({ item, profile: card(c, s.profiles.get(item.profileId)!) }))
      .filter((x) => s.profiles.get(x.profile.id)!.status !== 'hidden');
    // One recommendation per person and never the same words twice, newest first.
    const recs = s.recommendations.filter((r) => r.venueId === v.id && s.profiles.get(r.profileId)!.status !== 'hidden')
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt)).map(({ authorAccountId: _, ...r }) => ({ rec: r, profile: card(c, s.profiles.get(r.profileId)!) }))
      .filter((x, i, all) => all.findIndex((y) => y.profile.id === x.profile.id || y.rec.body === x.rec.body) === i);
    const seen = new Set<string>();
    const profiles = [...work.map((x) => x.profile), ...recs.map((x) => x.profile)].filter((p) => !seen.has(p.id) && !!seen.add(p.id));
    return c.json({ venue: v, profiles, work, recommendations: recs });
  });
  // Recent recommendations from people who worked together, near the viewer; by neighborhood with ?area=slug.
  app.get('/api/recommendations', (c) => {
    const area = c.req.query('area') ? s.areas.find((a) => a.slug === c.req.query('area')) : null;
    return c.json(s.recommendations.map((rec) => ({ rec, p: s.profiles.get(rec.profileId)! }))
      .filter(({ p }) => p.status !== 'hidden' && (!area || p.areaId === area.id))
      .map(({ rec, p }) => ({ rec, profile: card(c, p) })).filter((x) => x.profile.access === 'local')
      .sort((a, b) => b.rec.createdAt.localeCompare(a.rec.createdAt))
      .filter((x, i, all) => all.findIndex((y) => y.profile.id === x.profile.id || y.rec.body === x.rec.body) === i)
      .slice(0, Math.min(Number(c.req.query('limit')) || 30, 100)));
  });
  app.get('/api/rentals', (c) => c.json(s.rentals.map((r) => ({ item: r, profile: card(c, s.profiles.get(r.profileId)!) })).filter((x) => x.profile.access === 'local')));
}
