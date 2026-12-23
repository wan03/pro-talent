// The feed: posts, applications and replies; business shortlists.
import { type Context } from 'hono';
import {
  ApplicationStatusSchema, ShortlistNoteSchema, type Shortlist as ShortlistOut, ApplicationSchema, MessageSchema, PostSchema,
  distanceMi,
} from '@tt/contract';
import { nextId, type Account, type PostRec } from '../store.ts';
import { type App, type Ctx, type Env } from '../context.ts';
import { tr } from '../i18n.ts';

export function register(app: App, ctx: Ctx) {
  const { s, radius, viewerAccount, viewerPoint, hasPassport, descendants, card, byHandle, body, needAccount, notify, business } = ctx;
  // ---------- community ----------
  const postOut = (c: Context, p: PostRec) => {
    const { authorAccountId, ...rest } = p;
    return { ...rest, mine: !!authorAccountId && authorAccountId === viewerAccount(c)?.id };
  };
  app.get('/api/feed', (c) => {
    const cat = c.req.query('category'); const kind = c.req.query('kind');
    const ids = cat ? descendants(`cat-${cat}`) : null;
    const v = viewerPoint(c).point;
    const local = s.cities.filter((x) => distanceMi(x.center, v) <= radius(c)).map((x) => x.id);
    const me = viewerAccount(c);
    return c.json(s.posts.filter((p) => (!ids || ids.has(p.categoryId)) && (!kind || p.kind === kind)
      && (local.includes(p.cityId) || hasPassport(me) || (!!me && p.authorAccountId === me.id)))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt)).map((p) => postOut(c, p)));
  });
  app.post('/api/feed', async (c) => {
    const a = needAccount(c); if (!a) return c.json({ error: 'login_required' }, 401);
    const b = await body(c, PostSchema); if (b instanceof Response) return b;
    const limited = await ctx.accountLimited(c, a, 'post'); if (limited) return limited;
    if (!s.categories.some((x) => x.id === b.categoryId)) return c.json({ error: 'category_not_found' }, 404);
    const post: PostRec = { id: nextId(s, 'post'), categoryId: b.categoryId, cityId: a.homeCityId, kind: b.kind, authorName: a.displayName, authorHandle: null, authorAccountId: a.id,
      title: b.title, body: b.body, gigDate: b.gigDate ?? null, budgetCents: b.budgetCents ?? null, replyCount: 0, applicationCount: 0, createdAt: new Date().toISOString() };
    s.posts.push(post);
    return c.json(postOut(c, post), 201);
  });
  app.post('/api/feed/:id/apply', async (c) => {
    const a = needAccount(c); if (!a) return c.json({ error: 'login_required' }, 401);
    const post = s.posts.find((p) => p.id === c.req.param('id'));
    if (!post || post.kind !== 'gig_call') return c.json({ error: 'not_found' }, 404);
    if (post.authorAccountId === a.id) return c.json({ error: 'own_post' }, 400);
    const b = await body(c, ApplicationSchema); if (b instanceof Response) return b;
    const prof = s.profiles.get(b.profileId);
    if (!prof || prof.ownerAccountId !== a.id) return c.json({ error: 'not_your_profile' }, 403);
    if (s.applications.some((x) => x.postId === post.id && x.profileId === prof.id)) return c.json({ error: 'already_applied' }, 409);
    const app_ = { id: nextId(s, 'app'), postId: post.id, profileId: prof.id, message: b.message, status: 'sent' as const, at: new Date().toISOString() };
    s.applications.push(app_);
    post.applicationCount++;
    notify(post.authorAccountId, a.id, 'application', (l) => tr(l, '{name} applied to "{title}"', { name: prof.name, title: post.title }), '/gigs');
    return c.json(app_, 201);
  });
  // Replies on a post (questions, posts and gig calls). Anyone signed in can reply.
  app.get('/api/feed/:id/replies', (c) => {
    const post = s.posts.find((p) => p.id === c.req.param('id')); if (!post) return c.json({ error: 'not_found' }, 404);
    return c.json(s.replies.filter((r) => r.postId === post.id).map((r) => ({ id: r.id, postId: r.postId, body: r.body, at: r.at,
      authorName: s.accounts.get(r.authorAccountId)?.displayName ?? 'Someone', mine: r.authorAccountId === viewerAccount(c)?.id })));
  });
  app.post('/api/feed/:id/replies', async (c) => {
    const a = needAccount(c); if (!a) return c.json({ error: 'login_required' }, 401);
    const post = s.posts.find((p) => p.id === c.req.param('id')); if (!post) return c.json({ error: 'not_found' }, 404);
    const b = await body(c, MessageSchema); if (b instanceof Response) return b;
    const limited = await ctx.accountLimited(c, a, 'reply'); if (limited) return limited;
    const r = { id: nextId(s, 'rep'), postId: post.id, authorAccountId: a.id, body: b.body, at: new Date().toISOString() };
    s.replies.push(r);
    post.replyCount++;
    notify(post.authorAccountId, a.id, 'reply', (l) => tr(l, '{name} replied to "{title}"', { name: a.displayName, title: post.title }), '/gigs');
    return c.json({ id: r.id, postId: r.postId, body: r.body, at: r.at, authorName: a.displayName, mine: true }, 201);
  });

  // Business tier: see who applied to your own gig calls, and sort them.
  const ownPost = (c: Context, id: string): PostRec | Response => {
    const a = needAccount(c); if (!a) return c.json({ error: 'login_required' }, 401);
    const post = s.posts.find((p) => p.id === id); if (!post) return c.json({ error: 'not_found' }, 404);
    if (post.authorAccountId !== a.id) return c.json({ error: 'not_your_post' }, 403);
    if (!a.plans.has('business')) return c.json({ error: 'business_required' }, 402);
    return post;
  };
  app.get('/api/feed/:id/applications', (c) => {
    const post = ownPost(c, c.req.param('id')); if (post instanceof Response) return post;
    return c.json(s.applications.filter((x) => x.postId === post.id && s.profiles.get(x.profileId)?.status !== 'hidden')
      .map((x) => ({ ...x, profile: card(c, s.profiles.get(x.profileId)!) })));
  });
  app.post('/api/applications/:id/status', async (c) => {
    const x = s.applications.find((y) => y.id === c.req.param('id')); if (!x) return c.json({ error: 'not_found' }, 404);
    const post = ownPost(c, x.postId); if (post instanceof Response) return post;
    const b = await body(c, ApplicationStatusSchema); if (b instanceof Response) return b;
    x.status = b.status;
    return c.json({ ...x, profile: card(c, s.profiles.get(x.profileId)!) });
  });
  const listsOf = (c: Context<{ Bindings: Env }>, a: Account): ShortlistOut[] => s.shortlists.filter((l) => l.accountId === a.id).map((l) => ({
    id: l.id, name: l.name,
    items: l.items.filter((i) => s.profiles.get(i.profileId)?.status !== 'hidden').map((i) => ({ ...i, profile: card(c, s.profiles.get(i.profileId)!) })),
  }));
  const listName = (c: Context) => c.req.param('name')!.trim().slice(0, 60);
  app.get('/api/shortlists', (c) => {
    const a = business(c); if (a instanceof Response) return a;
    return c.json(listsOf(c, a));
  });
  app.post('/api/shortlists/:name/:handle', (c) => {
    const a = business(c); if (a instanceof Response) return a;
    const p = byHandle(c.req.param('handle')); if (!p) return c.json({ error: 'not_found' }, 404);
    const name = listName(c); if (!name) return c.json({ error: 'invalid' }, 400);
    let l = s.shortlists.find((x) => x.accountId === a.id && x.name === name);
    if (!l) {
      if (s.shortlists.filter((x) => x.accountId === a.id).length >= 30) return c.json({ error: 'too_many' }, 400);
      l = { id: nextId(s, 'sl'), accountId: a.id, name, items: [] }; s.shortlists.push(l);
    }
    if (!l.items.some((i) => i.profileId === p.id)) l.items.push({ profileId: p.id, note: '', addedAt: new Date().toISOString() });
    return c.json(listsOf(c, a), 201);
  });
  app.put('/api/shortlists/:name/:handle', async (c) => {
    const a = business(c); if (a instanceof Response) return a;
    const b = await body(c, ShortlistNoteSchema); if (b instanceof Response) return b;
    const l = s.shortlists.find((x) => x.accountId === a.id && x.name === listName(c));
    const p = byHandle(c.req.param('handle'));
    const item = p && l?.items.find((i) => i.profileId === p.id); if (!item) return c.json({ error: 'not_found' }, 404);
    item.note = b.note;
    return c.json(listsOf(c, a));
  });
  app.delete('/api/shortlists/:name/:handle', (c) => {
    const a = business(c); if (a instanceof Response) return a;
    const l = s.shortlists.find((x) => x.accountId === a.id && x.name === listName(c));
    const p = byHandle(c.req.param('handle'));
    if (!l || !p) return c.json({ error: 'not_found' }, 404);
    l.items = l.items.filter((i) => i.profileId !== p.id);
    return c.json(listsOf(c, a));
  });
  app.delete('/api/shortlists/:name', (c) => {
    const a = business(c); if (a instanceof Response) return a;
    const before = s.shortlists.length;
    s.shortlists = s.shortlists.filter((x) => !(x.accountId === a.id && x.name === listName(c)));
    return before === s.shortlists.length ? c.json({ error: 'not_found' }, 404) : c.json(listsOf(c, a));
  });
}
