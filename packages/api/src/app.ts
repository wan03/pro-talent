// The API: implements the contract over the store. createApp builds the shared context (context.ts), installs the
// middlewares, then registers each group of routes (routes/*.ts).
import { Hono } from 'hono';
import { getCookie } from 'hono/cookie';
import { checkMoneyConfig } from '@tt/payments';
import { buildSeed } from './seed/people.ts';
import { buildBase } from './seed/base.ts';
import type { Account, Store } from './store.ts';
import type { FeedbackStore } from './feedback.ts';
import { makeContext, type AppOptions, type Env, sha256Hex } from './context.ts';
import { noteAccountLang } from './i18n.ts';
import * as sessionRoutes from './routes/session.ts';
import * as accountRoutes from './routes/account.ts';
import * as authRoutes from './routes/auth.ts';
import * as profilesRoutes from './routes/profiles.ts';
import * as searchRoutes from './routes/search.ts';
import * as listingsRoutes from './routes/listings.ts';
import * as trustRoutes from './routes/trust.ts';
import * as messagesRoutes from './routes/messages.ts';
import * as bookingsRoutes from './routes/bookings.ts';
import * as moneyRoutes from './routes/money.ts';
import * as feedRoutes from './routes/feed.ts';
import * as eventsRoutes from './routes/events.ts';
import * as teamRoutes from './routes/team.ts';
import * as peopleRoutes from './routes/people.ts';
import * as alertRoutes from './routes/alerts.ts';
import * as feedbackRoutes from './routes/feedback.ts';

export type { AppOptions, Env } from './context.ts';

export function createApp(store?: Store, opts: AppOptions | FeedbackStore = {}) {
  // The demo starts with its fictional people; production with only cities, categories and plans.
  store ??= __TT_DEMO__ && !('demo' in opts && opts.demo === false) ? buildSeed() : buildBase();
  const ctx = makeContext(store, opts);
  const app = new Hono<{ Bindings: Env }>();
  const { s, tables, fake, money, teamLocked, teamKeyOk, viewers, namedAccount, viewerAccount } = ctx;
  let moneyChecked = false;
  app.use('/api/*', async (c, next) => {
    if (!moneyChecked) { checkMoneyConfig({ environment: c.env?.MONEY_ENV ?? 'development', provider: 'fake' }); moneyChecked = true; }
    ctx.envNow.current = c.env; // before the money tick: payouts and chargebacks it settles send email too
    await money.tick(fake.due());
    ctx.sendReminders();
    for (const t of ctx.ticks) await t();
    await next();
    if (c.res.status >= 500) ctx.noteServerError();
    await ctx.flushMail(); // the emails this request caused go out before it answers
    // Answers carry personal data: no browser or shared cache keeps them, unless a route chose its own caching (photos).
    if (!c.res.headers.has('cache-control')) c.res.headers.set('cache-control', 'no-store');
  });
  app.use('/api/*', async (c, next) => {
    let a: Account | null = null;
    const token = getCookie(c, 'tt_s');
    if (token) a = s.accounts.get((await tables.sessions.find(await sha256Hex(token), new Date().toISOString())) ?? '') ?? null;
    // A paused account is signed out everywhere, whatever it still holds.
    if (!a) {
      a = namedAccount(c);
      if (a?.isAdmin && teamLocked(c) && !(await teamKeyOk(c, c.req.header('x-team-key')))) a = null;
    }
    if (a?.pausedAt) a = null;
    viewers.set(c.req.raw, a);
    noteAccountLang(c.req.raw, a?.lang); // answers are in their language (i18n.ts)
    await next();
  });
  // Every team route: the team role comes from the account in the database, never from the request, and is checked
  // here once for the whole /api/admin tree (each route checks again). Every change the team makes is logged.
  app.use('/api/admin/*', async (c, next) => {
    const a = viewerAccount(c);
    if (!a) return c.json({ error: 'login_required' }, 401);
    if (!a.isAdmin) return c.json({ error: 'admin_only' }, 403);
    await next();
    if (c.req.method !== 'GET' && c.req.method !== 'HEAD') {
      await tables.audit.add({ at: new Date().toISOString(), accountId: a.id, action: `${c.req.method} ${c.req.routePath}`, target: new URL(c.req.url).pathname, status: c.res.status, details: null });
    }
  });

  // A profile owner's change (price, area, photo, bank) can make a profile bookable: note the first time (PRD-1).
  app.use('/api/me/*', async (c, next) => {
    await next();
    const a = viewerAccount(c);
    if (a && c.req.method !== 'GET' && c.res.status < 400) ctx.noteBookable(a.id);
  });

  app.use('*', async (_c, next) => {
    // In a Worker the clock reads 1970 until the first request: anything seeded from "today" is set again here.
    if (s.startedAt < '2000') {
      s.startedAt = new Date().toISOString();
      for (const x of s.classes) if (x.seedInDays != null) x.date = new Date(Date.now() + x.seedInDays * 864e5).toISOString().slice(0, 10);
    }
    await next();
  });

  // Hono runs handlers in the order they were registered; no two modules register paths that could match the same request.
  sessionRoutes.register(app, ctx);
  authRoutes.register(app, ctx);
  accountRoutes.register(app, ctx);
  profilesRoutes.register(app, ctx);
  searchRoutes.register(app, ctx);
  listingsRoutes.register(app, ctx);
  trustRoutes.register(app, ctx);
  messagesRoutes.register(app, ctx);
  bookingsRoutes.register(app, ctx);
  moneyRoutes.register(app, ctx);
  feedRoutes.register(app, ctx);
  eventsRoutes.register(app, ctx);
  teamRoutes.register(app, ctx);
  peopleRoutes.register(app, ctx);
  alertRoutes.register(app, ctx);
  feedbackRoutes.register(app, ctx);

  app.notFound((c) => c.json({ error: 'not_found' }, 404));
  return app;
}
