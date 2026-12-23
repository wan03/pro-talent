// Profiles: editing your own (details, services, portfolio, uploads), public pages, reviews, recommendations, comments.
import { type Context } from 'hono';
import {
  PortfolioAddSchema, PortfolioEditSchema, ProfileEditSchema, ServiceEditSchema, UploadSchema, type Service, MessageSchema,
  RecommendationSchema, type ProfilePreview, type PortfolioComment,
  packageFrom,
} from '@tt/contract';
import type { z } from 'zod';
import { nextId, type ProfileRec, type Store } from '../store.ts';
import { type App, type Ctx } from '../context.ts';
import { cleanImage } from '../images.ts';
import { reqLang, tr } from '../i18n.ts';

export function register(app: App, ctx: Ctx) {
  const { s, tables, viewerAccount, servicesOf, card, byHandle, bad, body, needAccount, owned, fullOf, notify } = ctx;
  // Pictures only from our own places: uploads, or the prototype's photo folder.
  const ourMedia = (u: string) => /^\/api\/uploads\/[a-z0-9-]+$/.test(u) || /^\/photos\/[a-z0-9/_-]+\.(jpg|png|webp)$/.test(u);

  app.patch('/api/me/profiles/:handle', async (c) => {
    const p = owned(c, c.req.param('handle')); if (p instanceof Response) return p;
    const b = await body(c, ProfileEditSchema); if (b instanceof Response) return b;
    if (b.avatarUrl && !ourMedia(b.avatarUrl)) return c.json({ error: 'bad_media' }, 400);
    if (b.areaSlug !== undefined) {
      if (b.areaSlug === null) p.areaId = null;
      else {
        const area = s.areas.find((x) => x.slug === b.areaSlug); if (!area) return c.json({ error: 'area_not_found' }, 404);
        p.areaId = area.id; p.cityId = area.cityId; p.point = area.center;
      }
    }
    if (b.name !== undefined) p.name = b.name;
    if (b.headline !== undefined) p.headline = b.headline;
    if (b.about !== undefined) p.about = b.about;
    if (b.avatarUrl !== undefined) p.avatarUrl = b.avatarUrl;
    if (b.cancelPolicy !== undefined) p.cancelPolicy = b.cancelPolicy;
    if (b.languages !== undefined) p.languages = b.languages;
    if (b.travel) {
      const cities = b.travel.willTravelCityIds?.filter((id) => id !== p.cityId && s.cities.some((x) => x.id === id));
      p.travel = { ...p.travel, ...b.travel, ...(cities ? { willTravelCityIds: [...new Set(cities)] } : {}) };
    }
    return c.json(fullOf(c, p));
  });

  const buildService = (p: ProfileRec, b: z.infer<typeof ServiceEditSchema>, prev?: Service): Service | { error: string } => {
    const cat = s.categories.find((x) => x.slug === b.categorySlug); if (!cat) return { error: 'category_not_found' };
    const id = prev?.id ?? nextId(s, 'svc');
    // Only this category's details, each in its own type.
    const attributes: Service['attributes'] = {};
    for (const a of cat.attributes) {
      const v = b.attributes[a.key]; if (v === undefined || v === '') continue;
      if (a.type === 'bool') attributes[a.key] = v === true || v === 'true';
      else if (a.type === 'number') { const n = Number(v); if (Number.isFinite(n)) attributes[a.key] = n; }
      else if (!a.options || a.options.includes(String(v))) attributes[a.key] = String(v);
    }
    const lesson = b.kind === 'lesson';
    const packages = b.pricingMode === 'quote' ? [] : b.packages.map((x, i) => ({
      // Same id for the same tier, so past bookings keep pointing at it.
      id: prev?.packages[i]?.id ?? `pkg-${id}-${i}`, serviceId: id, tier: (['basic', 'standard', 'premium'] as const)[i]!,
      name: x.name, priceCents: x.priceCents, durationMin: !lesson && x.hourly ? null : x.durationMin, includes: x.includes,
      ...(lesson && x.lesson ? { lesson: { type: x.lesson.type, count: x.lesson.count, ...(x.lesson.type === 'group' ? { seats: x.lesson.seats } : {}) } } : {}),
      ...(!lesson && x.hourly ? { hourly: { minHours: x.hourly.minHours } } : {}),
    }));
    // Add-ons (gigs with packages): one that was there keeps its id, a new one gets the next free one.
    const ids = new Set((prev?.addOns ?? []).map((x) => x.id));
    let next = 0;
    const freshId = () => { while (ids.has(`add-${id}-${next}`)) next++; const k = `add-${id}-${next}`; ids.add(k); return k; };
    const addOns = lesson || b.pricingMode === 'quote' ? [] : b.addOns.map((x) => ({
      id: x.id && prev?.addOns?.some((y) => y.id === x.id) ? x.id : freshId(), name: x.name, priceCents: x.priceCents, ...(x.multi ? { multi: true } : {}),
    }));
    // "From" is the least a booking costs: one lesson or seat, not a whole pack; an hourly package's minimum hours.
    const per = packages.map(packageFrom);
    return {
      id, profileId: p.id, categoryId: cat.id, title: b.title, description: b.description, pricingMode: b.pricingMode,
      fromCents: per.length ? Math.min(...per) : b.fromCents, attributes, packages,
      ...(lesson ? { kind: 'lesson' as const, lesson: b.lesson! } : {}),
      ...(b.instantBook && b.pricingMode !== 'quote' ? { instantBook: true } : {}),
      ...(addOns.length ? { addOns } : {}),
    };
  };
  app.post('/api/me/profiles/:handle/services', async (c) => {
    const p = owned(c, c.req.param('handle')); if (p instanceof Response) return p;
    const b = await body(c, ServiceEditSchema); if (b instanceof Response) return b;
    if (servicesOf(p.id).length >= 6) return c.json({ error: 'too_many' }, 400);
    const svc = buildService(p, b); if ('error' in svc) return c.json(svc, 404);
    s.services.push(svc);
    return c.json(fullOf(c, p), 201);
  });
  app.put('/api/me/profiles/:handle/services/:id', async (c) => {
    const p = owned(c, c.req.param('handle')); if (p instanceof Response) return p;
    const i = s.services.findIndex((x) => x.id === c.req.param('id') && x.profileId === p.id);
    if (i < 0) return c.json({ error: 'not_found' }, 404);
    const b = await body(c, ServiceEditSchema); if (b instanceof Response) return b;
    const svc = buildService(p, b, s.services[i]); if ('error' in svc) return c.json(svc, 404);
    s.services[i] = svc;
    return c.json(fullOf(c, p));
  });
  app.delete('/api/me/profiles/:handle/services/:id', (c) => {
    const p = owned(c, c.req.param('handle')); if (p instanceof Response) return p;
    const i = s.services.findIndex((x) => x.id === c.req.param('id') && x.profileId === p.id);
    if (i < 0) return c.json({ error: 'not_found' }, 404);
    if (servicesOf(p.id).length === 1) return c.json({ error: 'last_service' }, 400);
    if (s.bookings.where('service_id', s.services[i]!.id).some((x) => ['requested', 'quoted', 'accepted', 'confirmed'].includes(x.status))) return c.json({ error: 'open_bookings' }, 409);
    s.classes = s.classes.filter((x) => x.serviceId !== s.services[i]!.id);
    s.services.splice(i, 1);
    return c.json(fullOf(c, p));
  });

  app.post('/api/me/profiles/:handle/portfolio', async (c) => {
    const p = owned(c, c.req.param('handle')); if (p instanceof Response) return p;
    const b = await body(c, PortfolioAddSchema); if (b instanceof Response) return b;
    if (!ourMedia(b.mediaUrl)) return c.json({ error: 'bad_media' }, 400);
    if (s.portfolio.filter((x) => x.profileId === p.id).length >= 24) return c.json({ error: 'too_many' }, 400);
    s.portfolio.push({ id: nextId(s, 'pf'), profileId: p.id, serviceId: servicesOf(p.id)[0]?.id ?? null, mediaKind: b.mediaKind, mediaUrl: b.mediaUrl,
      caption: b.caption, venueId: b.venueId ?? null, takenOn: b.takenOn ?? null, commentCount: 0 });
    return c.json(fullOf(c, p), 201);
  });
  const ownedItem = (c: Context, id: string) => {
    const item = s.portfolio.find((x) => x.id === id); if (!item) return c.json({ error: 'not_found' }, 404);
    const p = s.profiles.get(item.profileId)!;
    const r = owned(c, p.handle); return r instanceof Response ? r : { item, p: r };
  };
  app.patch('/api/me/portfolio/:id', async (c) => {
    const o = ownedItem(c, c.req.param('id')); if (o instanceof Response) return o;
    const b = await body(c, PortfolioEditSchema); if (b instanceof Response) return b;
    if (b.caption !== undefined) o.item.caption = b.caption;
    if (b.venueId !== undefined) o.item.venueId = b.venueId;
    if (b.position !== undefined) {
      const mine = s.portfolio.filter((x) => x.profileId === o.p.id && x !== o.item);
      mine.splice(Math.min(b.position, mine.length), 0, o.item);
      s.portfolio = s.portfolio.filter((x) => x.profileId !== o.p.id).concat(mine);
    }
    return c.json(fullOf(c, o.p));
  });
  app.delete('/api/me/portfolio/:id', (c) => {
    const o = ownedItem(c, c.req.param('id')); if (o instanceof Response) return o;
    s.portfolio = s.portfolio.filter((x) => x !== o.item);
    s.comments = s.comments.filter((x) => x.itemId !== o.item.id);
    return c.json(fullOf(c, o.p));
  });

  // Uploads live in their own table (read one at a time). R2 later, when photos get big or many.
  app.post('/api/uploads', async (c) => {
    const a = needAccount(c); if (!a) return c.json({ error: 'login_required' }, 401);
    const b = await body(c, UploadSchema); if (b instanceof Response) return b;
    if ((await tables.uploads.countFor(a.id)) >= 100) return c.json({ error: 'too_many' }, 400);
    const limited = await ctx.accountLimited(c, a, 'upload'); if (limited) return limited;
    const [head, data] = b.dataUrl.split(',') as [string, string];
    const bin = atob(data);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    // The bytes must be the image type claimed; what a camera hides in the file (GPS, EXIF, text) is removed.
    const clean = cleanImage(bytes, head.slice(5, head.indexOf(';')));
    if (!clean.ok) return c.json({ error: 'bad_image', reason: clean.reason, message: tr(reqLang(c), "That file isn't a photo we can use. Try a JPEG, PNG or WebP.") }, 400);
    const id = nextId(s, 'up');
    await tables.uploads.put({ id, accountId: a.id, mime: clean.mime, bytes: clean.bytes, at: new Date().toISOString() });
    return c.json({ url: `/api/uploads/${id}` }, 201);
  });
  app.get('/api/uploads/:id', async (c) => {
    const u = await tables.uploads.get(c.req.param('id')); if (!u) return c.json({ error: 'not_found' }, 404);
    return c.body(u.bytes, 200, { 'content-type': u.mime, 'cache-control': 'private, max-age=31536000, immutable', 'x-content-type-options': 'nosniff' });
  });
  // Every profile anyone can find, for the sitemap (/sitemap.xml on the live site). Hidden ones are left out.
  app.get('/api/sitemap', (c) => c.json({ handles: [...s.profiles.values()].filter((p) => p.status !== 'hidden').map((p) => p.handle).sort() }));
  app.get('/api/profiles/:handle', (c) => {
    const p = byHandle(c.req.param('handle'));
    if (!p) return c.json({ error: 'not_found' }, 404);
    const base = card(c, p);
    // Owners always see their own profile in full, wherever they are.
    if (base.access === 'preview' && p.ownerAccountId !== viewerAccount(c)?.id) {
      return c.json({ ...base, access: 'preview', portfolio: s.portfolio.filter((x) => x.profileId === p.id && !x.hidden).slice(0, 3), lockedReason: 'outside_radius' } satisfies ProfilePreview);
    }
    return c.json(fullOf(c, p));
  });
  app.get('/api/profiles/:handle/reviews', (c) => {
    const p = byHandle(c.req.param('handle')); if (!p) return c.json({ error: 'not_found' }, 404);
    return c.json({
      reviews: s.reviews.where('profile_id', p.id).filter((r) => !r.hidden).sort((a, b) => b.createdAt.localeCompare(a.createdAt)).map(({ hidden: _, ...r }) => r),
      recommendations: s.recommendations.filter((r) => r.profileId === p.id).map(({ authorAccountId: _, ...r }) => r),
    });
  });
  app.post('/api/profiles/:handle/recommendations', async (c) => {
    const a = needAccount(c); if (!a) return c.json({ error: 'login_required' }, 401);
    const p = byHandle(c.req.param('handle')); if (!p) return c.json({ error: 'not_found' }, 404);
    if (p.ownerAccountId === a.id) return c.json({ error: 'own_profile' }, 400);
    if (s.recommendations.some((r) => r.profileId === p.id && (r.authorAccountId ? r.authorAccountId === a.id : r.authorName === a.displayName))) return c.json({ error: 'already_recommended' }, 409);
    const b = await body(c, RecommendationSchema); if (b instanceof Response) return b;
    const rec = { id: nextId(s, 'rec'), profileId: p.id, authorName: a.displayName, authorHandle: null, body: b.body, venueId: b.venueId ?? null, createdAt: new Date().toISOString() };
    s.recommendations.push({ ...rec, authorAccountId: a.id });
    notify(p.ownerAccountId, a.id, 'recommendation', (l) => tr(l, '{who} recommended {name}', { who: a.displayName, name: p.name }), `/p/${p.handle}`);
    return c.json(rec, 201);
  });
  // Comments on work pieces.
  const commentOut = (c: Context, x: Store['comments'][number]): PortfolioComment => {
    const who = s.accounts.get(x.authorAccountId);
    const prof = [...s.profiles.values()].find((p) => p.ownerAccountId === x.authorAccountId && p.status !== 'hidden');
    return { id: x.id, itemId: x.itemId, body: x.body, at: x.at, authorName: prof?.name ?? who?.displayName ?? 'Someone', authorHandle: prof?.handle ?? null, mine: x.authorAccountId === viewerAccount(c)?.id };
  };
  app.get('/api/portfolio/:id/comments', (c) => {
    const it = s.portfolio.find((x) => x.id === c.req.param('id')); if (!it || it.hidden) return c.json({ error: 'not_found' }, 404);
    return c.json(s.comments.filter((x) => x.itemId === it.id).sort((a, b) => a.at.localeCompare(b.at)).map((x) => commentOut(c, x)));
  });
  app.post('/api/portfolio/:id/comments', async (c) => {
    const a = needAccount(c); if (!a) return c.json({ error: 'login_required' }, 401);
    const it = s.portfolio.find((x) => x.id === c.req.param('id')); if (!it || it.hidden) return c.json({ error: 'not_found' }, 404);
    const b = await body(c, MessageSchema); if (b instanceof Response) return b;
    const limited = await ctx.accountLimited(c, a, 'reply'); if (limited) return limited;
    if (b.body.length > 600) return bad(c, [{ path: ['body'], message: tr(reqLang(c), 'Keep comments under 600 characters.') }]);
    const x = { id: nextId(s, 'cmt'), itemId: it.id, authorAccountId: a.id, body: b.body.trim(), at: new Date().toISOString() };
    s.comments.push(x);
    it.commentCount++;
    { const owner = s.profiles.get(it.profileId)!; notify(owner.ownerAccountId, a.id, 'comment', (l) => tr(l, '{who} commented on "{caption}": {text}', { who: a.displayName, caption: it.caption, text: x.body.slice(0, 80) }), `/p/${owner.handle}`); }
    return c.json(commentOut(c, x), 201);
  });
  app.delete('/api/comments/:id', (c) => {
    const a = needAccount(c); if (!a) return c.json({ error: 'login_required' }, 401);
    const x = s.comments.find((y) => y.id === c.req.param('id')); if (!x) return c.json({ error: 'not_found' }, 404);
    const it = s.portfolio.find((y) => y.id === x.itemId);
    const ownsWork = it && s.profiles.get(it.profileId)?.ownerAccountId === a.id;
    if (x.authorAccountId !== a.id && !ownsWork) return c.json({ error: 'forbidden' }, 403);
    s.comments.splice(s.comments.indexOf(x), 1);
    if (it) it.commentCount = Math.max(0, it.commentCount - 1);
    return c.json({ ok: true });
  });
}
