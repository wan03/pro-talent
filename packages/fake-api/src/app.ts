// The fake server: implements the contract over the in-memory seed. State resets when the isolate restarts.
import { Hono, type Context } from 'hono';
import { getCookie, setCookie } from 'hono/cookie';
import {
  ApplicationStatusSchema, PortfolioAddSchema, PortfolioEditSchema, ProfileEditSchema, ServiceEditSchema, ShortlistNoteSchema, UploadSchema,
  type Shortlist as ShortlistOut, type Service,
  AiSearchSchema, ApplicationSchema, BookingRequestSchema, ProfileDraftSchema, SignupSchema, DEFAULT_RADIUS_MI, FRONTENDS, MessageSchema, PLATFORM_FEE_PCT,
  PostSchema, QuoteSchema, RecommendationSchema, ReviewSchema, SubscribeSchema, TAMPA, TrackSchema,
  accessFor, distanceMi, parsePoint, priceBooking,
  type Booking, type Meta, type Point, type ProfileCard, type ProfileFull, type ProfilePreview, type SearchResult,
  type TravelOffer, type ViewerSource, type PortfolioComment, type FeaturedOption, type Notification, type NotificationKind, NotificationsReadSchema,
  type FunnelRow, type Results, InviteSchema, type Availability, AvailabilitySchema,
  type Report, ReportSchema, ReportActionSchema, CategoryNewSchema, CategoryEditSchema,
  type Verification, type VerificationQueueItem, PhoneSchema, PhoneCodeSchema, SunbizSchema, VerifyDecisionSchema,
  DealEditSchema, RentalEditSchema, FeatureBuySchema, FEATURED_SLOTS_PER_CATEGORY, FEATURED_WEEK_CENTS,
  PaySchema, BankCheckSchema, BankSchema, ProblemSchema, ClockSchema, PayoutActionSchema, DisputeDecisionSchema, dollars,
  FeedbackInSchema, FeedbackUpdateSchema, type FeedbackNote,
  ClassNewSchema, NextLessonSchema, type LessonClass, type LessonClassMine, type LessonProgress,
  CANCEL_POLICIES, REFUND_FEE_ON_CLIENT_CANCEL, cancelPolicy, type CancelTerms, type Deal,
  type AdminMoney, type BookingMoney, type MoneyPage, type PaymentView, type PaymentsMode, type PayoutView, type PayoutsPage, type Plan,
} from '@tt/contract';
import {
  FakeProcessor, LESSON_CANCEL_HOURS, Money, MoneyError, FakeError, RELEASE_HOURS, TEST_BANK, TEST_CARDS, checkMoneyConfig,
  type CancelRule, type MethodInput, type MoneyNotice, type PaymentRec, type PayoutRec, type TestCardNumber,
} from '@tt/payments';
import type { z } from 'zod';
import { buildSeed } from './seed/people.ts';
import { nextId, type Account, type BookingRec, type ClassRec, type EventRow, type PostRec, type ProfileRec, type Store } from './store.ts';
import { MemoryTables, type Tables } from './db/tables.ts';
import { interpret } from './ai.ts';
import { FEEDBACK_PER_HOUR, MemoryFeedbackStore, feedbackMarkdown, type FeedbackStore } from './feedback.ts';

export interface Env {
  LOCAL_RADIUS_MI?: string;
  /** Which money world this server is in. The fake API runs the fake processor, so it refuses 'production'. */
  MONEY_ENV?: 'production' | 'preview' | 'development';
  /** Tester feedback's own SQLite database (a Durable Object). Tests pass a store instead. */
  FEEDBACK?: DurableObjectNamespace<import('./do.ts').FeedbackDO>;
  /** SHA-256 of the team key. When set, team accounts are entered only with the key, through a real session
   *  (a random token, kept hashed), never by naming the account. Unset in tests and local runs. */
  TEAM_KEY_SHA256?: string;
}

export interface AppOptions {
  /** Where feedback goes: a store (tests), or one picked from the Worker's bindings. */
  feedback?: FeedbackStore | ((env: Env) => FeedbackStore);
  /** The team's "reset the demo": the database host rebuilds everything. Not offered when absent. */
  onReset?: () => Promise<void> | void;
  /** Records kept in real tables (events, uploads…). Default: the store's own arrays. */
  tables?: Tables;
  /** Team → Health: database use today against the free plan's limits. Not offered when absent. */
  health?: () => unknown;
}

export function createApp(store: Store = buildSeed(), opts: AppOptions | FeedbackStore = {}) {
  const { feedback: feedbackStore = new MemoryFeedbackStore(), onReset, tables: given, health } = 'list' in opts ? { feedback: opts as FeedbackStore, onReset: undefined, tables: undefined, health: undefined } : opts;
  const s = store;
  const tables: Tables = given ?? new MemoryTables(s);
  /** Where feedback goes: a store given directly (tests), or the Durable Object bound to this Worker. */
  const fb = (c: Context<{ Bindings: Env }>): FeedbackStore => (typeof feedbackStore === 'function' ? feedbackStore(c.env) : feedbackStore);
  const app = new Hono<{ Bindings: Env }>();
  const radius = (c: Context<{ Bindings: Env }>) => Number(c.env?.LOCAL_RADIUS_MI ?? DEFAULT_RADIUS_MI) || DEFAULT_RADIUS_MI;

  // ---------- money (fake processor: test mode only) ----------
  const clock = () => Date.now() + (s.clockMs ?? 0);
  const fake = new FakeProcessor(clock);
  const money = new Money({
    payments: fake, payouts: fake, now: clock,
    onPlan: (accountId, plan, on) => { const a = s.accounts.get(accountId); if (a) { if (on) a.plans.add(plan as Plan['code']); else a.plans.delete(plan as Plan['code']); } },
    notify: (n) => moneyNotice(n),
  });
  s.money = money;
  s.fake = fake;
  let moneyChecked = false;
  app.use('/api/*', async (c, next) => {
    if (!moneyChecked) { checkMoneyConfig({ environment: c.env?.MONEY_ENV ?? 'development', provider: 'fake' }); moneyChecked = true; }
    await money.tick(fake.due());
    await next();
  });

  // ---------- who and where is the viewer ----------
  // A session cookie (tt_s) names an account through the session table. The prototype's own way, naming the account
  // in a cookie or header, still works for everyone else, but not for team accounts once a team key is set.
  const teamLocked = (c: Context<{ Bindings: Env }>) => !!c.env?.TEAM_KEY_SHA256;
  const teamKeyOk = async (c: Context<{ Bindings: Env }>, key: string | undefined | null) =>
    !!key && !!c.env?.TEAM_KEY_SHA256 && sameText(await sha256Hex(key), c.env.TEAM_KEY_SHA256);
  const viewers = new WeakMap<Request, Account | null>();
  const namedAccount = (c: Context): Account | null => {
    const id = c.req.header('x-demo-account') ?? getCookie(c, 'tt_demo');
    return (id && s.accounts.get(id)) || null;
  };
  app.use('/api/*', async (c, next) => {
    let a: Account | null = null;
    const token = getCookie(c, 'tt_s');
    if (token) a = s.accounts.get((await tables.sessions.find(await sha256Hex(token), new Date().toISOString())) ?? '') ?? null;
    if (!a) {
      a = namedAccount(c);
      if (a?.isAdmin && teamLocked(c) && !(await teamKeyOk(c, c.req.header('x-team-key')))) a = null;
    }
    viewers.set(c.req.raw, a);
    await next();
  });
  const viewerAccount = (c: Context): Account | null => (viewers.has(c.req.raw) ? viewers.get(c.req.raw)! : namedAccount(c));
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
  const viewerPoint = (c: Context): { point: Point; source: ViewerSource } => {
    const o = parsePoint(c.req.query('near'));
    if (o) return { point: o, source: 'override' };
    const d = parsePoint(c.req.header('x-viewer-point'));
    if (d) return { point: d, source: 'device' };
    const cf = (c.req.raw as unknown as { cf?: { latitude?: string; longitude?: string } }).cf;
    if (cf?.latitude && cf.longitude) return { point: { lat: Number(cf.latitude), lng: Number(cf.longitude) }, source: 'ip' };
    // Behind the app's database object, the Worker passes Cloudflare's guess along as a header.
    const fwd = parsePoint(c.req.header('x-cf-point'));
    if (fwd) return { point: fwd, source: 'ip' };
    const a = viewerAccount(c);
    if (a?.homePoint) return { point: a.homePoint, source: 'home' };
    return { point: TAMPA, source: 'default' };
  };
  const hasPassport = (a: Account | null) => !!a && (a.plans.has('passport') || a.plans.has('business'));
  const ownerHasPassport = (p: ProfileRec) => hasPassport(s.accounts.get(p.ownerAccountId) ?? null);
  const cityCenter = (id: string) => s.cities.find((x) => x.id === id)!.center;

  const accessOf = (c: Context<{ Bindings: Env }>, p: ProfileRec) => accessFor({
    viewer: viewerPoint(c).point, viewerHasPassport: hasPassport(viewerAccount(c)),
    profilePoint: p.point, profileTravelPoints: p.travel.willTravelCityIds.map(cityCenter),
    profileHasPassport: ownerHasPassport(p), radiusMi: radius(c),
  });

  // ---------- shaping ----------
  /** A category and every category under it, from this store's own tree (the team can edit it). */
  const descendants = (id: string): Set<string> => {
    const out = new Set([id]);
    for (let grew = true; grew;) { grew = false; for (const x of s.categories) if (x.parentId && out.has(x.parentId) && !out.has(x.id)) { out.add(x.id); grew = true; } }
    return out;
  };
  /** Today in Tampa (YYYY-MM-DD): dates on this site are Tampa days, so UTC's would roll over at 7 pm here. */
  const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
  /** A deal counts only between its start and end days (inclusive). */
  const dealLive = (d: Deal, day = today()) => d.startsOn <= day && (!d.endsOn || d.endsOn >= day);
  const liveDealsOf = (profileId: string) => s.deals.filter((x) => x.profileId === profileId && dealLive(x));
  const fmtDay = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
  const liveSlot = (f: { endsOn?: string }) => !f.endsOn || f.endsOn >= today();
  const servicesOf = (pid: string) => s.services.filter((x) => x.profileId === pid);
  const card = (c: Context<{ Bindings: Env }>, p: ProfileRec, opts: { lessons?: boolean } = {}): ProfileCard => {
    const svcs = servicesOf(p.id);
    const revs = s.reviews.filter((r) => r.profileId === p.id);
    // "From" is about what you came for: a $40 class seat isn't what a DJ's night costs, and the other way round.
    const forThis = svcs.filter((x) => (opts.lessons ? x.kind === 'lesson' : x.kind !== 'lesson'));
    const prices = (forThis.length ? forThis : svcs).map((x) => x.fromCents).filter((x) => x > 0);
    const { access, distanceMi: d } = accessOf(c, p);
    return {
      id: p.id, handle: p.handle, kind: p.kind, name: p.name, headline: p.headline, cityId: p.cityId, areaId: p.areaId,
      categoryIds: [...new Set(svcs.map((x) => x.categoryId))],
      fromCents: prices.length ? Math.min(...prices) : null,
      rating: revs.length ? Math.round((revs.reduce((a, r) => a + r.stars, 0) / revs.length) * 10) / 10 : null,
      reviewCount: revs.length, recommendationCount: s.recommendations.filter((r) => r.profileId === p.id).length,
      distanceMi: Math.round(d * 10) / 10, access, featured: s.featured.some((f) => f.profileId === p.id && liveSlot(f)),
      hasDeal: liveDealsOf(p.id).length > 0, verified: p.verified, avatarUrl: p.avatarUrl, seed: p.seed,
      teaches: svcs.some((x) => x.kind === 'lesson'),
    };
  };
  const byHandle = (h: string) => [...s.profiles.values()].find((p) => p.handle === h && p.status !== 'hidden');
  const visible = () => [...s.profiles.values()].filter((p) => p.status !== 'hidden');

  const bad = (c: Context, issues: unknown) => c.json({ error: 'invalid', issues }, 400);
  async function body<T extends z.ZodType>(c: Context, schema: T): Promise<z.infer<T> | Response> {
    let raw: unknown;
    try { raw = await c.req.json(); } catch { return bad(c, 'body must be JSON'); }
    const r = schema.safeParse(raw);
    return r.success ? r.data : bad(c, r.error.issues);
  }
  const needAccount = (c: Context) => viewerAccount(c) ?? null;

  // ---------- meta, places, categories ----------
  app.use('*', async (_c, next) => {
    // In a Worker the clock reads 1970 until the first request: anything seeded from "today" is set again here.
    if (s.startedAt < '2000') {
      s.startedAt = new Date().toISOString();
      for (const x of s.classes) if (x.seedInDays != null) x.date = new Date(Date.now() + x.seedInDays * 864e5).toISOString().slice(0, 10);
    }
    await next();
  });
  app.get('/api/meta', (c) => c.json({ radiusMi: radius(c), platformFeePct: PLATFORM_FEE_PCT, plans: s.plans, frontends: FRONTENDS } satisfies Meta));
  app.get('/api/categories', (c) => c.json(s.categories));
  app.get('/api/cities', (c) => c.json(s.cities));
  app.get('/api/areas', (c) => c.json(s.areas));
  app.get('/api/venues', (c) => c.json(s.venues));
  app.get('/api/me', (c) => {
    const a = viewerAccount(c);
    const v = viewerPoint(c);
    return c.json({
      account: a && { id: a.id, displayName: a.displayName, plans: [...a.plans], isAdmin: a.isAdmin, profiles: visible().filter((p) => p.ownerAccountId === a.id).map((p) => card(c, p)) },
      viewer: { ...v, radiusMi: radius(c), hasPassport: hasPassport(a) },
    });
  });

  // ---------- demo login ----------
  app.get('/api/demo/accounts', (c) => c.json([...s.accounts.values()].filter((a) => a.displayName.startsWith('Demo:') || visible().some((p) => p.ownerAccountId === a.id)).slice(0, 80).map((a) => ({
    id: a.id, displayName: a.displayName, plans: [...a.plans],
    profiles: visible().filter((p) => p.ownerAccountId === a.id).map((p) => p.handle),
  }))));
  const endSession = async (c: Context) => {
    const token = getCookie(c, 'tt_s');
    if (token) { await tables.sessions.remove(await sha256Hex(token)); setCookie(c, 'tt_s', '', { path: '/', maxAge: 0 }); }
  };
  app.post('/api/demo/login/:id', async (c) => {
    const a = s.accounts.get(c.req.param('id'));
    if (!a) return c.json({ error: 'not_found' }, 404);
    await endSession(c);
    if (a.isAdmin && teamLocked(c)) {
      // The team is entered with the key, into a real session; the account id alone never works.
      let key = c.req.header('x-team-key');
      if (!key) { try { key = ((await c.req.json()) as { key?: string })?.key; } catch { /* no body */ } }
      if (!key) return c.json({ error: 'team_key_required' }, 403);
      if (!(await teamKeyOk(c, key))) return c.json({ error: 'team_key_wrong' }, 403);
      const token = randomToken();
      const days = 30;
      await tables.sessions.create(await sha256Hex(token), a.id, new Date(Date.now() + days * 864e5).toISOString());
      setCookie(c, 'tt_demo', '', { path: '/', maxAge: 0 });
      setCookie(c, 'tt_s', token, { path: '/', sameSite: 'Lax', httpOnly: true, secure: true, maxAge: days * 86400 });
      return c.json({ ok: true, id: a.id });
    }
    setCookie(c, 'tt_demo', a.id, { path: '/', sameSite: 'Lax', httpOnly: true });
    return c.json({ ok: true, id: a.id });
  });
  // ---------- sign up and profiles ----------
  // Prototype sign-up: no password or email check yet; the cookie is the session, as with demo login.
  const slugify = (x: string) => x.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  const nearestCity = (pt: Point) => [...s.cities].sort((x, y) => distanceMi(x.center, pt) - distanceMi(y.center, pt))[0]!;
  const createProfile = (c: Context<{ Bindings: Env }>, a: Account, d: z.infer<typeof ProfileDraftSchema>) => {
    const cat = s.categories.find((x) => x.slug === d.categorySlug);
    if (!cat) return { error: 'category_not_found' as const };
    const area = d.areaSlug ? s.areas.find((x) => x.slug === d.areaSlug) : undefined;
    const point = area?.center ?? a.homePoint ?? viewerPoint(c).point;
    let handle = slugify(d.name) || 'profile';
    for (let i = 2; byHandle(handle); i++) handle = `${slugify(d.name)}-${i}`;
    const p: ProfileRec = {
      id: nextId(s, 'p'), handle, ownerAccountId: a.id, kind: d.kind, name: d.name, headline: d.headline, about: '',
      cityId: area?.cityId ?? nearestCity(point).id, areaId: area?.id ?? null, point, status: 'active', verified: false,
      travel: { freeRadiusMi: 20, feePerMiCents: 150, flatFeeCents: 0, willTravelCityIds: [], travelMode: 'client_covers', selfCoveredUpliftPct: 20 },
      seed: false, avatarUrl: null,
    };
    s.profiles.set(p.id, p);
    s.services.push({ id: nextId(s, 'svc'), profileId: p.id, categoryId: cat.id, title: cat.name, description: '', pricingMode: 'quote', fromCents: d.fromCents ?? 0, attributes: {}, packages: [] });
    return { profile: card(c, p) };
  };
  app.post('/api/signup', async (c) => {
    const b = await body(c, SignupSchema); if (b instanceof Response) return b;
    const v = viewerPoint(c).point;
    const a: Account = { id: nextId(s, 'acc'), displayName: b.displayName, email: b.email, homePoint: v, homeCityId: nearestCity(v).id, isAdmin: false, plans: new Set(), seed: false };
    s.accounts.set(a.id, a);
    const made = b.offer ? createProfile(c, a, b.offer) : null;
    if (made && 'error' in made) { s.accounts.delete(a.id); return c.json({ error: made.error }, 404); }
    await endSession(c);
    setCookie(c, 'tt_demo', a.id, { path: '/', sameSite: 'Lax', httpOnly: true });
    return c.json({ id: a.id, profile: made?.profile ?? null }, 201);
  });
  app.post('/api/me/profiles', async (c) => {
    const a = needAccount(c); if (!a) return c.json({ error: 'login_required' }, 401);
    const b = await body(c, ProfileDraftSchema); if (b instanceof Response) return b;
    const made = createProfile(c, a, b);
    return 'error' in made ? c.json({ error: made.error }, 404) : c.json(made.profile, 201);
  });

  // ---------- editing your own profiles ----------
  // Every route here checks the profile belongs to the signed-in account.
  const owned = (c: Context, handle: string): ProfileRec | Response => {
    const a = needAccount(c); if (!a) return c.json({ error: 'login_required' }, 401);
    const p = byHandle(handle); if (!p) return c.json({ error: 'not_found' }, 404);
    return p.ownerAccountId === a.id ? p : c.json({ error: 'not_your_profile' }, 403);
  };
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
      name: x.name, priceCents: x.priceCents, durationMin: x.durationMin, includes: x.includes,
      ...(lesson && x.lesson ? { lesson: { type: x.lesson.type, count: x.lesson.count, ...(x.lesson.type === 'group' ? { seats: x.lesson.seats } : {}) } } : {}),
    }));
    // "From" for lessons is the cheapest single lesson or seat, not a whole pack.
    const per = packages.map((x) => (x.lesson ? Math.round(x.priceCents / x.lesson.count) : x.priceCents));
    return {
      id, profileId: p.id, categoryId: cat.id, title: b.title, description: b.description, pricingMode: b.pricingMode,
      fromCents: per.length ? Math.min(...per) : b.fromCents, attributes, packages,
      ...(lesson ? { kind: 'lesson' as const, lesson: b.lesson! } : {}),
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
    if ([...s.bookings.values()].some((x) => x.serviceId === s.services[i]!.id && ['requested', 'quoted', 'accepted', 'confirmed'].includes(x.status))) return c.json({ error: 'open_bookings' }, 409);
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
    const [head, data] = b.dataUrl.split(',') as [string, string];
    const bin = atob(data);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const id = nextId(s, 'up');
    await tables.uploads.put({ id, accountId: a.id, mime: head.slice(5, head.indexOf(';')), bytes, at: new Date().toISOString() });
    return c.json({ url: `/api/uploads/${id}` }, 201);
  });
  app.get('/api/uploads/:id', async (c) => {
    const u = await tables.uploads.get(c.req.param('id')); if (!u) return c.json({ error: 'not_found' }, 404);
    return c.body(u.bytes, 200, { 'content-type': u.mime, 'cache-control': 'private, max-age=31536000, immutable', 'x-content-type-options': 'nosniff' });
  });

  app.post('/api/demo/logout', async (c) => { await endSession(c); setCookie(c, 'tt_demo', '', { path: '/', maxAge: 0 }); return c.json({ ok: true }); });

  // ---------- search ----------
  const runSearch = (c: Context<{ Bindings: Env }>, q: { text?: string; category?: string; maxPriceCents?: number; attrs?: Record<string, string>; areaSlug?: string; sort?: string; includePreview?: boolean; limit?: number; travelsTo?: string; around?: Point; availableOn?: string; verified?: boolean; hasDeal?: boolean; lessons?: boolean }) => {
    const catIds = q.category ? (() => { const cat = s.categories.find((x) => x.slug === q.category); return cat ? descendants(cat.id) : new Set<string>(['__none__']); })() : null;
    const text = q.text?.toLowerCase().trim();
    let list = visible().filter((p) => {
      // Looking for lessons: only their lesson services count (a DJ who teaches, in DJs, under the budget).
      const svcs = servicesOf(p.id).filter((x) => !q.lessons || x.kind === 'lesson');
      if (q.lessons && !svcs.length) return false;
      if (catIds && !svcs.some((x) => catIds.has(x.categoryId))) return false;
      if (q.availableOn && isBusy(p.id, q.availableOn)) return false;
      if (q.verified && !p.verified) return false;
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
    const max = Number(c.req.query('maxPrice'));
    return c.json(runSearch(c, {
      text: c.req.query('q'), category: c.req.query('category'), maxPriceCents: max > 0 ? max * 100 : undefined, attrs,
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
    const i = interpret(b.query, s);
    const around = i.cityId ? s.cities.find((x) => x.id === i.cityId)!.center : undefined;
    const must = { category: i.category, maxPriceCents: i.maxPriceCents, availableOn: i.date, verified: i.verified, hasDeal: i.hasDeal, sort: i.sort, around, includePreview: true, lessons: i.lessons };
    const r = runSearch(c, { ...must, text: i.leftover || undefined, attrs: i.attrs, areaSlug: i.area });
    // Nothing matched: drop the area and leftover words, then the details, so the person still sees something close.
    // The day, budget, category and city stay: showing busy or out-of-budget people would be wrong.
    const relaxed = r.results.length ? r
      : [runSearch(c, { ...must, attrs: i.attrs }), runSearch(c, must)].find((x) => x.results.length) ?? r;
    return c.json({ ...relaxed, interpreted: { category: i.category, maxPriceCents: i.maxPriceCents, attrs: i.attrs, area: i.area, date: i.date, sort: i.sort, verified: i.verified, hasDeal: i.hasDeal, cityId: i.cityId, lessons: i.lessons, text: i.summary } } satisfies SearchResult);
  });

  // ---------- profiles ----------
  const fullOf = (c: Context<{ Bindings: Env }>, p: ProfileRec): ProfileFull => ({
    ...card(c, p), about: p.about, services: servicesOf(p.id), travel: p.travel, portfolio: s.portfolio.filter((x) => x.profileId === p.id),
    // Owners see their ended and future deals too (to manage them); everyone else only the live ones.
    deals: viewerAccount(c)?.id === p.ownerAccountId ? s.deals.filter((x) => x.profileId === p.id) : liveDealsOf(p.id), rentals: s.rentals.filter((x) => x.profileId === p.id),
    hasPassport: ownerHasPassport(p), cancelPolicy: cancelPolicy(p.cancelPolicy).code,
    classes: s.classes.filter((x) => x.profileId === p.id && x.status === 'open' && x.date >= today()).sort((x, y) => (x.date + x.startTime).localeCompare(y.date + y.startTime)).map(classOut),
  });
  app.get('/api/profiles/:handle', (c) => {
    const p = byHandle(c.req.param('handle'));
    if (!p) return c.json({ error: 'not_found' }, 404);
    const base = card(c, p);
    // Owners always see their own profile in full, wherever they are.
    if (base.access === 'preview' && p.ownerAccountId !== viewerAccount(c)?.id) {
      return c.json({ ...base, access: 'preview', portfolio: s.portfolio.filter((x) => x.profileId === p.id).slice(0, 3), lockedReason: 'outside_radius' } satisfies ProfilePreview);
    }
    return c.json(fullOf(c, p));
  });
  app.get('/api/profiles/:handle/reviews', (c) => {
    const p = byHandle(c.req.param('handle')); if (!p) return c.json({ error: 'not_found' }, 404);
    return c.json({
      reviews: s.reviews.filter((r) => r.profileId === p.id).sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
      recommendations: s.recommendations.filter((r) => r.profileId === p.id),
    });
  });
  app.post('/api/profiles/:handle/recommendations', async (c) => {
    const a = needAccount(c); if (!a) return c.json({ error: 'login_required' }, 401);
    const p = byHandle(c.req.param('handle')); if (!p) return c.json({ error: 'not_found' }, 404);
    if (p.ownerAccountId === a.id) return c.json({ error: 'own_profile' }, 400);
    if (s.recommendations.some((r) => r.profileId === p.id && r.authorName === a.displayName)) return c.json({ error: 'already_recommended' }, 409);
    const b = await body(c, RecommendationSchema); if (b instanceof Response) return b;
    const rec = { id: nextId(s, 'rec'), profileId: p.id, authorName: a.displayName, authorHandle: null, body: b.body, venueId: b.venueId ?? null, createdAt: new Date().toISOString() };
    s.recommendations.push(rec);
    notify(p.ownerAccountId, a.id, 'recommendation', `${a.displayName} recommended ${p.name}`, `/p/${p.handle}`);
    return c.json(rec, 201);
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
  // Comments on work pieces.
  const commentOut = (c: Context, x: Store['comments'][number]): PortfolioComment => {
    const who = s.accounts.get(x.authorAccountId);
    const prof = [...s.profiles.values()].find((p) => p.ownerAccountId === x.authorAccountId && p.status !== 'hidden');
    return { id: x.id, itemId: x.itemId, body: x.body, at: x.at, authorName: prof?.name ?? who?.displayName ?? 'Someone', authorHandle: prof?.handle ?? null, mine: x.authorAccountId === viewerAccount(c)?.id };
  };
  app.get('/api/portfolio/:id/comments', (c) => {
    const it = s.portfolio.find((x) => x.id === c.req.param('id')); if (!it) return c.json({ error: 'not_found' }, 404);
    return c.json(s.comments.filter((x) => x.itemId === it.id).sort((a, b) => a.at.localeCompare(b.at)).map((x) => commentOut(c, x)));
  });
  app.post('/api/portfolio/:id/comments', async (c) => {
    const a = needAccount(c); if (!a) return c.json({ error: 'login_required' }, 401);
    const it = s.portfolio.find((x) => x.id === c.req.param('id')); if (!it) return c.json({ error: 'not_found' }, 404);
    const b = await body(c, MessageSchema); if (b instanceof Response) return b;
    if (b.body.length > 600) return bad(c, [{ path: ['body'], message: 'Keep comments under 600 characters.' }]);
    const x = { id: nextId(s, 'cmt'), itemId: it.id, authorAccountId: a.id, body: b.body.trim(), at: new Date().toISOString() };
    s.comments.push(x);
    it.commentCount++;
    { const owner = s.profiles.get(it.profileId)!; notify(owner.ownerAccountId, a.id, 'comment', `${a.displayName} commented on "${it.caption}": ${x.body.slice(0, 80)}`, `/p/${owner.handle}`); }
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

  // ---------- talent-side money features: own deals, rentals, featured spots ----------
  const dealTitle = (d: z.infer<typeof DealEditSchema>, svc?: Service) => {
    const what = svc ? ` on ${svc.title.toLowerCase()}` : '';
    if (d.kind === 'bundle') return `Book ${d.buy}, pay for ${d.pay}${what}`;
    if (d.kind === 'percent_off') return `${d.pct}% off${what}`;
    return `${d.pct}% off${what} for Passport and Business members`;
  };
  app.post('/api/me/profiles/:handle/deals', async (c) => {
    const p = owned(c, c.req.param('handle')); if (p instanceof Response) return p;
    const b = await body(c, DealEditSchema); if (b instanceof Response) return b;
    const svc = b.serviceId ? s.services.find((x) => x.id === b.serviceId && x.profileId === p.id) : undefined;
    if (b.serviceId && !svc) return c.json({ error: 'not_found' }, 404);
    if (b.kind === 'bundle' && svc && !svc.packages.length) return bad(c, [{ path: ['serviceId'], message: 'A bundle needs a service with packages.' }]);
    if (b.endsOn && b.endsOn < today()) return bad(c, [{ path: ['endsOn'], message: 'The end date has passed.' }]);
    if (s.deals.filter((x) => x.profileId === p.id).length >= 3) return c.json({ error: 'too_many' }, 409);
    s.deals.push({ id: nextId(s, 'deal'), profileId: p.id, serviceId: svc?.id ?? null, kind: b.kind, title: dealTitle(b, svc),
      terms: b.kind === 'bundle' ? { buy: b.buy, pay: b.pay } : { pct: b.pct }, startsOn: today(), endsOn: b.endsOn ?? null });
    return c.json(fullOf(c, p), 201);
  });
  const ownedThing = <T extends { id: string; profileId: string }>(c: Context, list: T[], id: string): { p: ProfileRec; x: T } | Response => {
    const a = needAccount(c); if (!a) return c.json({ error: 'login_required' }, 401);
    const x = list.find((y) => y.id === id); if (!x) return c.json({ error: 'not_found' }, 404);
    const p = s.profiles.get(x.profileId)!;
    return p.ownerAccountId === a.id ? { p, x } : c.json({ error: 'not_your_profile' }, 403);
  };
  app.delete('/api/me/deals/:id', (c) => {
    const o = ownedThing(c, s.deals, c.req.param('id')); if (o instanceof Response) return o;
    s.deals = s.deals.filter((x) => x !== o.x);
    return c.json(fullOf(c, o.p));
  });

  const rentalCats = new Set([...descendants('cat-rentals'), ...descendants('cat-decor')]);
  app.post('/api/me/profiles/:handle/rentals', async (c) => {
    const p = owned(c, c.req.param('handle')); if (p instanceof Response) return p;
    const b = await body(c, RentalEditSchema); if (b instanceof Response) return b;
    if (!rentalCats.has(b.categoryId)) return bad(c, [{ path: ['categoryId'], message: 'Pick a rental category.' }]);
    if (s.rentals.filter((x) => x.profileId === p.id).length >= 30) return c.json({ error: 'too_many' }, 409);
    s.rentals.push({ id: nextId(s, 'rent'), profileId: p.id, ...b });
    return c.json(fullOf(c, p), 201);
  });
  app.put('/api/me/rentals/:id', async (c) => {
    const o = ownedThing(c, s.rentals, c.req.param('id')); if (o instanceof Response) return o;
    const b = await body(c, RentalEditSchema); if (b instanceof Response) return b;
    if (!rentalCats.has(b.categoryId)) return bad(c, [{ path: ['categoryId'], message: 'Pick a rental category.' }]);
    Object.assign(o.x, b);
    return c.json(fullOf(c, o.p));
  });
  app.delete('/api/me/rentals/:id', (c) => {
    const o = ownedThing(c, s.rentals, c.req.param('id')); if (o instanceof Response) return o;
    const open = [...s.bookings.values()].some((bk) => !!bk.price?.lines.some((l) => l.kind === "rental" && l.refId === o.x.id) && !['completed', 'cancelled', 'declined'].includes(bk.status));
    if (open) return c.json({ error: 'open_bookings' }, 409);
    s.rentals = s.rentals.filter((x) => x !== o.x);
    return c.json(fullOf(c, o.p));
  });

  // Featured: up to FEATURED_SLOTS_PER_CATEGORY live spots per subcategory in the profile's home city.
  const featuredOptions = (p: ProfileRec): FeaturedOption[] => {
    const cats = [...new Set(servicesOf(p.id).map((x) => x.categoryId))];
    return cats.map((categoryId) => {
      const here = s.featured.filter((f) => f.categoryId === categoryId && f.cityId === p.cityId && liveSlot(f));
      const m = here.find((f) => f.profileId === p.id);
      const cat = s.categories.find((x) => x.id === categoryId); const parent = cat?.parentId ? s.categories.find((x) => x.id === cat.parentId) : undefined;
      return { categoryId, categoryName: cat ? (parent ? `${parent.name}: ${cat.name}` : cat.name) : categoryId, cityId: p.cityId,
        taken: here.length, slots: FEATURED_SLOTS_PER_CATEGORY, weekCents: FEATURED_WEEK_CENTS,
        mine: m ? { endsOn: m.endsOn ?? '', position: m.position } : null };
    });
  };
  app.get('/api/me/profiles/:handle/featured', (c) => {
    const p = owned(c, c.req.param('handle')); if (p instanceof Response) return p;
    return c.json(featuredOptions(p));
  });
  const featuredPending = new Map<string, { profileId: string; categoryId: string; weeks: number }>();
  /** Give a paid-for featured spot. If it filled up meanwhile, the payment goes back. */
  const applyFeatured = async (profileId: string, categoryId: string, weeks: number, paid: PaymentRec) => {
    const p = s.profiles.get(profileId)!;
    const opt = featuredOptions(p).find((o) => o.categoryId === categoryId);
    const add = (from: string) => { const d = new Date(`${from}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + 7 * weeks); return d.toISOString().slice(0, 10); };
    const mine = s.featured.find((f) => f.profileId === p.id && f.categoryId === categoryId && f.cityId === p.cityId && liveSlot(f));
    if (mine) mine.endsOn = add(mine.endsOn ?? today());
    else if (!opt || opt.taken >= opt.slots) { await money.refund(paid.id, money.remaining(paid), 'featured spot was taken meanwhile'); }
    else {
      const used = new Set(s.featured.filter((f) => f.categoryId === categoryId && f.cityId === p.cityId && liveSlot(f)).map((f) => f.position));
      let position = 1; while (used.has(position)) position++;
      s.featured.push({ profileId: p.id, categoryId, cityId: p.cityId, position, endsOn: add(today()) });
    }
    return featuredOptions(p);
  };
  app.post('/api/me/profiles/:handle/featured', async (c) => {
    const p = owned(c, c.req.param('handle')); if (p instanceof Response) return p;
    const b = await body(c, FeatureBuySchema); if (b instanceof Response) return b;
    const opt = featuredOptions(p).find((o) => o.categoryId === b.categoryId);
    if (!opt) return bad(c, [{ path: ['categoryId'], message: 'You can only feature a category you offer.' }]);
    if (!opt.mine && opt.taken >= opt.slots) return c.json({ error: 'featured_full' }, 409);
    const method = methodOf(b); if (method instanceof Response) return method;
    const a = viewerAccount(c)!;
    let rec: PaymentRec;
    try {
      rec = await money.charge({ purpose: 'featured', refId: nextId(s, 'fe'), payerId: a.id, method, revenueAccount: 'revenue:featured',
        split: { talentCents: 0, revenueCents: FEATURED_WEEK_CENTS * b.weeks, tripCents: 0 },
        description: `Featured in ${opt.categoryName}, ${b.weeks} week${b.weeks > 1 ? 's' : ''}` });
    } catch (e) { return moneyFail(c, e); }
    if (rec.status === 'needs_bank_check') featuredPending.set(rec.id, { profileId: p.id, categoryId: b.categoryId, weeks: b.weeks });
    const options = rec.status === 'paid' ? await applyFeatured(p.id, b.categoryId, b.weeks, rec) : featuredOptions(p);
    return paymentResult(c, rec, { options, chargedCents: rec.status === 'paid' ? rec.amountCents : 0 });
  });
  app.delete('/api/me/profiles/:handle/featured/:categoryId', (c) => {
    const p = owned(c, c.req.param('handle')); if (p instanceof Response) return p;
    s.featured = s.featured.filter((f) => !(f.profileId === p.id && f.categoryId === c.req.param('categoryId')));
    return c.json(featuredOptions(p));
  });

  // ---------- availability ----------
  // A lesson takes an hour, not the day: lessons and classes don't block a day for other work.
  const bookedDates = (pid: string) => new Set([...s.bookings.values()].filter((b) => b.providerProfileId === pid && b.kind !== 'lesson' && ['accepted', 'confirmed'].includes(b.status)).map((b) => b.eventDate));
  const manualDates = (pid: string) => new Set(s.busy.filter((x) => x.profileId === pid).map((x) => x.date));
  const isBusy = (pid: string, d: string) => manualDates(pid).has(d) || bookedDates(pid).has(d);
  const availabilityOf = (p: ProfileRec, owner: boolean): Availability => {
    const from = today();
    const manual = [...manualDates(p.id)].filter((d) => d >= from).sort();
    const booked = [...bookedDates(p.id)].filter((d) => d >= from).sort();
    const busy = [...new Set([...manual, ...booked])].sort();
    return owner ? { busy, manual, booked } : { busy };
  };
  app.get('/api/profiles/:handle/availability', (c) => {
    const p = byHandle(c.req.param('handle')); if (!p) return c.json({ error: 'not_found' }, 404);
    return c.json(availabilityOf(p, p.ownerAccountId === viewerAccount(c)?.id));
  });
  app.put('/api/me/profiles/:handle/availability', async (c) => {
    const p = owned(c, c.req.param('handle')); if (p instanceof Response) return p;
    const b = await body(c, AvailabilitySchema); if (b instanceof Response) return b;
    const from = today();
    s.busy = s.busy.filter((x) => x.profileId !== p.id || x.date < from); // past days stay as they were
    for (const d of new Set(b.busy)) if (d >= from) s.busy.push({ profileId: p.id, date: d });
    return c.json(availabilityOf(p, true));
  });

  // ---------- reports and the team's tools ----------
  app.post('/api/profiles/:handle/report', async (c) => {
    const a = needAccount(c); if (!a) return c.json({ error: 'login_required' }, 401);
    const p = byHandle(c.req.param('handle')); if (!p) return c.json({ error: 'not_found' }, 404);
    if (p.ownerAccountId === a.id) return c.json({ error: 'own_profile' }, 400);
    const b = await body(c, ReportSchema); if (b instanceof Response) return b;
    if (s.reports.some((r) => r.profileId === p.id && r.reporterAccountId === a.id && r.status === 'open')) return c.json({ error: 'already_reported' }, 409);
    s.reports.push({ id: nextId(s, 'rpt'), profileId: p.id, reporterAccountId: a.id, reason: b.reason, note: b.note, at: new Date().toISOString(), status: 'open' });
    // Three people reporting the same profile hides it until the team looks.
    const people = new Set(s.reports.filter((r) => r.profileId === p.id && r.status === 'open').map((r) => r.reporterAccountId));
    if (people.size >= 3 && p.status !== 'hidden') { p.status = 'hidden'; notify(p.ownerAccountId, null, 'review', `${p.name} is hidden while the team looks at reports about it. You'll hear back.`, `/me`); }
    return c.json({ ok: true }, 201);
  });
  const reportOut = (r: Store['reports'][number]): Report => {
    const p = s.profiles.get(r.profileId)!;
    return { id: r.id, profileHandle: p.handle, profileName: p.name, reason: r.reason, note: r.note, reporterName: s.accounts.get(r.reporterAccountId)?.displayName ?? 'Someone',
      at: r.at, status: r.status, openOnProfile: new Set(s.reports.filter((x) => x.profileId === p.id && x.status === 'open').map((x) => x.reporterAccountId)).size, profileHidden: p.status === 'hidden' };
  };
  app.get('/api/admin/reports', (c) => {
    const a = needAdmin(c); if (a instanceof Response) return a;
    return c.json([...s.reports].sort((x, y) => (x.status === 'open' ? 0 : 1) - (y.status === 'open' ? 0 : 1) || y.at.localeCompare(x.at)).map(reportOut));
  });
  app.post('/api/admin/reports/:id', async (c) => {
    const a = needAdmin(c); if (a instanceof Response) return a;
    const r = s.reports.find((x) => x.id === c.req.param('id')); if (!r) return c.json({ error: 'not_found' }, 404);
    const b = await body(c, ReportActionSchema); if (b instanceof Response) return b;
    const p = s.profiles.get(r.profileId)!;
    // One decision settles every open report on the profile.
    for (const x of s.reports) if (x.profileId === p.id && x.status === 'open') x.status = b.action === 'hide' ? 'hidden' : 'dismissed';
    if (b.action === 'hide' && p.status !== 'hidden') { p.status = 'hidden'; notify(p.ownerAccountId, null, 'review', `${p.name} was hidden for going against the profile guidelines. Reply to the team to ask for a review.`, '/me'); }
    if (b.action === 'dismiss' && p.status === 'hidden') { p.status = 'active'; notify(p.ownerAccountId, null, 'review', `${p.name} is visible again. The team looked and it's fine.`, `/p/${p.handle}`); }
    return c.json(reportOut(r));
  });
  app.post('/api/admin/profiles/:handle/unhide', (c) => {
    const a = needAdmin(c); if (a instanceof Response) return a;
    const p = [...s.profiles.values()].find((x) => x.handle === c.req.param('handle')); if (!p) return c.json({ error: 'not_found' }, 404);
    p.status = 'active';
    return c.json({ ok: true });
  });
  app.post('/api/admin/categories', async (c) => {
    const a = needAdmin(c); if (a instanceof Response) return a;
    const b = await body(c, CategoryNewSchema); if (b instanceof Response) return b;
    const parent = b.parentId ? s.categories.find((x) => x.id === b.parentId) : null;
    if (b.parentId && !parent) return c.json({ error: 'not_found' }, 404);
    if (!parent && !b.group) return bad(c, [{ path: ['group'], message: 'A top category needs a group.' }]);
    let slug = slugify(b.name);
    if (parent && s.categories.some((x) => x.slug === slug)) slug = `${slugify(b.name)}-${parent.slug}`;
    if (!slug || s.categories.some((x) => x.slug === slug)) return c.json({ error: 'already_exists' }, 409);
    const sibs = s.categories.filter((x) => x.parentId === (parent?.id ?? null));
    const cat = { id: `cat-${slug}`, parentId: parent?.id ?? null, slug, name: b.name, group: parent?.group ?? b.group!, sort: Math.max(0, ...sibs.map((x) => x.sort)) + 1, attributes: [], active: true };
    s.categories.push(cat);
    return c.json(cat, 201);
  });
  app.patch('/api/admin/categories/:id', async (c) => {
    const a = needAdmin(c); if (a instanceof Response) return a;
    const cat = s.categories.find((x) => x.id === c.req.param('id')); if (!cat) return c.json({ error: 'not_found' }, 404);
    const b = await body(c, CategoryEditSchema); if (b instanceof Response) return b;
    if (b.name) cat.name = b.name;
    if (b.sort !== undefined) cat.sort = b.sort;
    if (b.active !== undefined) for (const id of descendants(cat.id)) { const x = s.categories.find((y) => y.id === id)!; x.active = b.active; } // a whole branch at once
    return c.json(cat);
  });

  // ---------- verification ----------
  const verRec = (p: ProfileRec) => {
    let v = s.verifications.get(p.id);
    if (!v) {
      // Seeded profiles that already show the badge count as checked.
      v = { profileId: p.id, phone: null, phoneCode: null, phoneConfirmed: p.verified, idChecked: p.verified && p.kind === 'person', sunbiz: null, businessChecked: p.verified && p.kind === 'business', status: p.verified ? 'verified' : 'none', note: null, submittedAt: null };
      s.verifications.set(p.id, v);
    }
    return v;
  };
  const verOut = (v: ReturnType<typeof verRec>): Verification => ({
    status: v.status, phoneConfirmed: v.phoneConfirmed, idChecked: v.idChecked, businessChecked: v.businessChecked,
    phoneLast4: v.phone ? v.phone.slice(-4) : null, sunbizNumber: v.sunbiz, note: v.note, submittedAt: v.submittedAt,
  });
  const vpath = '/api/me/profiles/:handle/verification';
  app.get(vpath, (c) => { const p = owned(c, c.req.param('handle')); if (p instanceof Response) return p; return c.json(verOut(verRec(p))); });
  app.post(`${vpath}/phone`, async (c) => {
    const p = owned(c, c.req.param('handle')); if (p instanceof Response) return p;
    const b = await body(c, PhoneSchema); if (b instanceof Response) return b;
    const v = verRec(p);
    v.phone = b.phone.replace(/\D/g, '').slice(-10); v.phoneConfirmed = false;
    v.phoneCode = String(100000 + (Number(v.phone.slice(-6)) * 7919) % 900000); // the real backend texts a random code
    return c.json({ ...verOut(v), demoCode: v.phoneCode });
  });
  app.post(`${vpath}/phone/confirm`, async (c) => {
    const p = owned(c, c.req.param('handle')); if (p instanceof Response) return p;
    const b = await body(c, PhoneCodeSchema); if (b instanceof Response) return b;
    const v = verRec(p);
    if (!v.phoneCode || b.code !== v.phoneCode) return c.json({ error: 'wrong_code' }, 400);
    v.phoneConfirmed = true; v.phoneCode = null;
    return c.json(verOut(v));
  });
  app.post(`${vpath}/id`, (c) => {
    const p = owned(c, c.req.param('handle')); if (p instanceof Response) return p;
    if (p.kind !== 'person') return c.json({ error: 'not_for_business' }, 400);
    const v = verRec(p); v.idChecked = true; // prototype: Stripe Identity's ID + selfie check is simulated as passed
    return c.json({ ...verOut(v), simulated: true });
  });
  app.post(`${vpath}/business`, async (c) => {
    const p = owned(c, c.req.param('handle')); if (p instanceof Response) return p;
    if (p.kind !== 'business') return c.json({ error: 'not_for_person' }, 400);
    const b = await body(c, SunbizSchema); if (b instanceof Response) return b;
    const v = verRec(p); v.sunbiz = b.number.toUpperCase(); v.businessChecked = false; // the team looks it up on Sunbiz
    return c.json(verOut(v));
  });
  app.post(`${vpath}/submit`, (c) => {
    const p = owned(c, c.req.param('handle')); if (p instanceof Response) return p;
    const v = verRec(p);
    const ready = v.phoneConfirmed && (p.kind === 'person' ? v.idChecked : !!v.sunbiz);
    if (!ready) return c.json({ error: 'steps_missing' }, 409);
    if (v.status === 'verified') return c.json(verOut(v));
    v.status = 'pending'; v.submittedAt = new Date().toISOString(); v.note = null;
    return c.json(verOut(v));
  });
  app.get('/api/admin/verifications', (c) => {
    const a = needAdmin(c); if (a instanceof Response) return a;
    const items: VerificationQueueItem[] = [...s.verifications.values()].filter((v) => v.status === 'pending').map((v) => {
      const p = s.profiles.get(v.profileId)!;
      return { ...verOut(v), profile: { handle: p.handle, name: p.name, kind: p.kind, headline: p.headline } };
    });
    return c.json(items);
  });
  app.post('/api/admin/verifications/:handle', async (c) => {
    const a = needAdmin(c); if (a instanceof Response) return a;
    const p = [...s.profiles.values()].find((x) => x.handle === c.req.param('handle')); if (!p) return c.json({ error: 'not_found' }, 404);
    const b = await body(c, VerifyDecisionSchema); if (b instanceof Response) return b;
    const v = verRec(p);
    if (v.status !== 'pending') return c.json({ error: 'bad_state' }, 409);
    if (b.action === 'approve') {
      v.status = 'verified'; if (p.kind === 'business') v.businessChecked = true; p.verified = true;
      notify(p.ownerAccountId, null, 'review', `${p.name} is verified. The badge now shows on your profile and in search.`, `/p/${p.handle}`);
    } else {
      v.status = 'rejected'; v.note = b.note ?? null;
      notify(p.ownerAccountId, null, 'review', `${p.name} couldn't be verified yet${b.note ? `: ${b.note}` : ''}. You can fix it and send it again.`, `/edit/${p.handle}?tab=verify`);
    }
    return c.json(verOut(v));
  });

  // ---------- notifications ----------
  app.get('/api/notifications', async (c) => {
    const a = needAccount(c); if (!a) return c.json({ error: 'login_required' }, 401);
    const mine = await tables.notes.forAccount(a.id, 50);
    const items: Notification[] = mine.items.map((n) => ({ id: n.id, kind: n.kind, text: n.text, link: n.link, at: n.at, read: n.read }));
    return c.json({ unread: mine.unread, items });
  });
  app.post('/api/notifications/read', async (c) => {
    const a = needAccount(c); if (!a) return c.json({ error: 'login_required' }, 401);
    const b = await body(c, NotificationsReadSchema); if (b instanceof Response) return b;
    return c.json({ unread: await tables.notes.markRead(a.id, b.ids ?? null) });
  });

  app.get('/api/work', (c) => {
    const cat = c.req.query('category'); const ids = cat ? descendants(`cat-${cat}`) : null;
    const limit = Math.min(Number(c.req.query('limit')) || 48, 120);
    const out = s.portfolio.filter((x) => x.mediaUrl).map((item) => ({ item, p: s.profiles.get(item.profileId)! }))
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
    const work = s.portfolio.filter((x) => x.venueId === v.id).map((item) => ({ item, profile: card(c, s.profiles.get(item.profileId)!) }))
      .filter((x) => s.profiles.get(x.profile.id)!.status !== 'hidden');
    // One recommendation per person and never the same words twice, newest first.
    const recs = s.recommendations.filter((r) => r.venueId === v.id && s.profiles.get(r.profileId)!.status !== 'hidden')
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt)).map((r) => ({ rec: r, profile: card(c, s.profiles.get(r.profileId)!) }))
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

  // ---------- pricing and bookings ----------
  const tripFor = (p: ProfileRec, eventPoint: Point): TravelOffer | null => {
    const d = distanceMi(p.point, eventPoint);
    if (d < 150) return null; // drive, not fly
    const flight = Math.round(120 + d * 0.12) * 100;
    const dest = [...s.cities].sort((a, b) => distanceMi(a.center, eventPoint) - distanceMi(b.center, eventPoint))[0]!;
    return { originCityId: p.cityId, destCityId: dest.id, flightCents: flight, hotelCents: 16000, nights: 1, provider: 'concourse', cutCents: 0 };
  };

  const priceFor = (c: Context<{ Bindings: Env }>, b: z.infer<typeof BookingRequestSchema>, requester: Account | null) => {
    const p = byHandle(b.providerHandle);
    if (!p) return { error: 'provider_not_found' as const };
    if (accessOf(c, p).access !== 'local') return { error: 'outside_radius' as const };
    const svc = s.services.find((x) => x.id === b.serviceId && x.profileId === p.id);
    if (!svc) return { error: 'service_not_found' as const };
    const cls = b.classId ? s.classes.find((x) => x.id === b.classId && x.profileId === p.id && x.serviceId === svc.id) : undefined;
    if (b.classId && (!cls || cls.status !== 'open' || cls.date < today())) return { error: 'class_not_found' as const };
    const pkg = cls ? svc.packages.find((x) => x.id === cls.packageId) : b.packageId ? svc.packages.find((x) => x.id === b.packageId) : undefined;
    if ((b.packageId || cls) && !pkg) return { error: 'package_not_found' as const };
    // Group classes are booked as a seat in a dated class, never as an open request.
    if (pkg?.lesson?.type === 'group' && !cls) return { error: 'class_required' as const };
    const lesson = svc.kind === 'lesson';
    const venue = b.venueId ? s.venues.find((v) => v.id === b.venueId) : undefined;
    const eventPoint = b.eventPoint ?? (venue ? (s.areas.find((a) => a.id === venue.areaId)?.center ?? cityCenter(venue.cityId)) : viewerPoint(c).point);
    const dist = distanceMi(p.point, eventPoint);
    // Lessons have no travel fee, gear or trip: where they happen is in the lesson's own terms.
    const choice = lesson ? 'none' : b.travelChoice ?? (dist > p.travel.freeRadiusMi ? p.travel.travelMode : 'none');
    const rentals = (lesson ? [] : b.rentalItemIds ?? []).map((id) => s.rentals.find((r) => r.id === id)).filter((r) => !!r).map((item) => ({ item, days: b.rentalDays ?? 1 }));
    const deal = b.dealId ? s.deals.find((d) => d.id === b.dealId && d.profileId === p.id) : undefined;
    // A deal that has ended, hasn't started, or belongs to another service is refused, not silently dropped.
    if (b.dealId && (!deal || !dealLive(deal) || (deal.serviceId && deal.serviceId !== svc.id))) return { error: 'deal_unavailable' as const };
    const trip = !lesson && b.bookTrip && choice === 'client_covers' ? tripFor(p, eventPoint) : null;
    // A pack is one lesson booking; only class seats can be more than one (bringing a friend).
    const quantity = lesson && !cls ? 1 : b.quantity;
    const price = pkg ? priceBooking({
      pkg, quantity, travel: { policy: p.travel, distanceMi: dist, choice }, rentals, deal,
      requesterIsMember: hasPassport(requester), trip: trip ?? undefined,
    }) : null;
    return { p, svc, pkg, price, trip, choice, dist, cls, lesson, quantity: quantity ?? 1 };
  };

  app.post('/api/bookings/preview', async (c) => {
    const b = await body(c, BookingRequestSchema); if (b instanceof Response) return b;
    const r = priceFor(c, b, viewerAccount(c));
    if ('error' in r) return c.json({ error: r.error }, r.error === 'outside_radius' ? 403 : r.error === 'class_required' || r.error === 'deal_unavailable' ? 400 : 404);
    const left = r.cls ? seatsLeft(r.cls) : null;
    const me = viewerAccount(c);
    return c.json({ price: r.price, travelChoice: r.choice, distanceMi: Math.round(r.dist), trip: r.trip, requestKind: r.pkg ? 'package' : 'quote', dateBusy: r.cls ? false : isBusy(r.p.id, b.eventDate), seatsLeft: left,
      inClass: r.cls && me ? [...s.bookings.values()].find((x) => x.classId === r.cls!.id && x.requesterAccountId === me.id && ['accepted', 'confirmed'].includes(x.status))?.id ?? null : null });
  });

  /** A profile's cancellation terms as they stand now. */
  const termsOf = (p: ProfileRec): CancelTerms => { const x = cancelPolicy(p.cancelPolicy); return { code: x.code, fullRefundDays: x.fullRefundDays, lateKeepPct: x.lateKeepPct }; };
  /** The rule a paid gig is settled by: the terms it was paid under (older bookings: the pro's current preset). */
  const ruleOf = (b: BookingRec): CancelRule => { const t = b.cancelTerms ?? termsOf(s.profiles.get(b.providerProfileId)!); return { fullRefundDays: t.fullRefundDays, lateKeepPct: t.lateKeepPct, refundFee: REFUND_FEE_ON_CLIENT_CANCEL }; };
  const bookingOut = (b: BookingRec): Booking => {
    const { requesterAccountId, quantity: _q, seed: _s, trip: _t, ...rest } = b;
    const p = s.profiles.get(b.providerProfileId)!;
    const svc = s.services.find((x) => x.id === b.serviceId);
    return {
      ...rest, requesterName: s.accounts.get(requesterAccountId)?.displayName ?? 'Someone',
      providerName: p.name, providerHandle: p.handle, serviceTitle: svc?.title ?? '',
      packageName: svc?.packages.find((x) => x.id === b.packageId)?.name ?? null,
      kind: svc?.kind ?? 'gig', lessons: b.lessons ?? null, classId: b.classId ?? null,
      cancelTerms: svc?.kind === 'lesson' ? null : (b.cancelTerms ?? termsOf(p)),
    };
  };
  const payView = (p: PaymentRec): PaymentView => ({
    id: p.id, purpose: p.purpose, description: p.description, status: p.status, amountCents: p.amountCents,
    refundedCents: p.refunded.talentCents + p.refunded.revenueCents + p.refunded.tripCents,
    card: p.card, failure: p.failure, createdAt: p.createdAt, livemode: p.livemode,
  });
  const payoutView = (po: PayoutRec): PayoutView => ({ id: po.id, bookingId: po.bookingId, amountCents: po.amountCents, label: po.label, status: po.status, releaseAt: po.releaseAt, paidAt: po.paidAt, holdReason: po.holdReason, reversedCents: po.reversedCents });
  const bookingMoney = (b: BookingRec, role: 'requester' | 'provider'): BookingMoney | null => {
    const p = money.paymentFor('booking', b.id); const po = money.payoutFor(b.id);
    if (!p && !po) return null;
    // The talent sees the amounts, never the client's card.
    const pv = p ? (role === 'requester' ? payView(p) : { ...payView(p), card: null }) : null;
    const parts = money.payoutsFor(b.id);
    // Until the teacher is paid for a lesson, the student can say it went wrong (gigs: once it's done).
    const reportable = parts.some((x) => x.status === 'scheduled') && (b.status === 'completed' || (!!b.lessons && b.status === 'confirmed'));
    return { payment: pv, payout: po ? payoutView(po) : null, payouts: parts.map(payoutView), canReportProblem: role === 'requester' && reportable };
  };
  const bookingFor = (b: BookingRec, role: 'requester' | 'provider'): Booking & { role: string } => ({ ...bookingOut(b), money: bookingMoney(b, role), role });
  /** Tell an account something happened; never tell people about their own actions. */
  const notify = (accountId: string | null | undefined, actor: string | null, kind: NotificationKind, text: string, link: string) => {
    if (!accountId || accountId === actor) return;
    void tables.notes.add({ id: nextId(s, 'nt'), accountId, kind, text, link, at: new Date().toISOString(), read: false });
  };
  const sysMsg = (threadId: string, body: string) => void tables.messages.add({ id: nextId(s, 'msg'), threadId, authorAccountId: null, body, kind: 'system', at: new Date().toISOString() });

  app.post('/api/bookings', async (c) => {
    const a = needAccount(c); if (!a) return c.json({ error: 'login_required' }, 401);
    const b = await body(c, BookingRequestSchema); if (b instanceof Response) return b;
    const r = priceFor(c, b, a);
    if ('error' in r) return c.json({ error: r.error }, r.error === 'outside_radius' ? 403 : r.error === 'class_required' || r.error === 'deal_unavailable' ? 400 : 404);
    if (r.p.ownerAccountId === a.id) return c.json({ error: 'own_profile' }, 400);
    if (r.cls) {
      if (activeSeat(r.cls.id, a.id)) return c.json({ error: 'already_in_class' }, 409);
      if (seatsLeft(r.cls) < r.quantity) return c.json({ error: 'class_full' }, 409);
    } else if (isBusy(r.p.id, b.eventDate)) return c.json({ error: 'date_busy' }, 409);
    if (!r.pkg && r.svc.pricingMode === 'packages') return c.json({ error: 'package_required' }, 400);
    if (r.pkg && r.svc.pricingMode === 'quote') return c.json({ error: 'quote_only' }, 400);
    const id = nextId(s, 'bk');
    const existing = [...s.threads.values()].find((t) => t.profileId === r.p.id && t.participantIds.includes(a.id) && !t.bookingId);
    const thread = existing ?? { id: nextId(s, 'th'), profileId: r.p.id, participantIds: [a.id, r.p.ownerAccountId], bookingId: null };
    thread.bookingId = id;
    s.threads.set(thread.id, thread);
    const day = r.cls ? r.cls.date : b.eventDate;
    const start = r.cls ? r.cls.startTime : b.startTime ?? null;
    const lessons: LessonProgress | null = r.lesson && r.pkg?.lesson ? { total: r.pkg.lesson.count, done: 0, next: { date: day, startTime: start } } : null;
    const rec: BookingRec = {
      // A class seat needs no accept: the class is already set, so it goes straight to paying.
      id, status: r.cls ? 'accepted' : 'requested', requesterAccountId: a.id, providerProfileId: r.p.id, serviceId: r.svc.id, packageId: r.pkg?.id ?? null,
      requestKind: r.pkg ? 'package' : 'quote', quantity: r.quantity, eventDate: day, startTime: start, hours: b.hours ?? null,
      venueId: r.lesson ? null : b.venueId ?? null, address: r.cls ? r.cls.place : b.address ?? null, notes: b.notes ?? null, price: r.price, threadId: thread.id,
      createdAt: new Date().toISOString(), seed: false, trip: r.trip,
      ...(r.lesson ? { kind: 'lesson' as const, lessons, classId: r.cls?.id ?? null } : {}),
    };
    s.bookings.set(id, rec);
    if (r.cls) {
      sysMsg(thread.id, `Seat${r.quantity > 1 ? `s (${r.quantity})` : ''} in ${r.pkg!.name} on ${fmtDay(day)}. Pay to hold ${r.quantity > 1 ? 'them' : 'it'}.`);
    } else {
      sysMsg(thread.id, r.pkg ? `${r.lesson ? 'Lesson' : 'Booking'} requested: ${r.pkg.name}, ${r.lesson ? 'starting ' : ''}${fmtDay(b.eventDate)}` : `Quote requested for ${fmtDay(b.eventDate)}`);
      notify(r.p.ownerAccountId, a.id, 'booking', r.pkg ? `${a.displayName} asked to book ${r.pkg.name} on ${fmtDay(b.eventDate)}` : `${a.displayName} asked ${r.p.name} for a quote for ${fmtDay(b.eventDate)}`, `/bookings/${id}`);
    }
    if (b.notes) void tables.messages.add({ id: nextId(s, 'msg'), threadId: thread.id, authorAccountId: a.id, body: b.notes, kind: 'text', at: new Date().toISOString() });
    return c.json(bookingOut(rec), 201);
  });

  const myBooking = (c: Context, id: string) => {
    const a = viewerAccount(c); const b = s.bookings.get(id);
    if (!a || !b) return null;
    const provider = s.profiles.get(b.providerProfileId)!;
    const role = b.requesterAccountId === a.id ? 'requester' : provider.ownerAccountId === a.id ? 'provider' : null;
    return role ? { a, b, role } as const : null;
  };
  app.get('/api/bookings', (c) => {
    const a = needAccount(c); if (!a) return c.json({ error: 'login_required' }, 401);
    const mine = [...s.bookings.values()].filter((b) => b.requesterAccountId === a.id || s.profiles.get(b.providerProfileId)?.ownerAccountId === a.id);
    return c.json(mine.sort((x, y) => y.createdAt.localeCompare(x.createdAt)).map((b) => bookingFor(b, b.requesterAccountId === a.id ? 'requester' : 'provider')));
  });
  app.get('/api/bookings/:id', (c) => { const m = myBooking(c, c.req.param('id') ?? ''); return m ? c.json(bookingFor(m.b, m.role)) : c.json({ error: 'not_found' }, 404); });

  const transition = (from: BookingRec['status'][], to: BookingRec['status'], who: 'requester' | 'provider', note: string) => (c: Context) => {
    const m = myBooking(c, c.req.param('id') ?? '');
    if (!m) return c.json({ error: 'not_found' }, 404);
    if (m.role !== who) return c.json({ error: 'not_allowed' }, 403);
    if (!from.includes(m.b.status)) return c.json({ error: 'bad_state', status: m.b.status }, 409);
    if (to === 'accepted' && !m.b.price) return c.json({ error: 'needs_quote' }, 409);
    m.b.status = to;
    sysMsg(m.b.threadId, note);
    const prov = s.profiles.get(m.b.providerProfileId)!;
    const other = who === 'provider' ? m.b.requesterAccountId : prov.ownerAccountId;
    const by = who === 'provider' ? prov.name : m.a.displayName;
    const what: Record<string, string> = {
      accepted: `${by} accepted your booking for ${fmtDay(m.b.eventDate)}. Pay to lock the date.`,
      declined: `${by} can't take your booking for ${fmtDay(m.b.eventDate)}`,
      confirmed: `${by} confirmed the booking for ${fmtDay(m.b.eventDate)}`,
      completed: `${by} marked the booking done. They're paid in ${RELEASE_HOURS} hours unless you report a problem. How did it go?`,
      cancelled: `${by} cancelled the booking for ${fmtDay(m.b.eventDate)}`,
    };
    notify(other, m.a.id, 'booking', what[to] ?? note, `/bookings/${m.b.id}`);
    return c.json(bookingFor(m.b, m.role));
  };
  app.post('/api/bookings/:id/accept', transition(['requested'], 'accepted', 'provider', 'Booking accepted'));
  const declineStep = transition(['requested', 'quoted'], 'declined', 'provider', 'Booking declined');
  app.post('/api/bookings/:id/decline', async (c) => {
    const res = await declineStep(c);
    const j = await c.req.json().catch(() => ({})) as { markBusy?: boolean };
    const bk = s.bookings.get(c.req.param('id'));
    if (res.status === 200 && j.markBusy && bk && !s.busy.some((x) => x.profileId === bk.providerProfileId && x.date === bk.eventDate)) s.busy.push({ profileId: bk.providerProfileId, date: bk.eventDate });
    return res;
  });
  app.post('/api/bookings/:id/accept-quote', transition(['quoted'], 'accepted', 'requester', 'Quote accepted'));
  // Confirming is paying now: POST /pay.
  app.post('/api/bookings/:id/confirm', (c) => c.json({ error: 'payment_required', message: 'Pay to confirm: POST /api/bookings/:id/pay' }, 402));
  const completeStep = transition(['confirmed'], 'completed', 'provider', `Marked as done. The talent is paid in ${RELEASE_HOURS} hours unless the client reports a problem.`);
  app.post('/api/bookings/:id/complete', async (c) => {
    const m = myBooking(c, c.req.param('id') ?? '');
    if (m?.b.lessons && m.role === 'provider') {
      if (m.b.status !== 'confirmed') return c.json({ error: 'bad_state', status: m.b.status }, 409);
      const r = lessonDone(m.b, m.a); if (r) return c.json({ error: r.code, message: r.message }, 409);
      return c.json(bookingFor(m.b, 'provider'));
    }
    const res = await completeStep(c);
    if (res.status === 200) { money.jobDone(c.req.param('id')); return c.json(bookingFor(s.bookings.get(c.req.param('id'))!, 'provider')); }
    return res;
  });
  const cancelStep = transition(['requested', 'quoted', 'accepted'], 'cancelled', 'requester', 'Cancelled');
  app.post('/api/bookings/:id/cancel', async (c) => {
    const m = myBooking(c, c.req.param('id') ?? '');
    if (!m) return c.json({ error: 'not_found' }, 404);
    if (m.b.status !== 'confirmed') return cancelStep(c);
    // Paid: either side may cancel; the money goes back by the cancellation rule.
    const by = m.role === 'provider' ? 'talent' : 'client';
    const rec0 = money.paymentFor('booking', m.b.id);
    const r = await money.cancelBooking(m.b.id, by, m.b.eventDate, m.b.lessons && rec0 ? lessonSplit(m.b, rec0, by) : ruleOf(m.b));
    m.b.status = 'cancelled';
    const back = r ? r.refund.talentCents + r.refund.revenueCents + r.refund.tripCents : 0;
    const prov = s.profiles.get(m.b.providerProfileId)!;
    sysMsg(m.b.threadId, `Cancelled by ${by === 'talent' ? prov.name : m.a.displayName}. ${dollars(back)} back to the client${r?.talentKeeps ? `; ${prov.name} keeps ${dollars(r.talentKeeps)}` : ''}.`);
    const other = m.role === 'provider' ? m.b.requesterAccountId : prov.ownerAccountId;
    notify(other, m.a.id, 'booking', `${by === 'talent' ? prov.name : m.a.displayName} cancelled the booking for ${fmtDay(m.b.eventDate)}. ${dollars(back)} goes back to the client.`, `/bookings/${m.b.id}`);
    return c.json(bookingFor(m.b, m.role));
  });
  /** What cancelling now would give back, before anyone presses the button. */
  app.get('/api/bookings/:id/cancel-preview', (c) => {
    const m = myBooking(c, c.req.param('id') ?? '');
    if (!m) return c.json({ error: 'not_found' }, 404);
    const rec = money.paymentFor('booking', m.b.id);
    if (!rec || (rec.status !== 'paid' && rec.status !== 'partly_refunded')) return c.json({ refundCents: 0, talentKeepsCents: 0, paid: false });
    const by = m.role === 'provider' ? 'talent' : 'client';
    const r = m.b.lessons ? lessonSplit(m.b, rec, by) : money.cancelRefund(rec, by, m.b.eventDate, ruleOf(m.b));
    const back = r.talentCents + r.revenueCents + r.tripCents;
    const late = !!m.b.lessons && by === 'client' && r.talentCents < money.payoutsFor(m.b.id).filter((x) => x.status === 'waiting_for_job').reduce((a, x) => a + x.amountCents, 0);
    return c.json({ refundCents: back, talentKeepsCents: rec.split.talentCents - rec.refunded.talentCents - r.talentCents, paid: true, lessons: m.b.lessons ?? null, lateLesson: late });
  });

  // ---------- paying ----------
  const methodOf = (b: { card?: string; token?: string }): MethodInput | Response => {
    if (b.token) return new Response(JSON.stringify({ error: 'test_mode', message: 'This server takes only test cards.' }), { status: 400, headers: { 'content-type': 'application/json' } });
    return { kind: 'test_card', card: b.card as TestCardNumber };
  };
  const moneyFail = (c: Context, e: unknown) => {
    if (e instanceof MoneyError || e instanceof FakeError) return c.json({ error: e.code, message: e.message }, 400);
    throw e;
  };
  const paymentResult = (c: Context, rec: PaymentRec, extra: Record<string, unknown> = {}) =>
    rec.status === 'failed'
      ? c.json({ error: 'payment_failed', message: rec.failure, payment: payView(rec), ...extra }, 402)
      : c.json({ payment: payView(rec), ...extra });
  const confirmPaid = (b: BookingRec, payer: Account) => {
    if (b.status !== 'accepted') return;
    b.status = 'confirmed';
    const prov = s.profiles.get(b.providerProfileId)!;
    if (b.classId) {
      sysMsg(b.threadId, `Paid ${dollars(b.price!.totalCents)}. The seat is held; ${prov.name} is paid after the class.`);
      notify(prov.ownerAccountId, payer.id, 'booking', `${payer.displayName} took ${b.quantity > 1 ? `${b.quantity} seats` : 'a seat'} in your class on ${fmtDay(b.eventDate)}`, `/bookings/${b.id}`);
    } else if (b.lessons && b.lessons.total > 1) {
      sysMsg(b.threadId, `Paid ${dollars(b.price!.totalCents)} and confirmed. The money is held, and ${prov.name} is paid for each lesson after it's marked done.`);
      notify(prov.ownerAccountId, payer.id, 'booking', `${payer.displayName} paid for ${b.lessons.total} lessons. You're paid for each one ${RELEASE_HOURS} hours after you mark it done.`, `/bookings/${b.id}`);
    } else {
      sysMsg(b.threadId, `Paid ${dollars(b.price!.totalCents)} and confirmed. The money is held until the job is done.`);
      notify(prov.ownerAccountId, payer.id, 'booking', `${payer.displayName} paid and confirmed ${fmtDay(b.eventDate)}. You're paid ${RELEASE_HOURS} hours after you mark it done.`, `/bookings/${b.id}`);
    }
  };
  app.post('/api/bookings/:id/pay', async (c) => {
    const m = myBooking(c, c.req.param('id') ?? '');
    if (!m) return c.json({ error: 'not_found' }, 404);
    if (m.role !== 'requester') return c.json({ error: 'not_allowed' }, 403);
    if (m.b.status !== 'accepted') return c.json({ error: 'bad_state', status: m.b.status }, 409);
    if (!m.b.price) return c.json({ error: 'needs_quote' }, 409);
    const cls = m.b.classId ? s.classes.find((x) => x.id === m.b.classId) : undefined;
    if (cls && (cls.status !== 'open' || seatsLeft(cls) < m.b.quantity)) return c.json({ error: cls.status === 'open' ? 'class_full' : 'class_closed' }, 409);
    const b = await body(c, PaySchema); if (b instanceof Response) return b;
    const method = methodOf(b); if (method instanceof Response) return method;
    const prov = s.profiles.get(m.b.providerProfileId)!;
    const svc = s.services.find((x) => x.id === m.b.serviceId);
    // The booking keeps the cancellation terms the client saw when paying, whatever the pro picks later.
    if (svc?.kind !== 'lesson') m.b.cancelTerms = termsOf(prov);
    let rec: PaymentRec;
    try {
      rec = await money.charge({
        purpose: 'booking', refId: m.b.id, payerId: m.a.id, payeeProfileId: prov.id, method, revenueAccount: 'revenue:service_fee',
        split: { talentCents: m.b.price.providerCents, revenueCents: m.b.price.platformFeeCents, tripCents: m.b.price.tripCents },
        description: `${svc?.title ?? 'Booking'} with ${prov.name}, ${fmtDay(m.b.eventDate)}`,
      });
    } catch (e) { return moneyFail(c, e); }
    if (rec.status === 'paid') confirmPaid(m.b, m.a);
    return paymentResult(c, rec, { booking: bookingFor(m.b, 'requester') });
  });
  app.post('/api/bookings/:id/quote', async (c) => {
    const m = myBooking(c, c.req.param('id') ?? '');
    if (!m) return c.json({ error: 'not_found' }, 404);
    if (m.role !== 'provider') return c.json({ error: 'not_allowed' }, 403);
    if (m.b.status !== 'requested' || m.b.requestKind !== 'quote') return c.json({ error: 'bad_state' }, 409);
    const q = await body(c, QuoteSchema); if (q instanceof Response) return q;
    const p = s.profiles.get(m.b.providerProfileId)!;
    m.b.price = priceBooking({ quoteCents: q.amountCents });
    m.b.status = 'quoted';
    sysMsg(m.b.threadId, `Quote sent: $${(q.amountCents / 100).toFixed(0)}`);
    notify(m.b.requesterAccountId, m.a.id, 'booking', `${p.name} sent a quote: $${(q.amountCents / 100).toFixed(0)} for ${fmtDay(m.b.eventDate)}`, `/bookings/${m.b.id}`);
    if (q.message) void tables.messages.add({ id: nextId(s, 'msg'), threadId: m.b.threadId, authorAccountId: p.ownerAccountId, body: q.message, kind: 'text', at: new Date().toISOString() });
    return c.json(bookingOut(m.b));
  });
  app.post('/api/bookings/:id/review', async (c) => {
    const m = myBooking(c, c.req.param('id') ?? '');
    if (!m) return c.json({ error: 'not_found' }, 404);
    if (m.role !== 'requester') return c.json({ error: 'not_allowed' }, 403);
    if (m.b.status !== 'completed') return c.json({ error: 'not_completed' }, 409);
    if (s.reviews.some((r) => r.bookingId === m.b.id)) return c.json({ error: 'already_reviewed' }, 409);
    const r = await body(c, ReviewSchema); if (r instanceof Response) return r;
    const rev = { id: nextId(s, 'rv'), bookingId: m.b.id, profileId: m.b.providerProfileId, authorName: m.a.displayName, stars: r.stars as 1 | 2 | 3 | 4 | 5, body: r.body, createdAt: new Date().toISOString(), serviceTitle: s.services.find((x) => x.id === m.b.serviceId)?.title ?? '' };
    s.reviews.push(rev);
    { const pr = s.profiles.get(m.b.providerProfileId); notify(pr?.ownerAccountId, m.a.id, 'review', `${m.a.displayName} left you a ${r.stars}-star review`, `/p/${pr?.handle}`); }
    return c.json(rev, 201);
  });

  // ---------- lessons ----------
  // A pack pays the teacher one lesson at a time; a group class is a dated session whose seats are bookings.
  /** Tampa wall-clock time as an instant (Eastern standard time; the real backend uses the zone database). */
  const tampaAt = (d: string, t: string | null) => new Date(`${d}T${t ?? '12:00'}:00-05:00`).toISOString();
  const seatHolders = (classId: string, st: BookingRec['status'][]) => [...s.bookings.values()].filter((b) => b.classId === classId && st.includes(b.status));
  const seatsLeft = (x: ClassRec) => x.seats - seatHolders(x.id, ['confirmed', 'completed']).reduce((a, b) => a + b.quantity, 0);
  const activeSeat = (classId: string, accountId: string) => seatHolders(classId, ['accepted', 'confirmed']).some((b) => b.requesterAccountId === accountId);
  const classOut = (x: ClassRec): LessonClass => {
    const svc = s.services.find((k) => k.id === x.serviceId); const pkg = svc?.packages.find((k) => k.id === x.packageId);
    return { id: x.id, profileId: x.profileId, serviceId: x.serviceId, packageId: x.packageId, date: x.date, startTime: x.startTime, place: x.place,
      durationMin: pkg?.durationMin ?? null, seats: x.seats, seatsTaken: x.seats - seatsLeft(x), priceCents: pkg?.priceCents ?? 0, status: x.status, title: pkg?.name ?? svc?.title ?? 'Class' };
  };
  const classMine = (x: ClassRec): LessonClassMine => ({
    ...classOut(x),
    students: seatHolders(x.id, ['accepted', 'confirmed', 'completed']).map((b) => ({ bookingId: b.id, name: `${s.accounts.get(b.requesterAccountId)?.displayName ?? 'Someone'}${b.quantity > 1 ? ` (+${b.quantity - 1})` : ''}`, paid: b.status !== 'accepted' })),
  });
  const lessonSplit = (b: BookingRec, rec: PaymentRec, by: 'client' | 'talent') => {
    const L = b.lessons!;
    return money.lessonCancelRefund(rec, by, { total: L.total, done: L.done, nextAt: L.next ? tampaAt(L.next.date, L.next.startTime) : null }, REFUND_FEE_ON_CLIENT_CANCEL);
  };
  /** The teacher marks the next lesson done: that lesson's pay starts its 72 h clock; the last one finishes the booking. */
  const lessonDone = (b: BookingRec, actor: Account | null): { code: string; message: string } | null => {
    const L = b.lessons!; const prov = s.profiles.get(b.providerProfileId)!;
    const n = L.done + 1;
    const paid = money.payoutsFor(b.id).length > 0;
    if (n < L.total) {
      if (paid && b.price) {
        const share = b.price.providerCents;
        const part = Math.round((share * n) / L.total) - Math.round((share * (n - 1)) / L.total);
        try { money.partDone(b.id, part, `Lesson ${n} of ${L.total}`); } catch (e) { if (e instanceof MoneyError) return { code: e.code, message: e.message }; throw e; }
      }
      L.done = n; L.next = null;
      sysMsg(b.threadId, `Lesson ${n} of ${L.total} done. ${prov.name} is paid for it in ${RELEASE_HOURS} hours unless a problem is reported. Pick the next lesson's date here.`);
      notify(b.requesterAccountId, actor?.id ?? null, 'booking', `${prov.name} marked lesson ${n} of ${L.total} done. Pick a date for the next one.`, `/bookings/${b.id}`);
      return null;
    }
    L.done = n; L.next = null; b.status = 'completed';
    if (paid) money.jobDone(b.id);
    sysMsg(b.threadId, `${L.total > 1 ? `All ${L.total} lessons done.` : b.classId ? 'Class done.' : 'Lesson done.'} ${prov.name} is paid in ${RELEASE_HOURS} hours unless a problem is reported.`);
    notify(b.requesterAccountId, actor?.id ?? null, 'booking', `${L.total > 1 ? `All ${L.total} lessons with ${prov.name} are done` : `${prov.name} marked the ${b.classId ? 'class' : 'lesson'} done`}. How did it go?`, `/bookings/${b.id}`);
    return null;
  };
  app.post('/api/bookings/:id/next-lesson', async (c) => {
    const m = myBooking(c, c.req.param('id') ?? '');
    if (!m) return c.json({ error: 'not_found' }, 404);
    if (!m.b.lessons || m.b.classId || m.b.status !== 'confirmed' || m.b.lessons.done >= m.b.lessons.total) return c.json({ error: 'bad_state', status: m.b.status }, 409);
    const b = await body(c, NextLessonSchema); if (b instanceof Response) return b;
    if (b.date < today()) return c.json({ error: 'past_date' }, 400);
    m.b.lessons.next = { date: b.date, startTime: b.startTime ?? null };
    const prov = s.profiles.get(m.b.providerProfileId)!;
    const by = m.role === 'provider' ? prov.name : m.a.displayName;
    const when = `${fmtDay(b.date)}${b.startTime ? ` at ${b.startTime}` : ''}`;
    sysMsg(m.b.threadId, `Lesson ${m.b.lessons.done + 1} of ${m.b.lessons.total}: ${when} (set by ${by}).`);
    notify(m.role === 'provider' ? m.b.requesterAccountId : prov.ownerAccountId, m.a.id, 'booking', `${by} set lesson ${m.b.lessons.done + 1} for ${when}`, `/bookings/${m.b.id}`);
    return c.json(bookingFor(m.b, m.role));
  });

  /** Group classes coming up near the viewer, with seats left: the home page's "Learn something" row. */
  app.get('/api/classes', (c) => {
    const out = s.classes.filter((x) => x.status === 'open' && x.date > today() && seatsLeft(x) > 0)
      .map((x) => ({ cls: classOut(x), profile: card(c, s.profiles.get(x.profileId)!) }))
      .filter((x) => x.profile.access === 'local' && s.profiles.get(x.profile.id)!.status !== 'hidden')
      .sort((a, b) => (a.cls.date + a.cls.startTime).localeCompare(b.cls.date + b.cls.startTime));
    return c.json(out.slice(0, Math.min(Number(c.req.query('limit')) || 8, 30)));
  });
  const myClasses = (p: ProfileRec) => s.classes.filter((x) => x.profileId === p.id).sort((x, y) => (x.date + x.startTime).localeCompare(y.date + y.startTime)).map(classMine);
  app.get('/api/me/profiles/:handle/classes', (c) => {
    const p = owned(c, c.req.param('handle')); if (p instanceof Response) return p;
    return c.json(myClasses(p));
  });
  app.post('/api/me/profiles/:handle/classes', async (c) => {
    const p = owned(c, c.req.param('handle')); if (p instanceof Response) return p;
    const b = await body(c, ClassNewSchema); if (b instanceof Response) return b;
    const svc = s.services.find((x) => x.id === b.serviceId && x.profileId === p.id);
    const pkg = svc?.packages.find((x) => x.id === b.packageId);
    if (!svc || svc.kind !== 'lesson' || pkg?.lesson?.type !== 'group') return c.json({ error: 'not_a_class', message: 'Pick a group class option from a lesson service.' }, 400);
    if (b.date <= today()) return c.json({ error: 'past_date', message: 'Pick a day from tomorrow on.' }, 400);
    if (s.classes.filter((x) => x.profileId === p.id && x.status === 'open').length >= 30) return c.json({ error: 'too_many' }, 400);
    s.classes.push({ id: nextId(s, 'cls'), profileId: p.id, serviceId: svc.id, packageId: pkg.id, date: b.date, startTime: b.startTime, place: b.place, seats: pkg.lesson.seats ?? 10, status: 'open' });
    return c.json(myClasses(p), 201);
  });
  const ownedClass = (c: Context, id: string) => {
    const x = s.classes.find((k) => k.id === id); const p = x && s.profiles.get(x.profileId);
    const a = viewerAccount(c);
    if (!x || !p) return c.json({ error: 'not_found' }, 404);
    if (!a || p.ownerAccountId !== a.id) return c.json({ error: 'not_allowed' }, 403);
    if (x.status !== 'open') return c.json({ error: 'bad_state', status: x.status }, 409);
    return { x, p, a };
  };
  /** The class happened: every paid seat is done (paid out after 72 h); unpaid holds drop. */
  app.post('/api/me/classes/:id/done', (c) => {
    const o = ownedClass(c, c.req.param('id')); if (o instanceof Response) return o;
    for (const b of seatHolders(o.x.id, ['confirmed'])) lessonDone(b, o.a);
    for (const b of seatHolders(o.x.id, ['accepted'])) { b.status = 'expired'; sysMsg(b.threadId, 'The class happened before this seat was paid, so it was let go.'); }
    o.x.status = 'done';
    return c.json(myClasses(o.p));
  });
  /** The teacher calls the class off: everyone who paid gets it all back. */
  app.post('/api/me/classes/:id/cancel', async (c) => {
    const o = ownedClass(c, c.req.param('id')); if (o instanceof Response) return o;
    for (const b of seatHolders(o.x.id, ['accepted', 'confirmed'])) {
      const rec = money.paymentFor('booking', b.id);
      const r = b.status === 'confirmed' && rec ? await money.cancelBooking(b.id, 'talent', b.eventDate, lessonSplit(b, rec, 'talent')) : null;
      b.status = 'cancelled';
      const back = r ? r.refund.talentCents + r.refund.revenueCents + r.refund.tripCents : 0;
      sysMsg(b.threadId, `${o.p.name} cancelled the class on ${fmtDay(b.eventDate)}.${back ? ` ${dollars(back)} back to you.` : ''}`);
      notify(b.requesterAccountId, o.a.id, 'booking', `${o.p.name} cancelled the class on ${fmtDay(b.eventDate)}.${back ? ` ${dollars(back)} goes back to you.` : ''}`, `/bookings/${b.id}`);
    }
    o.x.status = 'cancelled';
    return c.json(myClasses(o.p));
  });

  // ---------- money: the rest ----------
  const admins = () => [...s.accounts.values()].filter((x) => x.isAdmin);
  const bookingOfPayment = (p: PaymentRec) => (p.purpose === 'booking' ? s.bookings.get(p.refId) : undefined);
  function moneyNotice(n: MoneyNotice) {
    if (n.kind === 'payout_paid') {
      const b = s.bookings.get(n.payout.bookingId); const prov = s.profiles.get(n.payout.profileId);
      const what = n.payout.label ? ` for ${n.payout.label.toLowerCase()}` : '';
      if (b) sysMsg(b.threadId, `${prov?.name ?? 'The talent'} was paid ${dollars(n.payout.amountCents)}${what}.`);
      notify(prov?.ownerAccountId, null, 'booking', `You were paid ${dollars(n.payout.amountCents)}${what || (b ? ` for ${fmtDay(b.eventDate)}` : '')}`, b ? `/bookings/${b.id}` : '/');
    } else if (n.kind === 'renewal_failed') {
      notify(n.sub.accountId, null, 'booking', `Your ${n.sub.plan} renewal didn't go through, so it's off. Start it again any time.`, '/plans');
    } else {
      const b = bookingOfPayment(n.payment); const prov = b && s.profiles.get(b.providerProfileId);
      const what = n.kind === 'dispute_opened'
        ? `The client's bank reversed the payment${b ? ` for ${fmtDay(b.eventDate)}` : ''} (a chargeback). ${b ? 'Your pay is on hold while we answer it.' : ''}`
        : `The chargeback${b ? ` for ${fmtDay(b.eventDate)}` : ''} was ${n.dispute.status}.`;
      if (prov) notify(prov.ownerAccountId, null, 'booking', what, `/bookings/${b!.id}`);
      for (const x of admins()) notify(x.id, null, 'booking', `Chargeback ${n.kind === 'dispute_opened' ? 'opened' : n.dispute.status}: ${dollars(n.dispute.amountCents)}, ${n.dispute.reason}`, '/money');
    }
  }

  app.get('/api/payments/mode', (c) => c.json({
    livemode: money.livemode, provider: money.providerName,
    testCards: money.livemode ? [] : Object.entries(TEST_CARDS).map(([number, t]) => ({ number, label: t.label, brand: t.brand })),
    testBank: money.livemode ? null : { ...TEST_BANK }, releaseHours: RELEASE_HOURS, cancelPolicies: Object.values(CANCEL_POLICIES), refundFeeOnClientCancel: REFUND_FEE_ON_CLIENT_CANCEL, lessonCancelHours: LESSON_CANCEL_HOURS,
  } satisfies PaymentsMode));

  // The payer's bank asked them to confirm (the fake processor's stand-in for 3-D Secure).
  app.post('/api/payments/:id/bank-check', async (c) => {
    const a = needAccount(c); if (!a) return c.json({ error: 'login_required' }, 401);
    const rec = money.payments.get(c.req.param('id'));
    if (!rec || rec.payerId !== a.id) return c.json({ error: 'not_found' }, 404);
    const b = await body(c, BankCheckSchema); if (b instanceof Response) return b;
    await money.finishBankCheck(rec.id, b.approve);
    const extra: Record<string, unknown> = {};
    if (rec.purpose === 'booking') {
      const bk = s.bookings.get(rec.refId)!;
      if (rec.status === 'paid') confirmPaid(bk, a);
      extra.booking = bookingFor(bk, 'requester');
    } else if (rec.purpose === 'subscription') {
      money.activateAfterCheck(rec); extra.plans = [...a.plans];
    } else {
      const f = featuredPending.get(rec.id); featuredPending.delete(rec.id);
      if (f && rec.status === 'paid') extra.options = await applyFeatured(f.profileId, f.categoryId, f.weeks, rec);
    }
    return paymentResult(c, rec, extra);
  });

  app.post('/api/bookings/:id/problem', async (c) => {
    const m = myBooking(c, c.req.param('id') ?? '');
    if (!m) return c.json({ error: 'not_found' }, 404);
    if (m.role !== 'requester') return c.json({ error: 'not_allowed' }, 403);
    const b = await body(c, ProblemSchema); if (b instanceof Response) return b;
    try { money.reportProblem(m.b.id); } catch (e) { return moneyFail(c, e); }
    const prov = s.profiles.get(m.b.providerProfileId)!;
    sysMsg(m.b.threadId, `${m.a.displayName} reported a problem. The payment is on hold while the team looks at it.`);
    void tables.messages.add({ id: nextId(s, 'msg'), threadId: m.b.threadId, authorAccountId: m.a.id, body: b.note, kind: 'text', at: new Date().toISOString() });
    notify(prov.ownerAccountId, m.a.id, 'booking', `${m.a.displayName} reported a problem with ${fmtDay(m.b.eventDate)}. Your pay waits while the team looks.`, `/bookings/${m.b.id}`);
    for (const x of admins()) notify(x.id, m.a.id, 'booking', `Problem reported on a booking with ${prov.name}: "${b.note.slice(0, 80)}"`, '/money');
    return c.json(bookingFor(m.b, 'requester'));
  });

  // Talent: getting paid.
  const payoutsPage = async (p: ProfileRec): Promise<PayoutsPage> => {
    const payee = await money.refreshPayee(p.id);
    const mine = [...money.payouts.values()].filter((x) => x.profileId === p.id).sort((x, y) => y.id.localeCompare(x.id));
    const sum = (st: PayoutRec['status']) => mine.filter((x) => x.status === st).reduce((a, x) => a + x.amountCents, 0);
    return {
      payee: payee ? { ready: payee.ready, bankLast4: payee.bankLast4 } : null,
      payouts: mine.map((po) => {
        const b = s.bookings.get(po.bookingId);
        return { ...payoutView(po), serviceTitle: s.services.find((x) => x.id === b?.serviceId)?.title ?? '', eventDate: b?.eventDate ?? '', clientName: s.accounts.get(b?.requesterAccountId ?? '')?.displayName ?? '' };
      }),
      totals: { waiting: sum('waiting_for_job'), scheduled: sum('scheduled'), onHold: sum('on_hold'), paid: sum('paid') },
    };
  };
  app.get('/api/me/profiles/:handle/payouts', async (c) => {
    const p = owned(c, c.req.param('handle')); if (p instanceof Response) return p;
    return c.json(await payoutsPage(p));
  });
  app.post('/api/me/profiles/:handle/payouts/bank', async (c) => {
    const p = owned(c, c.req.param('handle')); if (p instanceof Response) return p;
    const b = await body(c, BankSchema); if (b instanceof Response) return b;
    try {
      const payee = await money.startPayee(p.id, p.name);
      fake.addBank(payee.providerRef, b.routing, b.account);
    } catch (e) { return moneyFail(c, e); }
    await money.tick(); // anything already due goes out now
    return c.json(await payoutsPage(p));
  });

  // Client: what I paid, and my plans.
  app.get('/api/me/money', (c) => {
    const a = needAccount(c); if (!a) return c.json({ error: 'login_required' }, 401);
    const out: MoneyPage = {
      payments: [...money.payments.values()].filter((p) => p.payerId === a.id).reverse().map(payView),
      subscriptions: [...money.subscriptions.values()].filter((x) => x.accountId === a.id && x.status !== 'incomplete').map((x) => ({ plan: x.plan as Plan['code'], status: x.status, periodEnd: x.periodEnd, cancelAtPeriodEnd: x.cancelAtPeriodEnd, priceCents: x.priceCents, card: x.card })),
    };
    return c.json(out);
  });

  // Team: the money view, and test mode's clock.
  const adminMoney = async (): Promise<AdminMoney> => {
    const name = (id: string) => s.accounts.get(id)?.displayName ?? id;
    return {
      livemode: money.livemode, provider: money.providerName, clock: new Date(clock()).toISOString(), clockAheadHours: Math.round((s.clockMs ?? 0) / 3600000),
      reconcile: await money.reconcile(), balances: money.ledger.balances(),
      payments: [...money.payments.values()].reverse().slice(0, 100).map((p) => ({ ...payView(p), payerName: name(p.payerId), bookingId: p.purpose === 'booking' ? p.refId : null })),
      payouts: [...money.payouts.values()].reverse().map((po) => { const pr = s.profiles.get(po.profileId); return { ...payoutView(po), talentName: pr?.name ?? '', handle: pr?.handle ?? '' }; }),
      disputes: [...money.disputes.values()].reverse().map((d) => { const p = money.payments.get(d.paymentId)!; return { id: d.id, reason: d.reason, amountCents: d.amountCents, status: d.status, openedAt: d.openedAt, bookingId: p.purpose === 'booking' ? p.refId : null, payerName: name(p.payerId) }; }),
      entries: money.ledger.entries.slice(-60).reverse().map((e) => ({ id: e.id, at: e.at, memo: e.memo, lines: e.lines })),
    };
  };
  app.get('/api/admin/money', async (c) => {
    const a = needAdmin(c); if (a instanceof Response) return a;
    return c.json(await adminMoney());
  });
  app.post('/api/admin/money/clock', async (c) => {
    const a = needAdmin(c); if (a instanceof Response) return a;
    if (money.livemode) return c.json({ error: 'live' }, 409);
    const b = await body(c, ClockSchema); if (b instanceof Response) return b;
    s.clockMs = (s.clockMs ?? 0) + b.hours * 3600000;
    await money.tick(fake.due());
    return c.json(await adminMoney());
  });
  app.post('/api/admin/money/payouts/:bookingId', async (c) => {
    const a = needAdmin(c); if (a instanceof Response) return a;
    const b = await body(c, PayoutActionSchema); if (b instanceof Response) return b;
    const id = c.req.param('bookingId'); const bk = s.bookings.get(id);
    try {
      if (b.action === 'release') money.release(id);
      else if (b.action === 'keep') money.keepForLoss(id);
      else {
        const rec = money.paymentFor('booking', id); if (!rec) return c.json({ error: 'not_found' }, 404);
        const left = money.remaining(rec);
        await money.refund(rec.id, left, 'the team refunded the client');
        if (bk) {
          sysMsg(bk.threadId, `The team refunded ${dollars(left.talentCents + left.revenueCents + left.tripCents)} to the client.`);
          const prov = s.profiles.get(bk.providerProfileId);
          notify(bk.requesterAccountId, a.id, 'booking', `You were refunded ${dollars(left.talentCents + left.revenueCents + left.tripCents)} for ${fmtDay(bk.eventDate)}`, `/bookings/${id}`);
          notify(prov?.ownerAccountId, a.id, 'booking', `The team refunded the client for ${fmtDay(bk.eventDate)}`, `/bookings/${id}`);
        }
      }
    } catch (e) { return moneyFail(c, e); }
    if (b.action === 'release' && bk) sysMsg(bk.threadId, 'The team released the payment to the talent.');
    await money.tick(fake.due());
    return c.json(await adminMoney());
  });
  app.post('/api/admin/money/disputes/:id', async (c) => {
    const a = needAdmin(c); if (a instanceof Response) return a;
    const b = await body(c, DisputeDecisionSchema); if (b instanceof Response) return b;
    const d = money.disputes.get(c.req.param('id')); if (!d) return c.json({ error: 'not_found' }, 404);
    try { fake.decideDispute(d.providerRef, b.outcome); } catch (e) { return moneyFail(c, e); }
    await money.tick(fake.due());
    return c.json(await adminMoney());
  });

  // ---------- threads ----------
  app.get('/api/threads', async (c) => {
    const a = needAccount(c); if (!a) return c.json({ error: 'login_required' }, 401);
    const mine = [...s.threads.values()].filter((t) => t.participantIds.includes(a.id));
    const last = await tables.messages.lastOf(mine.map((t) => t.id));
    return c.json(mine.map((t) => {
      const otherId = t.participantIds.find((x) => x !== a.id) ?? a.id;
      const otherProfile = [...s.profiles.values()].find((p) => p.ownerAccountId === otherId && p.status !== 'hidden');
      const other = { name: otherProfile?.name ?? s.accounts.get(otherId)?.displayName ?? 'Someone', handle: otherProfile?.handle ?? null, avatarUrl: otherProfile?.avatarUrl ?? null };
      return { ...t, profile: card(c, s.profiles.get(t.profileId)!), other, last: last.get(t.id) ?? null };
    }));
  });
  app.post('/api/profiles/:handle/threads', (c) => {
    const a = needAccount(c); if (!a) return c.json({ error: 'login_required' }, 401);
    const p = byHandle(c.req.param('handle')); if (!p) return c.json({ error: 'not_found' }, 404);
    if (accessOf(c, p).access !== 'local') return c.json({ error: 'outside_radius' }, 403);
    const t = [...s.threads.values()].find((x) => x.profileId === p.id && x.participantIds.includes(a.id))
      ?? { id: nextId(s, 'th'), profileId: p.id, participantIds: [a.id, p.ownerAccountId], bookingId: null };
    s.threads.set(t.id, t);
    return c.json(t, 201);
  });
  app.get('/api/threads/:id/messages', async (c) => {
    const a = needAccount(c); const t = s.threads.get(c.req.param('id'));
    if (!a || !t || !t.participantIds.includes(a.id)) return c.json({ error: 'not_found' }, 404);
    return c.json(await tables.messages.forThread(t.id));
  });
  app.post('/api/threads/:id/messages', async (c) => {
    const a = needAccount(c); const t = s.threads.get(c.req.param('id'));
    if (!a || !t || !t.participantIds.includes(a.id)) return c.json({ error: 'not_found' }, 404);
    const b = await body(c, MessageSchema); if (b instanceof Response) return b;
    const m = { id: nextId(s, 'msg'), threadId: t.id, authorAccountId: a.id, body: b.body, kind: 'text' as const, at: new Date().toISOString() };
    await tables.messages.add(m);
    const prof = s.profiles.get(t.profileId);
    for (const id of t.participantIds) {
      if (id === a.id) continue;
      const open = await tables.notes.openFor(id, 'message', `/inbox/${t.id}`);
      if (open) { await tables.notes.touch(open.id, m.at); continue; } // one unread note per conversation
      notify(id, a.id, 'message', `New message from ${prof && prof.ownerAccountId === a.id ? prof.name : a.displayName}`, `/inbox/${t.id}`);
    }
    return c.json(m, 201);
  });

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
    notify(post.authorAccountId, a.id, 'application', `${prof.name} applied to "${post.title}"`, '/gigs');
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
    const r = { id: nextId(s, 'rep'), postId: post.id, authorAccountId: a.id, body: b.body, at: new Date().toISOString() };
    s.replies.push(r);
    post.replyCount++;
    notify(post.authorAccountId, a.id, 'reply', `${a.displayName} replied to "${post.title}"`, '/gigs');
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

  // ---------- business tier: shortlists ----------
  const business = (c: Context): Account | Response => {
    const a = needAccount(c); if (!a) return c.json({ error: 'login_required' }, 401);
    return a.plans.has('business') ? a : c.json({ error: 'business_required' }, 402);
  };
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

  // ---------- subscriptions (simulated) ----------
  app.post('/api/subscriptions', async (c) => {
    const a = needAccount(c); if (!a) return c.json({ error: 'login_required' }, 401);
    const b = await body(c, SubscribeSchema); if (b instanceof Response) return b;
    const plan = s.plans.find((x) => x.code === b.plan)!;
    const method = methodOf(b); if (method instanceof Response) return method;
    try {
      const r = await money.subscribe({ accountId: a.id, plan: plan.code, planName: plan.name, priceCents: plan.priceCents, method });
      return paymentResult(c, r.payment, { plans: [...a.plans] });
    } catch (e) { return moneyFail(c, e); }
  });
  /** Cancel: a paid plan stays on until its month ends. Demo plans (never paid) stop now. */
  app.delete('/api/subscriptions/:plan', (c) => {
    const a = needAccount(c); if (!a) return c.json({ error: 'login_required' }, 401);
    const sub = money.cancelSubscription(a.id, c.req.param('plan'));
    if (!sub) a.plans.delete(c.req.param('plan') as Plan['code']);
    return c.json({ plans: [...a.plans], endsOn: sub?.periodEnd ?? null });
  });

  // ---------- measurement ----------
  app.post('/api/events', async (c) => {
    const b = await body(c, TrackSchema); if (b instanceof Response) return b;
    await tables.events.add({ ...b, accountId: viewerAccount(c)?.id, at: new Date().toISOString() });
    return c.body(null, 204);
  });
  // Count sessions, not clicks: each session's events, its front end and the invite it arrived with.
  const funnel = (events: EventRow[], keep: (e: { frontend: string; sessionId: string; invite?: string }) => boolean): FunnelRow => {
    const by = new Map<string, Set<string>>();
    const talent = new Set<string>();
    for (const e of events) {
      if (!keep(e)) continue;
      const k = `${e.frontend}|${e.sessionId}`;
      if (!by.has(e.name)) by.set(e.name, new Set());
      by.get(e.name)!.add(k);
      if (e.name === 'signup' && e.props?.talent) talent.add(k);
    }
    const n = (x: string) => by.get(x)?.size ?? 0;
    const visits = n('visit');
    return { visits, searches: n('search'), profileViews: n('profile_view'), signups: n('signup'), talentSignups: talent.size, bookingRequests: n('booking_request'),
      talentPer100: visits ? Math.round((talent.size / visits) * 1000) / 10 : 0 };
  };
  const sessionInvite = (events: EventRow[]) => {
    const m = new Map<string, string>();
    for (const e of events) if (e.invite && !m.has(`${e.frontend}|${e.sessionId}`)) m.set(`${e.frontend}|${e.sessionId}`, e.invite);
    return m;
  };
  const needAdmin = (c: Context) => {
    const a = needAccount(c); if (!a) return c.json({ error: 'login_required' }, 401);
    return a.isAdmin ? a : c.json({ error: 'admin_only' }, 403);
  };
  // Team only: it reads every event.
  app.get('/api/events/funnel', async (c) => {
    const a = needAdmin(c); if (a instanceof Response) return a;
    const ev = await tables.events.all();
    return c.json(Object.fromEntries(FRONTENDS.map((f) => [f, funnel(ev, (e) => e.frontend === f)])));
  });
  app.get('/api/admin/results', async (c) => {
    const a = needAdmin(c); if (a instanceof Response) return a;
    const ev = await tables.events.all();
    const inv = sessionInvite(ev);
    const out: Results = {
      since: s.startedAt,
      frontends: FRONTENDS.map((frontend) => ({ frontend, ...funnel(ev, (e) => e.frontend === frontend) })),
      invites: s.invites.map((x) => ({ ...x, ...funnel(ev, (e) => e.frontend === x.frontend && inv.get(`${e.frontend}|${e.sessionId}`) === x.code) })),
    };
    return c.json(out);
  });
  app.post('/api/admin/invites', async (c) => {
    const a = needAdmin(c); if (a instanceof Response) return a;
    const b = await body(c, InviteSchema); if (b instanceof Response) return b;
    let code = `${b.frontend}-${slugify(b.label).slice(0, 40) || 'link'}`;
    for (let k = 2; s.invites.some((x) => x.code === code); k++) code = `${b.frontend}-${slugify(b.label).slice(0, 40)}-${k}`;
    const x = { code, frontend: b.frontend, label: b.label, createdAt: new Date().toISOString() };
    s.invites.push(x);
    return c.json(x, 201);
  });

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
    return new Response(bytes, { headers: { 'content-type': head!.slice(5).split(';')[0]!, 'cache-control': 'private, max-age=3600' } });
  });

  app.get('/api/admin/audit', async (c) => {
    const a = needAdmin(c); if (a instanceof Response) return a;
    const rows = await tables.audit.recent(Math.min(500, Math.max(1, Number(c.req.query('limit')) || 100)));
    return c.json(rows.map((r) => ({ ...r, who: s.accounts.get(r.accountId)?.displayName ?? r.accountId })));
  });
  app.get('/api/admin/health', (c) => {
    const a = needAdmin(c); if (a instanceof Response) return a;
    if (!health) return c.json({ error: 'not_available' }, 404);
    return c.json(health());
  });

  // The team starts the demo over: fresh fictional people, bookings and money. Tester feedback is kept.
  app.post('/api/admin/demo/reset', async (c) => {
    const a = needAdmin(c); if (a instanceof Response) return a;
    if (!onReset) return c.json({ error: 'not_available' }, 404);
    await onReset();
    return c.json({ ok: true });
  });

  app.notFound((c) => c.json({ error: 'not_found' }, 404));
  return app;
}

async function sha256Hex(text: string) {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
/** Compares without stopping at the first difference, so timing doesn't leak how much matched. */
function sameText(a: string, b: string) {
  if (a.length !== b.length) return false;
  let x = 0;
  for (let i = 0; i < a.length; i++) x |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return x === 0;
}
/** 256 random bits, as hex. */
function randomToken() { return [...crypto.getRandomValues(new Uint8Array(32))].map((b) => b.toString(16).padStart(2, '0')).join(''); }
