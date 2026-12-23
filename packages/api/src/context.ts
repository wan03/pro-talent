// What every route shares: the store, the money service, the viewer and the helpers that shape records for the API.
// createApp builds one context; each module in routes/ registers its routes over it.
import { Hono, type Context } from 'hono';
import { getCookie } from 'hono/cookie';
import {
  DEFAULT_RADIUS_MI, TAMPA, accessFor, parsePoint, type Booking, type Point, type ProfileCard, type ProfileFull,
  type ViewerSource, type FeaturedOption, type NotificationKind, type FunnelRow, FEATURED_SLOTS_PER_CATEGORY,
  FEATURED_WEEK_CENTS, dollars, type LessonClass, cancelPolicy, PRO_CANCEL_WINDOW_DAYS, type CancelTerms, type Deal, type BookingMoney, type PaymentView,
  type PayoutView, type Plan, distanceMi, ProfileDraftSchema, cancelTermsText, type BookableStep, type Id,
  DEFAULT_LANGUAGES, LANGUAGE_CODES, type LanguageCode, INSTANT_HOLD_HOURS,
} from '@tt/contract';
import {
  FakeProcessor, Money, MoneyError, FakeError, RELEASE_HOURS, type MethodInput, type MoneyNotice, type PaymentRec,
  type PayoutRec, type TestCardNumber,
} from '@tt/payments';
import type { z } from 'zod';
import { busyId, nextId, type Account, type EmailTopic, type BookingRec, type ClassRec, type EventRow, type ProfileRec, type Store } from './store.ts';
import { MemoryTables, type Tables } from './db/tables.ts';

/** Per account: [an hour, a day]. Generous for people, tight for scripts (ID-4). */
export const ACCOUNT_LIMITS = {
  message: [60, 300], thread: [20, 60], booking: [20, 50], upload: [30, 100], report: [10, 30], post: [10, 30], reply: [30, 150],
} as const satisfies Record<string, readonly [number, number]>;
export type LimitedAction = keyof typeof ACCOUNT_LIMITS;
const limitWords = (l: Lang, what: LimitedAction): string => ({
  message: tr(l, 'messages'), thread: tr(l, 'new conversations'), booking: tr(l, 'booking requests'), upload: tr(l, 'uploads'),
  report: tr(l, 'reports'), post: tr(l, 'posts'), reply: tr(l, 'replies and comments'),
} satisfies Record<LimitedAction, string>)[what];
import { MemoryFeedbackStore, type FeedbackStore } from './feedback.ts';
import { mailerFor, noticeMail, simpleMail, type Mail } from './mail.ts';
import { fmtDayIn, fmtTimeIn, lineLabel, reqLang, sayOf, tr, trText, type Lang, type Say } from './i18n.ts';

export interface Env {
  LOCAL_RADIUS_MI?: string;
  /** Which money world this server is in. This API runs only the fake processor for now, so it refuses 'production'. */
  MONEY_ENV?: 'production' | 'preview' | 'development';
  /** Tester feedback's own SQLite database (a Durable Object). Tests pass a store instead. */
  FEEDBACK?: DurableObjectNamespace<import('./do.ts').FeedbackDO>;
  /** SHA-256 of the team key. When set, team accounts are entered only with the key, through a real session
   *  (a random token, kept hashed), never by naming the account. Unset in tests and local runs. */
  TEAM_KEY_SHA256?: string;
  /** Where emails go: 'live' sends through the services below; 'outbox' (the default) keeps them for the team to read, and production refuses it. */
  MAIL_PROVIDER?: 'outbox' | 'live';
  /** The sender, e.g. "TampaTalent <hello@example.com>"; its domain needs SPF and DKIM set up with both services. */
  MAIL_FROM?: string;
  /** Secrets for the email services; either one works alone, both back each other up. */
  RESEND_API_KEY?: string;
  BREVO_API_KEY?: string;
  /** The site's address, for links in emails (e.g. https://example.com). */
  PUBLIC_URL?: string;
  /** Comma-separated emails that are team accounts when they sign in. A secret, never in the repo. */
  TEAM_EMAILS?: string;
}

export interface AppOptions {
  /** Where feedback goes: a store (tests), or one picked from the Worker's bindings. */
  feedback?: FeedbackStore | ((env: Env) => FeedbackStore);
  /** The team's "reset the demo": the database host rebuilds everything. Not offered when absent. */
  onReset?: () => Promise<void> | void;
  /** Records kept in real tables (events, uploads…). Default: the store's own arrays. */
  tables?: Tables;
  /** Backup points and restoring to one (only on Cloudflare can a database be restored). */
  backups?: { list(): import('./db/backup.ts').BackupPoint[]; canRestore(): boolean; restore(to: { bookmark?: string; at?: string }): Promise<{ undo: string }> };
  /** Team → Health: database use today against the free plan's limits. Not offered when absent. */
  /** Team → Health (the host's usage meter); alerts read today's percentages from it. */
  health?: () => { today: { percent: { requests: number; rowsRead: number; rowsWritten: number } }; resetsAt: string };
  /** Where the money records live. Default: in memory (saved with the store). */
  moneyStore?: import('@tt/payments').MoneyStore;
  /** The demo's switcher, test clock, reset and location override. Never in the production build; tests may turn it off. */
  demo?: boolean;
}

export type App = Hono<{ Bindings: Env }>;

export function makeContext(store: Store, opts: AppOptions | FeedbackStore) {
  const { feedback: feedbackStore = new MemoryFeedbackStore(), onReset, tables: given, health, moneyStore, demo: demoOpt, backups } = 'list' in opts ? { feedback: opts as FeedbackStore, onReset: undefined, tables: undefined, health: undefined, moneyStore: undefined, demo: undefined, backups: undefined } : opts;
  const demo = __TT_DEMO__ && demoOpt !== false;
  const s = store;
  const tables: Tables = given ?? new MemoryTables(s);
  const radius = (c: Context<{ Bindings: Env }>) => Number(c.env?.LOCAL_RADIUS_MI ?? DEFAULT_RADIUS_MI) || DEFAULT_RADIUS_MI;

  // ---------- money (fake processor: test mode only) ----------
  const clock = () => Date.now() + (s.clockMs ?? 0);
  const fake = new FakeProcessor(clock);
  const money = new Money({
    payments: fake, payouts: fake, now: clock, store: moneyStore,
    onPlan: (accountId, plan, on) => { const a = s.accounts.get(accountId); if (a) { if (on) a.plans.add(plan as Plan['code']); else a.plans.delete(plan as Plan['code']); } },
    notify: (n) => moneyNotice(n),
  });
  s.money = money;
  s.fake = fake;

  // ---------- who and where is the viewer ----------
  // A session cookie (tt_s) names an account through the session table. The prototype's own way, naming the account
  // in a cookie or header, still works for everyone else, but not for team accounts once a team key is set.
  const teamLocked = (c: Context<{ Bindings: Env }>) => !!c.env?.TEAM_KEY_SHA256;
  const teamKeyOk = async (c: Context<{ Bindings: Env }>, key: string | undefined | null) =>
    !!key && !!c.env?.TEAM_KEY_SHA256 && sameText(await sha256Hex(key), c.env.TEAM_KEY_SHA256);
  const viewers = new WeakMap<Request, Account | null>();
  const namedAccount = (c: Context): Account | null => {
    if (!__TT_DEMO__ || !demo) return null;
    const id = c.req.header('x-demo-account') ?? getCookie(c, 'tt_demo');
    const a = id ? s.accounts.get(id) : undefined;
    // Only the fictional demo people can be switched to by id. Anyone who signed up is reached only through their
    // own session: an account id is not a secret (ids are sequential and listed), so it must never sign anyone in.
    return a && a.seed && !a.deletedAt ? a : null;
  };
  const viewerAccount = (c: Context): Account | null => (viewers.has(c.req.raw) ? viewers.get(c.req.raw)! : namedAccount(c));
  const viewerPoint = (c: Context): { point: Point; source: ViewerSource } => {
    // ?near= lets a tester stand anywhere: the demo only. (A device's own location is a real feature and stays.)
    const o = demo ? parsePoint(c.req.query('near')) : null;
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
  /** "Dec 22", or in another language ("22 dic"). */
  const fmtDay = (d: string, l: Lang = 'en') => fmtDayIn(l, d);
  const liveSlot = (f: { endsOn?: string }) => !f.endsOn || f.endsOn >= today();
  const servicesOf = (pid: string) => s.services.filter((x) => x.profileId === pid);
  /** English first, then the rest in the list's order; English alone when nobody said. */
  const languagesOf = (p: ProfileRec): LanguageCode[] => {
    const have = new Set(p.languages?.length ? p.languages : DEFAULT_LANGUAGES);
    return LANGUAGE_CODES.filter((x) => have.has(x));
  };
  const card = (c: Context<{ Bindings: Env }>, p: ProfileRec, opts: { lessons?: boolean } = {}): ProfileCard => {
    const svcs = servicesOf(p.id);
    const stars = p.stars ?? { n: 0, sum: 0 };
    // "From" is about what you came for: a $40 class seat isn't what a DJ's night costs, and the other way round.
    const forThis = svcs.filter((x) => (opts.lessons ? x.kind === 'lesson' : x.kind !== 'lesson'));
    const prices = (forThis.length ? forThis : svcs).map((x) => x.fromCents).filter((x) => x > 0);
    const { access, distanceMi: d } = accessOf(c, p);
    return {
      id: p.id, handle: p.handle, kind: p.kind, name: p.name, headline: p.headline, cityId: p.cityId, areaId: p.areaId,
      categoryIds: [...new Set(svcs.map((x) => x.categoryId))],
      fromCents: prices.length ? Math.min(...prices) : null,
      rating: stars.n ? Math.round((stars.sum / stars.n) * 10) / 10 : null,
      reviewCount: stars.n, recommendationCount: s.recommendations.filter((r) => r.profileId === p.id).length,
      distanceMi: Math.round(d * 10) / 10, access, featured: s.featured.some((f) => f.profileId === p.id && liveSlot(f)),
      hasDeal: liveDealsOf(p.id).length > 0, verified: p.verified, avatarUrl: p.avatarUrl, seed: p.seed,
      teaches: svcs.some((x) => x.kind === 'lesson'),
      languages: languagesOf(p),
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
  const slugify = (x: string) => x.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

  // ---------- editing your own profiles ----------
  // Every route that edits a profile checks, through owned(), that it belongs to the signed-in account.
  const owned = (c: Context, handle: string): ProfileRec | Response => {
    const a = needAccount(c); if (!a) return c.json({ error: 'login_required' }, 401);
    const p = byHandle(handle); if (!p) return c.json({ error: 'not_found' }, 404);
    return p.ownerAccountId === a.id ? p : c.json({ error: 'not_your_profile' }, 403);
  };

  // ---------- profiles ----------
  /** Paid gigs this pro cancelled in the last year (shown on their profile, as the cancellation page promises). */
  const proCancels = (profileId: string) => {
    const since = new Date(clock() - PRO_CANCEL_WINDOW_DAYS * 864e5).toISOString();
    return s.bookings.where('provider_profile_id', profileId).filter((b) => b.cancelledBy === 'talent' && (b.cancelledAt ?? '') >= since).length;
  };
  /** Work that runs on each request, before it is handled (time-based steps: no cron on the free plan). */
  const ticks: (() => Promise<void> | void)[] = [];
  /** Set by the alerts module: count a server error toward a spike. */
  let noteServerError: () => void = () => {};
  // ---------- getting bookable (PRD-1) ----------
  /** What's still missing before people can book this profile: a price, an area, a photo, a way to get paid. */
  const setupOf = (p: ProfileRec): BookableStep[] => {
    const svcs = servicesOf(p.id);
    const missing: BookableStep[] = [];
    if (!svcs.some((x) => x.packages.length > 0 || x.fromCents > 0)) missing.push('price');
    if (!p.areaId) missing.push('area');
    if (!p.avatarUrl) missing.push('photo');
    if (!money.store.payee(p.id)?.ready) missing.push('payouts');
    return missing;
  };
  /** After an owner changes something: note when each of their profiles first became bookable. */
  const noteBookable = (accountId: Id) => {
    for (const p of s.profiles.values()) {
      // Only profiles made since this was kept (they have createdAt); demo people and older profiles are left alone.
      if (p.ownerAccountId !== accountId || !p.createdAt || p.seed || p.bookableAt || p.status === 'hidden' || p.deletedAt) continue;
      if (!setupOf(p).length) p.bookableAt = new Date().toISOString();
    }
  };

  const fullOf = (c: Context<{ Bindings: Env }>, p: ProfileRec): ProfileFull => ({
    ...(viewerAccount(c)?.id === p.ownerAccountId ? { setup: { missing: setupOf(p), bookableAt: p.bookableAt ?? null } } : {}),
    ...card(c, p), about: p.about, services: servicesOf(p.id), travel: p.travel, portfolio: s.portfolio.filter((x) => x.profileId === p.id && (!x.hidden || viewerAccount(c)?.id === p.ownerAccountId)),
    // Owners see their ended and future deals too (to manage them); everyone else only the live ones.
    deals: viewerAccount(c)?.id === p.ownerAccountId ? s.deals.filter((x) => x.profileId === p.id) : liveDealsOf(p.id), rentals: s.rentals.filter((x) => x.profileId === p.id),
    hasPassport: ownerHasPassport(p), cancelPolicy: cancelPolicy(p.cancelPolicy).code, proCancels: proCancels(p.id),
    classes: s.classes.filter((x) => x.profileId === p.id && x.status === 'open' && x.date >= today()).sort((x, y) => (x.date + x.startTime).localeCompare(y.date + y.startTime)).map(classOut),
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

  // ---------- availability ----------
  // A lesson takes an hour, not the day: lessons and classes don't block a day for other work.
  /** An instant booking the client didn't pay for in time: it no longer holds the day. */
  const holdLapsed = (b: BookingRec) => !!b.instant && b.status === 'accepted' && !!b.payBy && b.payBy <= new Date(clock()).toISOString();
  const blocksDay = (b: BookingRec) => b.kind !== 'lesson' && (b.status === 'accepted' || b.status === 'confirmed') && !holdLapsed(b);
  /** Let a lapsed instant hold go when it is next looked at (it stopped holding the day when it lapsed). */
  const lapse = (b: BookingRec): BookingRec => {
    if (!holdLapsed(b)) return b;
    b.status = 'expired';
    sysMsg(b.threadId, (l) => tr(l, "It wasn't paid within {hours} hours, so the date was let go.", { hours: INSTANT_HOLD_HOURS }));
    return b;
  };
  const bookedDates = (pid: string) => new Set(s.bookings.where('provider_profile_id', pid).filter(blocksDay).map((b) => b.eventDate));
  const manualDates = (pid: string) => new Set(s.busy.where('profile_id', pid).map((x) => x.date));
  const isBusy = (pid: string, d: string) => s.busy.has(busyId(pid, d)) || s.bookings.where('event_date', d).some((b) => b.providerProfileId === pid && blocksDay(b));
  /** Everyone busy on a day, in two lookups (search's "available on"). */
  const busyOn = (d: string) => new Set([...s.busy.where('date', d).map((x) => x.profileId), ...s.bookings.where('event_date', d).filter(blocksDay).map((b) => b.providerProfileId)]);

  /** A profile's cancellation terms as they stand now. */
  const termsOf = (p: ProfileRec): CancelTerms => { const x = cancelPolicy(p.cancelPolicy); return { code: x.code, fullRefundDays: x.fullRefundDays, lateKeepPct: x.lateKeepPct }; };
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
  const payoutView = (po: PayoutRec): PayoutView => ({ id: po.id, bookingId: po.bookingId, amountCents: po.amountCents, label: po.label, status: po.status, releaseAt: po.releaseAt, paidAt: po.paidAt, holdReason: po.holdReason, reversedCents: po.reversedCents, ...(po.deductedCents ? { deductedCents: po.deductedCents } : {}) });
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
  // ---------- email ----------
  // The Worker's settings for the request being answered (one Durable Object serves them all, with one env).
  const envNow: { current: Env | undefined } = { current: undefined };
  const siteUrl = (link: string) => `${(envNow.current?.PUBLIC_URL ?? 'http://localhost:5174').replace(/\/$/, '')}/#${link}`;
  const pendingMail = new Set<Promise<void>>();
  /** Send without making the caller wait; each request waits for its emails before answering (app.ts).
   *  The email is written in the account's language. */
  const mailTo = (accountId: string | null | undefined, make: (email: string, l: Lang) => Mail) => {
    const acc = accountId ? s.accounts.get(accountId) : undefined;
    const email = acc?.email;
    if (!email) return;
    const p = (async () => { await mailerFor(envNow.current, tables).send(make(email, acc.lang ?? 'en')); })()
      .catch((e: Error) => { console.error('email failed:', e.message); })
      .finally(() => { pendingMail.delete(p); });
    pendingMail.add(p);
  };
  const flushMail = async () => { while (pendingMail.size) await Promise.allSettled([...pendingMail]); };
  /** Which emails a person can turn off; booking and money ones (null) always go. */
  const TOPIC: Record<NotificationKind, EmailTopic | null> = {
    booking: null, alert: null, message: 'messages', review: 'activity', application: 'activity', reply: 'activity', comment: 'activity', recommendation: 'activity',
  };
  const topicWords = (l: Lang, topic: EmailTopic) => (topic === 'messages' ? tr(l, 'new messages') : tr(l, 'reviews, comments and gig replies'));
  const unsubUrl = (a: Account, topic: EmailTopic) => {
    a.unsubToken ??= randomToken().slice(0, 32);
    return siteUrl(`/email-off?a=${encodeURIComponent(a.id)}&t=${a.unsubToken}&topic=${topic}`);
  };

  /** The note is kept in both languages, so it reads in whichever the person uses when they look. */
  const notify = (accountId: string | null | undefined, actor: string | null, kind: NotificationKind, text: string | Say, link: string) => {
    if (!accountId || accountId === actor) return;
    const say = sayOf(text);
    const en = say('en'); const es = say('es');
    void tables.notes.add({ id: nextId(s, 'nt'), accountId, kind, text: en, ...(es !== en ? { textEs: es } : {}), link, at: new Date().toISOString(), read: false });
    // Messages: a new note only when the conversation has none unread, so a busy conversation sends one email.
    const topic = TOPIC[kind]; const acc = s.accounts.get(accountId);
    if (!acc || (topic && acc.emailOff?.includes(topic))) return;
    mailTo(accountId, (to, l) => noticeMail(to, say(l), siteUrl(link), topic ? { what: topicWords(l, topic), url: unsubUrl(acc, topic) } : undefined, l));
  };
  /** A line from TampaTalent in a conversation, kept in both languages. */
  const sysMsg = (threadId: string, body: string | Say) => {
    const say = sayOf(body);
    const en = say('en'); const es = say('es');
    void tables.messages.add({ id: nextId(s, 'msg'), threadId, authorAccountId: null, body: en, ...(es !== en ? { bodyEs: es } : {}), kind: 'system', at: new Date().toISOString() });
  };

  const myBooking = (c: Context, id: string) => {
    const a = viewerAccount(c); const b = s.bookings.get(id);
    if (!a || !b) return null;
    lapse(b);
    const provider = s.profiles.get(b.providerProfileId)!;
    const role = b.requesterAccountId === a.id ? 'requester' : provider.ownerAccountId === a.id ? 'provider' : null;
    return role ? { a, b, role } as const : null;
  };

  // ---------- paying ----------
  const methodOf = (b: { card?: string; token?: string }, l: Lang = 'en'): MethodInput | Response => {
    if (b.token) return new Response(JSON.stringify({ error: 'test_mode', message: tr(l, 'This server takes only test cards.') }), { status: 400, headers: { 'content-type': 'application/json' } });
    return { kind: 'test_card', card: b.card as TestCardNumber };
  };
  const moneyFail = (c: Context, e: unknown) => {
    if (e instanceof MoneyError || e instanceof FakeError) return c.json({ error: e.code, message: trText(reqLang(c), e.message) }, 400);
    throw e;
  };
  const paymentResult = (c: Context, rec: PaymentRec, extra: Record<string, unknown> = {}) => {
    if (rec.status !== 'failed') return c.json({ payment: payView(rec), ...extra });
    const failure = rec.failure && trText(reqLang(c), rec.failure);
    return c.json({ error: 'payment_failed', message: failure, payment: { ...payView(rec), failure }, ...extra }, 402);
  };
  /** 18:30 → 6:30 PM (or "6:30 p.m."). */
  const fmtTime = (t: string, l: Lang = 'en') => fmtTimeIn(l, t);
  const receiptMail = (to: string, b: BookingRec, proName: string, l: Lang) => {
    const p = b.price!;
    const v = { amount: dollars(p.totalCents), pro: proName, day: fmtDay(b.eventDate, l), time: b.startTime ? fmtTime(b.startTime, l) : '', hours: RELEASE_HOURS };
    const lines = [
      b.startTime ? tr(l, 'You paid {amount} for {pro} on {day} at {time}. The booking is confirmed.', v) : tr(l, 'You paid {amount} for {pro} on {day}. The booking is confirmed.', v),
      p.lines.map((x) => `${lineLabel(l, x)}: ${dollars(x.amountCents)}`).join('\n') + `\n${tr(l, 'Total')}: ${dollars(p.totalCents)}`,
      tr(l, 'The money is held until the job is done; {pro} is paid {hours} hours after marking it done, unless you report a problem first.', v),
      ...(b.cancelTerms ? [cancelTermsText(b.cancelTerms, l)] : []),
    ];
    return simpleMail(to, 'notice', tr(l, 'Receipt: {pro}, {day}', v), lines, { label: tr(l, 'See the booking'), url: siteUrl(`/bookings/${b.id}`) }, undefined, l);
  };
  /** The day before a confirmed booking, both sides get a reminder. Runs at most every 15 minutes, on requests. */
  let remindersRan = 0;
  const sendReminders = () => {
    if (Date.now() - remindersRan < 15 * 60e3) return;
    remindersRan = Date.now();
    const tomorrow = new Date(Date.now() + 864e5).toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
    for (const b of s.bookings.where('event_date', tomorrow)) {
      if (b.status !== 'confirmed' || b.eventDate !== tomorrow || b.remindedAt || b.seed) continue;
      b.remindedAt = new Date().toISOString();
      const prov = s.profiles.get(b.providerProfileId)!;
      const when = (l: Lang) => (b.startTime ? tr(l, 'Tomorrow at {time}', { time: fmtTime(b.startTime, l) }) : tr(l, 'Tomorrow'));
      const client = s.accounts.get(b.requesterAccountId)?.displayName;
      notify(b.requesterAccountId, null, 'booking', (l) => tr(l, '{when}: {pro}. Message them if anything changed.', { when: when(l), pro: prov.name }), `/bookings/${b.id}`);
      notify(prov.ownerAccountId, null, 'booking', (l) => tr(l, '{when}: your booking with {client}.', { when: when(l), client: client ?? tr(l, 'a client') }), `/bookings/${b.id}`);
    }
  };
  const confirmPaid = (b: BookingRec, payer: Account) => {
    if (b.status !== 'accepted') return;
    b.status = 'confirmed';
    const prov = s.profiles.get(b.providerProfileId)!;
    mailTo(payer.id, (to, l) => receiptMail(to, b, prov.name, l));
    const v = (l: Lang) => ({ amount: dollars(b.price!.totalCents), pro: prov.name, who: payer.displayName, day: fmtDay(b.eventDate, l), hours: RELEASE_HOURS, n: b.quantity });
    if (b.classId) {
      sysMsg(b.threadId, (l) => tr(l, 'Paid {amount}. The seat is held; {pro} is paid after the class.', v(l)));
      notify(prov.ownerAccountId, payer.id, 'booking', (l) => (b.quantity > 1 ? tr(l, '{who} took {n} seats in your class on {day}', v(l)) : tr(l, '{who} took a seat in your class on {day}', v(l))), `/bookings/${b.id}`);
    } else if (b.lessons && b.lessons.total > 1) {
      const total = b.lessons.total;
      sysMsg(b.threadId, (l) => tr(l, "Paid {amount} and confirmed. The money is held, and {pro} is paid for each lesson after it's marked done.", v(l)));
      notify(prov.ownerAccountId, payer.id, 'booking', (l) => tr(l, "{who} paid for {total} lessons. You're paid for each one {hours} hours after you mark it done.", { ...v(l), total }), `/bookings/${b.id}`);
    } else {
      sysMsg(b.threadId, (l) => tr(l, 'Paid {amount} and confirmed. The money is held until the job is done.', v(l)));
      notify(prov.ownerAccountId, payer.id, 'booking', (l) => tr(l, "{who} paid and confirmed {day}. You're paid {hours} hours after you mark it done.", v(l)), `/bookings/${b.id}`);
    }
  };
  const seatHolders = (classId: string, st: BookingRec['status'][]) => s.bookings.where('class_id', classId).filter((b) => st.includes(b.status));
  const seatsLeft = (x: ClassRec) => x.seats - seatHolders(x.id, ['confirmed', 'completed']).reduce((a, b) => a + b.quantity, 0);
  const classOut = (x: ClassRec): LessonClass => {
    const svc = s.services.find((k) => k.id === x.serviceId); const pkg = svc?.packages.find((k) => k.id === x.packageId);
    return { id: x.id, profileId: x.profileId, serviceId: x.serviceId, packageId: x.packageId, date: x.date, startTime: x.startTime, place: x.place,
      durationMin: pkg?.durationMin ?? null, seats: x.seats, seatsTaken: x.seats - seatsLeft(x), priceCents: pkg?.priceCents ?? 0, status: x.status, title: pkg?.name ?? svc?.title ?? 'Class' };
  };

  // ---------- money: the rest ----------
  const admins = () => [...s.accounts.values()].filter((x) => x.isAdmin);
  const bookingOfPayment = (p: PaymentRec) => (p.purpose === 'booking' ? s.bookings.get(p.refId) : undefined);
  function moneyNotice(n: MoneyNotice) {
    if (n.kind === 'payout_paid') {
      const b = s.bookings.get(n.payout.bookingId); const prov = s.profiles.get(n.payout.profileId);
      // A lesson's payout is labelled "Lesson 2 of 4" in the money records (English); it reads in either language here.
      const label = n.payout.label;
      const lesson = label && /^Lesson (\d+) of (\d+)$/.exec(label);
      const what = (l: Lang) => (!label ? '' : lesson ? tr(l, ' for lesson {n} of {total}', { n: lesson[1]!, total: lesson[2]! }) : tr(l, ' for {what}', { what: label.toLowerCase() }));
      const amount = dollars(n.payout.amountCents);
      if (b) sysMsg(b.threadId, (l) => tr(l, '{pro} was paid {amount}{what}.', { pro: prov?.name ?? tr(l, 'The talent'), amount, what: what(l) }));
      notify(prov?.ownerAccountId, null, 'booking', (l) => tr(l, 'You were paid {amount}{what}', { amount, what: what(l) || (b ? tr(l, ' for {day}', { day: fmtDay(b.eventDate, l) }) : '') }), b ? `/bookings/${b.id}` : '/');
    } else if (n.kind === 'renewal_failed') {
      const plan = n.sub.plan;
      notify(n.sub.accountId, null, 'booking', (l) => tr(l, "Your {plan} renewal didn't go through, so it's off. Start it again any time.", { plan }), '/plans');
    } else {
      const b = bookingOfPayment(n.payment); const prov = b && s.profiles.get(b.providerProfileId);
      const forDay = (l: Lang) => (b ? tr(l, ' for {day}', { day: fmtDay(b.eventDate, l) }) : '');
      const status = n.dispute.status;
      const what = (l: Lang) => (n.kind === 'dispute_opened'
        ? `${tr(l, "The client's bank reversed the payment{for} (a chargeback).", { for: forDay(l) })} ${b ? tr(l, 'Your pay is on hold while we answer it.') : ''}`
        : status === 'won' ? tr(l, 'The chargeback{for} was won.', { for: forDay(l) })
        : status === 'lost' ? tr(l, 'The chargeback{for} was lost.', { for: forDay(l) })
        : tr(l, 'The chargeback{for} was {status}.', { for: forDay(l), status }));
      if (prov) notify(prov.ownerAccountId, null, 'booking', what, `/bookings/${b!.id}`);
      const amount = dollars(n.dispute.amountCents); const reason = n.dispute.reason;
      const head = (l: Lang) => (n.kind === 'dispute_opened' ? tr(l, 'Chargeback opened') : status === 'won' ? tr(l, 'Chargeback won') : status === 'lost' ? tr(l, 'Chargeback lost') : tr(l, 'Chargeback {status}', { status }));
      for (const x of admins()) notify(x.id, null, 'booking', (l) => `${head(l)}: ${amount}, ${reason}`, '/money');
    }
  }

  // ---------- business tier: shortlists ----------
  const business = (c: Context): Account | Response => {
    const a = needAccount(c); if (!a) return c.json({ error: 'login_required' }, 401);
    return a.plans.has('business') ? a : c.json({ error: 'business_required' }, 402);
  };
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
  const needAdmin = (c: Context) => {
    const a = needAccount(c); if (!a) return c.json({ error: 'login_required' }, 401);
    return a.isAdmin ? a : c.json({ error: 'admin_only' }, 403);
  };

  // ---------- new accounts and their first profile ----------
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
      seed: false, avatarUrl: null, createdAt: new Date().toISOString(), languages: d.languages ?? [...DEFAULT_LANGUAGES],
    };
    s.profiles.set(p.id, p);
    s.services.push({ id: nextId(s, 'svc'), profileId: p.id, categoryId: cat.id, title: cat.name, description: '', pricingMode: 'quote', fromCents: d.fromCents ?? 0, attributes: {}, packages: [] });
    return { profile: card(c, p) };
  };

  /**
   * Limits per network address, counted in our own database. Cloudflare sets cf-connecting-ip and a visitor can't
   * change it; without it (tests, tools on this machine) nothing is limited here. Limits are [per hour, per day].
   */
  /** Per-account limits (ID-4), counted in our own table an hour and a day at a time: spam and scripted abuse stop
   *  at the account, whatever network it comes from. The answer says what was limited and by how much. */
  const accountLimited = async (c: Context, a: Account, what: LimitedAction): Promise<Response | null> => {
    const [perHour, perDay] = ACCOUNT_LIMITS[what];
    const now = new Date().toISOString();
    if (!(await tables.limits.hit(`${what}:acc:${a.id}`, now.slice(0, 13), perHour)) || !(await tables.limits.hit(`${what}:acc:${a.id}`, now.slice(0, 10), perDay))) {
      const l = reqLang(c);
      return c.json({ error: 'too_many', message: tr(l, "That's the most {what} for now: up to {perHour} an hour and {perDay} a day. Try again later.", { what: limitWords(l, what), perHour, perDay }) }, 429);
    }
    return null;
  };
  const ipLimited = async (c: Context, name: string, [perHour, perDay]: [number, number]): Promise<Response | null> => {
    const ip = c.req.header('cf-connecting-ip');
    if (!ip) return null;
    const now = new Date().toISOString();
    if (!(await tables.limits.hit(`${name}:${ip}`, now.slice(0, 13), perHour)) || !(await tables.limits.hit(`${name}:${ip}`, now.slice(0, 10), perDay))) {
      return c.json({ error: 'too_many', message: tr(reqLang(c), 'Too many tries from this network. Try again later.') }, 429);
    }
    return null;
  };

  return {
    setupOf, noteBookable,
    get noteServerError() { return noteServerError; }, set noteServerError(f: () => void) { noteServerError = f; },
    demo, ipLimited, accountLimited, nearestCity, createProfile, languagesOf, envNow, topicWords, ticks, proCancels, flushMail, sendReminders, mailTo, siteUrl,
    feedbackStore, onReset, given, health, backups, s, tables, radius, clock, fake, money, teamLocked, teamKeyOk, viewers, namedAccount,
    viewerAccount, viewerPoint, hasPassport, ownerHasPassport, cityCenter, accessOf, descendants, today, dealLive, liveDealsOf,
    fmtDay, fmtTime, liveSlot, servicesOf, card, byHandle, visible, bad, body, needAccount, slugify, owned, fullOf, featuredOptions,
    featuredPending, applyFeatured, bookedDates, manualDates, isBusy, busyOn, lapse, termsOf, bookingOut, payView, payoutView, bookingMoney,
    bookingFor, notify, sysMsg, myBooking, methodOf, moneyFail, paymentResult, confirmPaid, seatHolders, seatsLeft, classOut,
    admins, bookingOfPayment, moneyNotice, business, funnel, needAdmin,
  };
}

export type Ctx = ReturnType<typeof makeContext>;

export async function sha256Hex(text: string) {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
/** Compares without stopping at the first difference, so timing doesn't leak how much matched. */
export function sameText(a: string, b: string) {
  if (a.length !== b.length) return false;
  let x = 0;
  for (let i = 0; i < a.length; i++) x |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return x === 0;
}
/** 256 random bits, as hex. */
export function randomToken() { return [...crypto.getRandomValues(new Uint8Array(32))].map((b) => b.toString(16).padStart(2, '0')).join(''); }
