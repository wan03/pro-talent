// Tester feedback: sending it, and the team's view of it.
import { type Context } from 'hono';
import { FeedbackInSchema, FeedbackUpdateSchema, type FeedbackNote } from '@tt/contract';
import { FEEDBACK_PER_HOUR, feedbackMarkdown, type FeedbackStore } from '../feedback.ts';
import { type App, type Ctx, type Env } from '../context.ts';

export function register(app: App, ctx: Ctx) {
  const { feedbackStore, s, viewerAccount, card, body, bookingOut, bookingMoney, classOut, needAdmin } = ctx;
  /** Where feedback goes: a store given directly (tests), or the Durable Object bound to this Worker. */
  const fb = (c: Context<{ Bindings: Env }>): FeedbackStore => (typeof feedbackStore === 'function' ? feedbackStore(c.env) : feedbackStore);

  // ---------- tester feedback (docs/feedback.md) ----------
  /** A copy of the things on screen as the server has them now: the demo data resets, the note keeps this. */
  const feedbackSnapshot = (c: Context<{ Bindings: Env }>, ids: Record<string, string>) => {
    const out: Record<string, unknown> = {};
    const b = ids.bookingId ? s.bookings.get(ids.bookingId) : undefined;
    if (b) out.booking = { ...bookingOut(b), clientMoney: bookingMoney(b, 'requester'), talentMoney: bookingMoney(b, 'provider') };
    const p = ids.profileHandle ? [...s.profiles.values()].find((x) => x.handle === ids.profileHandle) : undefined;
    if (p) out.profile = card(c, p);
    const cl = ids.classId ? s.classes.find((x) => x.id === ids.classId) : undefined;
    if (cl) out.class = classOut(cl);
    const post = ids.postId ? s.posts.find((x) => x.id === ids.postId) : undefined;
    if (post) out.post = { id: post.id, title: post.title, kind: post.kind, status: (post as { status?: string }).status ?? null };
    return out;
  };
  app.post('/api/feedback', async (c) => {
    const b = await body(c, FeedbackInSchema); if (b instanceof Response) return b;
    const limited = await ctx.ipLimited(c, 'feedback', [30, 100]); if (limited) return limited;
    if ((await fb(c).recentCount(b.testerId, new Date(Date.now() - 3600_000).toISOString())) >= FEEDBACK_PER_HOUR) return c.json({ error: 'too_many' }, 429);
    const a = viewerAccount(c);
    const { screenshot, voice, ...rest } = b;
    const note: FeedbackNote = {
      ...rest, id: `fb-${crypto.randomUUID().slice(0, 8)}`, at: new Date().toISOString(), status: 'new', teamNote: '',
      viewingAs: a && { accountId: a.id, name: a.displayName, plans: [...a.plans], isAdmin: a.isAdmin, profiles: [...s.profiles.values()].filter((p) => p.ownerAccountId === a.id).map((p) => p.handle) },
      snapshot: feedbackSnapshot(c, b.where.ids), testClockMs: s.clockMs ?? 0,
      hasScreenshot: !!screenshot, hasVoice: !!voice, voiceSeconds: voice?.seconds ?? null,
    };
    await fb(c).add(note, { screenshot, voice: voice?.dataUrl ?? null });
    return c.json({ id: note.id }, 201);
  });
  app.get('/api/admin/feedback', async (c) => {
    const a = needAdmin(c); if (a instanceof Response) return a;
    const list = await fb(c).list();
    if (c.req.query('format') === 'md') return c.text(feedbackMarkdown(list, new URL(c.req.url).origin));
    return c.json(list);
  });
  app.patch('/api/admin/feedback/:id', async (c) => {
    const a = needAdmin(c); if (a instanceof Response) return a;
    const b = await body(c, FeedbackUpdateSchema); if (b instanceof Response) return b;
    const n = await fb(c).update(c.req.param('id'), b);
    return n ? c.json(n) : c.json({ error: 'not_found' }, 404);
  });
  app.get('/api/admin/feedback/:id/:file{screenshot|voice}', async (c) => {
    const a = needAdmin(c); if (a instanceof Response) return a;
    const m = await fb(c).media(c.req.param('id'));
    const url = m?.[c.req.param('file') as 'screenshot' | 'voice'];
    if (!url) return c.json({ error: 'not_found' }, 404);
    const [head, data] = url.split(',', 2);
    const bytes = Uint8Array.from(atob(data ?? ''), (ch) => ch.charCodeAt(0));
    // Served only as the picture or sound types the app makes; anything else (an older note) downloads as bytes.
    const type = head!.slice(5).split(';')[0]!;
    const safe = /^(image\/(png|jpeg|webp)|audio\/(webm|mp4|ogg))$/.test(type);
    return new Response(bytes, { headers: {
      'content-type': safe ? type : 'application/octet-stream', 'cache-control': 'private, max-age=3600', 'x-content-type-options': 'nosniff',
      'content-security-policy': "default-src 'none'; sandbox", ...(safe ? {} : { 'content-disposition': 'attachment' }),
    } });
  });
}
