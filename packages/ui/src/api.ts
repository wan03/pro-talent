// i18n: done
// The one way front ends talk to the backend. Same calls against the fake server and the real one.
import { LOCALE, lang, t } from './i18n.tsx';
import * as trail from './trail.ts';
import type {
  FeedbackNote, FeedbackStatus, CancelPolicyCode, Blocked, ReportKind, BackupPointView, AdminAccount,
  PortfolioComment, FeaturedOption, Notification, Results, Invite, Availability, Report, Verification, VerificationQueueItem,
  Area, Booking, BookingRequest, Category, City, Frontend, FunnelEvent, GigApplication, Meta, Point, Post, PriceBreakdown, Shortlist, TravelPolicy,
  PortfolioItem, ProfileCard, ProfileFull, ProfilePreview, Recommendation, Review, SearchResult, TravelOffer, Venue, ViewerSource,
  LanguageCode, AdminMoney, MoneyPage, PaymentView, PaymentsMode, PayoutsPage, LessonClass, LessonClassMine, LessonInfo, LessonOption, LessonProgress,
} from '@tt/contract/core';

export class ApiError extends Error {
  constructor(public status: number, public code: string, public issues?: unknown, public data?: unknown) { super(code); }
}

// ---------- where the viewer is ----------
// Device location beats IP: over a VPN the IP said Miami from a desk in Tampa (measured 2026-11-21).
const POINT_KEY = 'tt.point';
export interface ChosenPlace { point: Point; label: string; how: 'device' | 'picked' }
let chosen: ChosenPlace | null = read(POINT_KEY);
// Demo links: ?near=tampa (a known place) or ?near=27.95,-82.45 sets where the viewer is, for sharing a view.
const NAMED: Record<string, ChosenPlace> = {
  tampa: { point: { lat: 27.9506, lng: -82.4572 }, label: 'Tampa', how: 'picked' },
  ybor: { point: { lat: 27.9605, lng: -82.4369 }, label: 'Ybor City', how: 'picked' }, // i18n-ok: a place name
  stpete: { point: { lat: 27.7731, lng: -82.6400 }, label: 'St. Pete', how: 'picked' }, // i18n-ok: a place name
  miami: { point: { lat: 25.8005, lng: -80.1994 }, label: 'Miami', how: 'picked' },
  orlando: { point: { lat: 28.5384, lng: -81.3789 }, label: 'Orlando', how: 'picked' },
};
{
  const n = typeof location !== 'undefined' ? new URLSearchParams(location.search).get('near') : null;
  const m = n?.match(/^(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)$/);
  const p = n ? NAMED[n.toLowerCase()] ?? (m ? { point: { lat: Number(m[1]), lng: Number(m[2]) }, label: 'the chosen spot', how: 'picked' as const } : null) : null;
  if (p) { chosen = p; write(POINT_KEY, p); }
}

function read<T>(k: string): T | null {
  try { const v = localStorage.getItem(k); return v ? (JSON.parse(v) as T) : null; } catch { return null; }
}
function write(k: string, v: unknown) {
  try { if (v === null) localStorage.removeItem(k); else localStorage.setItem(k, JSON.stringify(v)); } catch { /* private mode */ }
}
export const place = () => chosen;
export function setPlace(p: ChosenPlace | null) { chosen = p; write(POINT_KEY, p); }

// ---------- the call ----------
export async function api<T>(path: string, init: RequestInit & { json?: unknown } = {}): Promise<T> {
  const headers = new Headers(init.headers);
  headers.set('x-lang', lang); // server messages and new accounts follow the page's language
  if (chosen) headers.set('x-viewer-point', `${chosen.point.lat},${chosen.point.lng}`);
  let body = init.body;
  if (init.json !== undefined) { headers.set('content-type', 'application/json'); body = JSON.stringify(init.json); }
  const t0 = performance.now();
  let r: Response;
  try { r = await fetch(`/api${path}`, { ...init, body, headers, credentials: 'same-origin' }); }
  catch (e) { trail.call(init.method ?? 'GET', path, 0, 'network', performance.now() - t0); throw e; }
  const data = r.headers.get('content-type')?.includes('json') ? await r.json() : null;
  trail.call(init.method ?? 'GET', path, r.status, r.ok ? null : ((data as { error?: string })?.error ?? null), performance.now() - t0);
  if (!r.ok) throw new ApiError(r.status, (data as { error?: string })?.error ?? `http_${r.status}`, (data as { issues?: unknown })?.issues, data);
  return data as T;
}

/** What to tell a person when a call fails. */
export function say(e: unknown): string {
  const text = sayText(e);
  trail.shownError(text);
  return text;
}
/** When the server is paused for the day (over a free limit), the time it comes back. */
export function pausedUntil(e: unknown): Date | null {
  if (!(e instanceof ApiError) || e.code !== 'paused') return null;
  const u = (e.data as { until?: string } | undefined)?.until;
  return u ? new Date(u) : null;
}
const backAt = (d: Date) => d.toLocaleTimeString(LOCALE, { hour: 'numeric', minute: '2-digit' });
function sayText(e: unknown): string {
  if (!(e instanceof ApiError)) return t('Could not reach the server. Check your connection and try again.');
  const paused = pausedUntil(e);
  if (paused) return t('The site is paused for today and back at {time}. Nothing you did is lost.', { time: backAt(paused) });
  const told = (e.data as { message?: string } | undefined)?.message;
  // Sign-in: the server's own words (they carry how long to wait).
  if (told && ['wrong_code', 'code_locked', 'too_soon', 'needs_signup', 'bad_image', 'mail_failed', 'bad_link', 'same_email', 'email_taken', 'cannot_delete_yet', 'team_account', 'terms_not_agreed', 'too_much', 'request_open'].includes(e.code)) return told;
  if (told && e.code === 'too_many' && e.status === 429) return told;
  if (e.code === 'payment_failed') return `${told ?? t('The payment did not go through.')} ${t('Nothing was charged. Try another card.')}`;
  return ({
    not_a_test_card: t('Test mode takes only the test cards shown.'),
    test_mode: t('Test mode takes only the test cards shown.'),
    not_test_bank: t('Test mode takes only the test bank details shown.'),
    payment_required: t('Pay to confirm the booking.'),
    too_late: t('The talent has already been paid for this booking. Message the team instead.'),
    not_on_hold: t('That payout is not on hold any more.'),
    dispute_open: t('A chargeback is open on this payment: wait for the bank to decide.'),
    not_allowed: t('That is not something you can do here.'),
    login_required: t('Sign in first.'),
    outside_radius: t('This person is outside your area. Passport lets you book in other cities.'),
    own_profile: t('That is your own profile.'),
    package_required: t('Pick a package first.'),
    quote_only: t('This service is quote only. Ask for a quote instead.'),
    business_required: t('This needs the Business plan.'),
    already_recommended: t('You already recommended them.'),
    already_reviewed: t('You already reviewed this booking.'),
    not_completed: t('You can review once the booking is done.'),
    bad_state: t('That step is not available any more. Refresh to see where it stands.'),
    invalid: t('Some details are missing or not valid.'),
    not_found: t('Not found. It may have been removed.'),
    not_your_profile: t('Only the owner can change this profile.'),
    not_your_post: t('Only the person who posted it can see this.'),
    bad_media: t('That picture could not be used. Upload it again.'),
    too_many: t('That is the limit for now.'),
    last_service: t('A profile needs at least one service.'),
    open_bookings: t('This service has open bookings. Finish or cancel them first.'),
    deal_unavailable: t("That deal has ended or doesn't apply to this service. Pick another or book without it."),
    addon_not_found: t('That add-on is no longer offered. Look at the service again and pick from what is there.'),
    hours_out_of_range: t('Book at least their minimum hours, and no more than 24.'),
    already_applied: t('You already applied with this profile.'),
    own_post: t('That is your own gig call.'),
    featured_full: t('All featured spots in this category are taken right now. Try again when one ends.'),
    date_busy: t('They are not available that day. Pick another date.'),
    class_full: t('That class is full. Pick another date, or ask them for a lesson.'),
    class_closed: t('That class is no longer taking seats.'),
    class_not_found: t('That class is no longer on the calendar.'),
    class_required: t('Pick a class date to take a seat.'),
    already_in_class: t('You already have a seat in this class. It is in your Bookings.'),
    not_a_class: t('Pick a group class option from a lesson service.'),
    past_date: t('Pick a day from tomorrow on.'),
    not_waiting: t('Pay for this lesson is on hold while the team looks at a problem.'),
    account_paused: t('This account is paused while the team checks it. Write to support and we will help you get back in.'),
    email_taken: t('Another account uses that email.'),
    already_reported: t('You already reported this. The team will look at it.'),
    blocked: t("You can't message or book this person."),
    yours: t('That is yours.'),
    already_exists: t('That category already exists.'),
    wrong_code: t('That code is not right. Check the text and try again.'),
    steps_missing: t('Finish the steps above first.'),
    admin_only: t('Only the team can see this.'),
    forbidden: t('Only the person who wrote it, or the owner of the work, can remove it.'),
  } as Record<string, string>)[e.code] ?? t('Something went wrong ({code}).', { code: e.code });
}

// ---------- typed endpoints ----------
export interface Me {
  account: { id: string; displayName: string; plans: string[]; isAdmin?: boolean; lang?: 'en' | 'es'; profiles: ProfileCard[] } | null;
  viewer: { point: Point; source: ViewerSource; radiusMi: number; hasPassport: boolean };
  /** The demo build: made-up people, Switch person, the tour. False on the production site. */
  demo?: boolean;
}
export interface Ref { meta: Meta; categories: Category[]; allCategories: Category[]; cities: City[]; areas: Area[]; venues: Venue[] }
export interface DemoAccount { id: string; displayName: string; plans: string[]; profiles: string[] }
export interface Thread { id: string; profileId: string; participantIds: string[]; bookingId: string | null; profile: ProfileCard; other: { name: string; handle: string | null; avatarUrl: string | null }; last: Msg | null;
  /** False once either side blocked the other. */ canSend: boolean;
  /** Your block on the other person, if you blocked them (to undo it). */ blockId: string | null }
export interface Msg { id: string; threadId: string; authorAccountId: string | null; body: string; kind: 'text' | 'system'; at: string; /** Removed by the team after a report. */ hidden?: boolean;
  /** A phone number or email in it is hidden until a paid booking: from the other person (your message), or from you. */
  contactHidden?: 'from_you' | 'from_them' }
/** What a payment call answers: paid, waiting for the bank's check, or (as an error, 402) failed. */
export interface PayResponse { payment: PaymentView; booking?: Booking; options?: FeaturedOption[]; plans?: string[] }
let modeOnce: Promise<PaymentsMode> | null = null;
export interface Preview { price: PriceBreakdown | null; travelChoice: string; distanceMi: number; trip: TravelOffer | null; requestKind: 'package' | 'quote'; /** Instant book: it goes straight to paying. */ instant?: boolean; dateBusy?: boolean; seatsLeft?: number | null; /** Your own seat in this class already, if you have one. */ inClass?: string | null }
export interface CancelPreview { refundCents: number; talentKeepsCents: number; paid: boolean; lessons?: LessonProgress | null; lateLesson?: boolean; /** The talent's late-cancel fee, if they cancel now. */ lateFeeCents?: number }

export const get = {
  feedback: () => api<FeedbackNote[]>('/admin/feedback'),
  health: () => api<Health>('/admin/health'),
  backups: () => api<{ points: BackupPointView[]; canRestore: boolean }>('/admin/backups'),
  alerts: () => api<{ at: string; key: string; text: string }[]>('/admin/alerts'),
  adminAccounts: (q: string) => api<AdminAccount[]>(`/admin/accounts?q=${encodeURIComponent(q)}`),
  adminAccount: (id: string) => api<AdminAccount>(`/admin/accounts/${encodeURIComponent(id)}`),
  audit: () => api<AuditEntry[]>('/admin/audit'),
  emailPrefs: () => api<EmailPrefs>('/me/email'),
  deleteCheck: () => api<{ blockers: string[]; profiles: string[]; unpaidRequestsToCancel: number }>('/me/delete'),
  mail: () => api<{ mode: 'live' | 'outbox'; day: string; services: { name: string; sent: number; limit: number; warn: boolean }[] }>('/admin/mail'),
  outbox: () => api<{ at: string; to: string; kind: string; subject: string; body: string }[]>('/admin/outbox'),
  ref: async (): Promise<Ref> => {
    const [meta, categories, cities, areas, venues] = await Promise.all([
      api<Meta>('/meta'), api<Category[]>('/categories'), api<City[]>('/cities'), api<Area[]>('/areas'), api<Venue[]>('/venues'),
    ]);
    return { meta, categories: categories.filter((c) => c.active !== false), allCategories: categories, cities, areas, venues };
  },
  me: () => api<Me>('/me'),
  demoAccounts: () => api<DemoAccount[]>('/demo/accounts'),
  search: (q: Record<string, string | undefined>) => {
    const u = new URLSearchParams();
    for (const [k, v] of Object.entries(q)) if (v) u.set(k, v);
    return api<SearchResult>(`/search?${u}`);
  },
  aiSearch: (query: string) => api<SearchResult>('/ai-search', { method: 'POST', json: { query } }),
  profile: (h: string) => api<ProfileFull | ProfilePreview>(`/profiles/${encodeURIComponent(h)}`),
  reviews: (h: string) => api<{ reviews: Review[]; recommendations: Recommendation[] }>(`/profiles/${encodeURIComponent(h)}/reviews`),
  featured: (category?: string) => api<ProfileCard[]>(`/featured${category ? `?category=${category}` : ''}`),
  deals: () => api<{ deal: import('@tt/contract/core').Deal; profile: ProfileCard }[]>('/deals'),
  feed: (q: { category?: string; kind?: string } = {}) => api<Post[]>(`/feed?${new URLSearchParams(q as Record<string, string>)}`),
  bookings: () => api<Booking[]>('/bookings'),
  booking: (id: string) => api<Booking & { role: 'requester' | 'provider' }>(`/bookings/${id}`),
  cancelPreview: (id: string) => api<CancelPreview>(`/bookings/${id}/cancel-preview`),
  classes: (limit = 8) => api<{ cls: LessonClass; profile: ProfileCard }[]>(`/classes?limit=${limit}`),
  myClasses: (h: string) => api<LessonClassMine[]>(`/me/profiles/${encodeURIComponent(h)}/classes`),
  paymentsMode: () => (modeOnce ??= api<PaymentsMode>('/payments/mode').catch((e) => { modeOnce = null; throw e; })),
  payouts: (h: string) => api<PayoutsPage>(`/me/profiles/${encodeURIComponent(h)}/payouts`),
  myMoney: () => api<MoneyPage>('/me/money'),
  adminMoney: () => api<AdminMoney>('/admin/money'),
  threads: () => api<Thread[]>('/threads'),
  messages: (id: string) => api<Msg[]>(`/threads/${id}/messages`),
  blocks: () => api<Blocked[]>('/me/blocks'),
  shortlists: () => api<Shortlist[]>('/shortlists'),
  applications: (postId: string) => api<GigApplication[]>(`/feed/${postId}/applications`),
  work: (q: { category?: string; limit?: number } = {}) => api<WorkPiece[]>(`/work?${qs(q)}`),
  venue: (id: string) => api<VenuePage>(`/venues/${encodeURIComponent(id)}`),
  recommendations: (q: { area?: string; limit?: number } = {}) => api<{ rec: Recommendation; profile: ProfileCard }[]>(`/recommendations?${qs(q)}`),
  replies: (postId: string) => api<Reply[]>(`/feed/${postId}/replies`),
  availability: (h: string) => api<Availability>(`/profiles/${encodeURIComponent(h)}/availability`),
  reports: () => api<Report[]>('/admin/reports'),
  verifications: () => api<VerificationQueueItem[]>('/admin/verifications'),
  categories: () => api<Category[]>('/categories'),
  results: () => api<Results>('/admin/results'),
  notifications: () => api<{ unread: number; items: Notification[] }>('/notifications'),
  comments: (itemId: string) => api<PortfolioComment[]>(`/portfolio/${itemId}/comments`),
};
function qs(q: Record<string, string | number | undefined>) {
  const u = new URLSearchParams();
  for (const [k, v] of Object.entries(q)) if (v !== undefined && v !== '') u.set(k, String(v));
  return u.toString();
}
export interface WorkPiece { item: PortfolioItem; profile: ProfileCard }
export interface VenuePage { venue: Venue; profiles: ProfileCard[]; work: WorkPiece[]; recommendations: { rec: Recommendation; profile: ProfileCard }[] }
export interface Reply { id: string; postId: string; body: string; at: string; authorName: string; mine: boolean }

export type DealEdit = { kind: 'bundle'; serviceId: string; buy: number; pay: number; endsOn?: string | null } | { kind: 'percent_off' | 'member_only'; serviceId?: string | null; pct: number; endsOn?: string | null };
export interface RentalEdit { categoryId: string; name: string; description: string; dayPriceCents: number; depositCents: number; quantity: number }

export interface ServiceEdit {
  categorySlug: string; title: string; description: string; pricingMode: 'packages' | 'quote' | 'both'; fromCents: number;
  attributes: Record<string, string | number | boolean>;
  packages: { name: string; priceCents: number; durationMin: number | null; includes: string[]; lesson?: LessonOption | null; hourly?: { minHours: number } | null }[];
  kind?: 'gig' | 'lesson';
  lesson?: LessonInfo | null;
  instantBook?: boolean;
  addOns?: { id?: string; name: string; priceCents: number; multi: boolean }[];
}
export interface AuditEntry { at: string; accountId: string; who: string; action: string; target: string; status: number }
export interface ProfileEdit {
  name?: string; headline?: string; about?: string; areaSlug?: string | null; avatarUrl?: string | null; travel?: Partial<TravelPolicy>;
  cancelPolicy?: CancelPolicyCode; languages?: LanguageCode[];
}
const me = (h: string) => `/me/profiles/${encodeURIComponent(h)}`;
const sl = (name: string, h?: string) => `/shortlists/${encodeURIComponent(name)}${h ? `/${encodeURIComponent(h)}` : ''}`;

/** Shrink a picture in the browser before it goes up: longest side 1600 px, JPEG. */
export async function shrink(file: File, max = 1600): Promise<string> {
  const bmp = await createImageBitmap(file);
  const k = Math.min(1, max / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas');
  c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
  c.getContext('2d')!.drawImage(bmp, 0, 0, c.width, c.height);
  return c.toDataURL('image/jpeg', 0.82);
}

export const act = {
  setLang: (l: 'en' | 'es') => api<{ lang: 'en' | 'es' }>('/me/lang', { method: 'PUT', json: { lang: l } }),
  resetDemo: () => api<{ ok: true }>('/admin/demo/reset', { method: 'POST' }),
  feedbackUpdate: (id: string, patch: { status?: FeedbackStatus; teamNote?: string }) => api<FeedbackNote>(`/admin/feedback/${id}`, { method: 'PATCH', json: patch }),
  login: async (id: string, name?: string, key?: string) => { const r = await api('/demo/login/' + id, { method: 'POST', ...(key ? { json: { key } } : {}) }); trail.step('persona', name ?? id); return r; },
  logout: () => api('/demo/logout', { method: 'POST' }),
  /** Email a sign-in code. The answer is the same whether or not an account exists. */
  requestCode: (email: string) => api<{ sent: true; minutes: number }>('/auth/code', { method: 'POST', json: { email } }),
  /** Use the code. New people also send who they are (and confirm they're 18+). */
  verifyCode: (email: string, code: string, signup?: { displayName: string; frontend: Frontend; adult: true; offer?: { kind: 'person' | 'business'; name: string; categorySlug: string; headline: string; areaSlug?: string; fromCents?: number; languages?: LanguageCode[] } }) =>
    api<{ id: string; displayName: string; created: boolean; profile: ProfileCard | null }>('/auth/verify', { method: 'POST', json: { email, code, ...(signup ? { signup } : {}) } }),
  signout: () => api<{ ok: true }>('/auth/signout', { method: 'POST' }),
  setEmailPrefs: (b: { messages: boolean; activity: boolean }) => api<EmailPrefs>('/me/email', { method: 'PUT', json: b }),
  changeEmail: (email: string) => api<{ sent: true }>('/me/email/change', { method: 'POST', json: { email } }),
  verifyEmailChange: (email: string, code: string) => api<{ email: string }>('/me/email/verify', { method: 'POST', json: { email, code } }),
  deleteAccount: () => api<{ deleted: true }>('/me/delete', { method: 'POST', json: { confirm: 'DELETE' } }),
  /** From the link in an email: no sign-in needed. */
  emailOff: (b: { a: string; t: string; topic: string }) => api<{ ok: true; what: string }>('/email/off', { method: 'POST', json: b }),
  signoutEverywhere: () => api<{ ok: true; ended: number }>('/auth/signout-everywhere', { method: 'POST' }),
  addProfile: (b: { kind: 'person' | 'business'; name: string; categorySlug: string; headline: string; areaSlug?: string; fromCents?: number }) =>
    api<ProfileCard>('/me/profiles', { method: 'POST', json: b }),
  preview: (b: BookingRequest) => api<Preview>('/bookings/preview', { method: 'POST', json: b }),
  book: (b: BookingRequest) => api<Booking>('/bookings', { method: 'POST', json: b }),
  step: (id: string, step: string, json?: unknown) => api<Booking>(`/bookings/${id}/${step}`, { method: 'POST', json: json ?? {} }),
  review: (id: string, stars: number, body: string) => api<Review>(`/bookings/${id}/review`, { method: 'POST', json: { stars, body } }),
  recommend: (h: string, body: string) => api<Recommendation>(`/profiles/${encodeURIComponent(h)}/recommendations`, { method: 'POST', json: { body } }),
  openThread: (h: string) => api<{ id: string }>(`/profiles/${encodeURIComponent(h)}/threads`, { method: 'POST' }),
  send: (threadId: string, body: string) => api<Msg>(`/threads/${threadId}/messages`, { method: 'POST', json: { body } }),
  post: (b: { categoryId: string; kind: 'gig_call' | 'post' | 'question'; title: string; body: string; gigDate?: string; budgetCents?: number }) =>
    api<Post>('/feed', { method: 'POST', json: b }),
  apply: (postId: string, profileId: string, message: string) => api(`/feed/${postId}/apply`, { method: 'POST', json: { profileId, message } }),
  subscribe: (plan: 'passport' | 'business', card: string) => api<PayResponse & { plans: string[] }>('/subscriptions', { method: 'POST', json: { plan, card } }),
  unsubscribe: (plan: string) => api<{ plans: string[]; endsOn: string | null }>(`/subscriptions/${plan}`, { method: 'DELETE' }),
  pay: (bookingId: string, card: string, agreeTerms: boolean) => api<PayResponse>(`/bookings/${bookingId}/pay`, { method: 'POST', json: { card, agreeTerms } }),
  bankCheck: (paymentId: string, approve: boolean) => api<PayResponse>(`/payments/${paymentId}/bank-check`, { method: 'POST', json: { approve } }),
  nextLesson: (bookingId: string, date: string, startTime?: string) => api<Booking>(`/bookings/${bookingId}/next-lesson`, { method: 'POST', json: { date, startTime } }),
  addClass: (h: string, b: { serviceId: string; packageId: string; date: string; startTime: string; place: string }) => api<LessonClassMine[]>(`${me(h)}/classes`, { method: 'POST', json: b }),
  classDone: (id: string) => api<LessonClassMine[]>(`/me/classes/${id}/done`, { method: 'POST' }),
  cancelClass: (id: string) => api<LessonClassMine[]>(`/me/classes/${id}/cancel`, { method: 'POST' }),
  problem: (bookingId: string, note: string) => api<Booking>(`/bookings/${bookingId}/problem`, { method: 'POST', json: { note } }),
  setupBank: (h: string, routing: string, account: string) => api<PayoutsPage>(`/me/profiles/${encodeURIComponent(h)}/payouts/bank`, { method: 'POST', json: { routing, account } }),
  clock: (hours: number) => api<AdminMoney>('/admin/money/clock', { method: 'POST', json: { hours } }),
  waiveLateFee: (bookingId: string) => api<AdminMoney>(`/admin/money/late-fees/${bookingId}/waive`, { method: 'POST' }),
  payoutAction: (bookingId: string, action: 'release' | 'keep' | 'refund', refundCents?: number) => api<AdminMoney>(`/admin/money/payouts/${bookingId}`, { method: 'POST', json: { action, refundCents } }),
  decideDispute: (id: string, outcome: 'won' | 'lost') => api<AdminMoney>(`/admin/money/disputes/${id}`, { method: 'POST', json: { outcome } }),

  // your own profiles
  editProfile: (h: string, b: ProfileEdit) => api<ProfileFull>(me(h), { method: 'PATCH', json: b }),
  addService: (h: string, b: ServiceEdit) => api<ProfileFull>(`${me(h)}/services`, { method: 'POST', json: b }),
  saveService: (h: string, id: string, b: ServiceEdit) => api<ProfileFull>(`${me(h)}/services/${id}`, { method: 'PUT', json: b }),
  deleteService: (h: string, id: string) => api<ProfileFull>(`${me(h)}/services/${id}`, { method: 'DELETE' }),
  upload: async (file: File) => api<{ url: string }>('/uploads', { method: 'POST', json: { dataUrl: await shrink(file) } }),
  addWork: (h: string, b: { mediaUrl: string; caption: string; mediaKind?: 'photo' | 'video' | 'audio'; venueId?: string | null }) =>
    api<ProfileFull>(`${me(h)}/portfolio`, { method: 'POST', json: b }),
  editWork: (id: string, b: { caption?: string; venueId?: string | null; position?: number }) => api<ProfileFull>(`/me/portfolio/${id}`, { method: 'PATCH', json: b }),
  deleteWork: (id: string) => api<ProfileFull>(`/me/portfolio/${id}`, { method: 'DELETE' }),
  addDeal: (h: string, b: DealEdit) => api<ProfileFull>(`${me(h)}/deals`, { method: 'POST', json: b }),
  deleteDeal: (id: string) => api<ProfileFull>(`/me/deals/${id}`, { method: 'DELETE' }),
  addRental: (h: string, b: RentalEdit) => api<ProfileFull>(`${me(h)}/rentals`, { method: 'POST', json: b }),
  editRental: (id: string, b: RentalEdit) => api<ProfileFull>(`/me/rentals/${id}`, { method: 'PUT', json: b }),
  deleteRental: (id: string) => api<ProfileFull>(`/me/rentals/${id}`, { method: 'DELETE' }),
  featuredOptions: (h: string) => api<FeaturedOption[]>(`${me(h)}/featured`),
  feature: (h: string, categoryId: string, weeks: number, card: string) => api<PayResponse & { options: FeaturedOption[] }>(`${me(h)}/featured`, { method: 'POST', json: { categoryId, weeks, card } }),
  unfeature: (h: string, categoryId: string) => api<FeaturedOption[]>(`${me(h)}/featured/${categoryId}`, { method: 'DELETE' }),

  // business tier
  shortlist: (name: string, h: string) => api<Shortlist[]>(sl(name, h), { method: 'POST' }),
  shortlistNote: (name: string, h: string, note: string) => api<Shortlist[]>(sl(name, h), { method: 'PUT', json: { note } }),
  unshortlist: (name: string, h: string) => api<Shortlist[]>(sl(name, h), { method: 'DELETE' }),
  deleteShortlist: (name: string) => api<Shortlist[]>(sl(name), { method: 'DELETE' }),
  setBusy: (h: string, busy: string[]) => api<Availability>(`${me(h)}/availability`, { method: 'PUT', json: { busy } }),
  verification: (h: string) => api<Verification>(`${me(h)}/verification`),
  verifyPhone: (h: string, phone: string) => api<Verification & { demoCode: string }>(`${me(h)}/verification/phone`, { method: 'POST', json: { phone } }),
  confirmPhone: (h: string, code: string) => api<Verification>(`${me(h)}/verification/phone/confirm`, { method: 'POST', json: { code } }),
  verifyId: (h: string) => api<Verification>(`${me(h)}/verification/id`, { method: 'POST' }),
  verifyBusiness: (h: string, number: string) => api<Verification>(`${me(h)}/verification/business`, { method: 'POST', json: { number } }),
  submitVerification: (h: string) => api<Verification>(`${me(h)}/verification/submit`, { method: 'POST' }),
  decideVerification: (h: string, action: 'approve' | 'reject' | 'phone', note?: string) => api<Verification>(`/admin/verifications/${encodeURIComponent(h)}`, { method: 'POST', json: { action, note } }),
  reportThing: (kind: ReportKind, id: string, reason: string, note: string) => kind === 'profile'
    ? api<{ ok: true }>(`/profiles/${encodeURIComponent(id)}/report`, { method: 'POST', json: { reason, note } })
    : api<{ ok: true }>('/reports', { method: 'POST', json: { kind, id, reason, note } }),
  adminSignout: (id: string) => api<AdminAccount>(`/admin/accounts/${encodeURIComponent(id)}/signout`, { method: 'POST' }),
  adminPause: (id: string, paused: boolean, note: string) => api<AdminAccount>(`/admin/accounts/${encodeURIComponent(id)}/pause`, { method: 'POST', json: { paused, note } }),
  adminEmail: (id: string, email: string) => api<AdminAccount>(`/admin/accounts/${encodeURIComponent(id)}/email`, { method: 'PUT', json: { email, confirm: 'CHANGE' } }),
  hideProfile: (h: string, note: string) => api<{ ok: true }>(`/admin/profiles/${encodeURIComponent(h)}/hide`, { method: 'POST', json: { note } }),
  unhideProfile: (h: string) => api<{ ok: true }>(`/admin/profiles/${encodeURIComponent(h)}/unhide`, { method: 'POST' }),
  restore: (to: { bookmark?: string; at?: string }) => api<{ undo: string }>('/admin/backups/restore', { method: 'POST', json: { ...to, confirm: 'RESTORE' } }),
  block: (b: { threadId: string } | { handle: string }) => api<{ ok: true }>('/me/blocks', { method: 'POST', json: b }),
  unblock: (id: string) => api<{ ok: true }>(`/me/blocks/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  report: (h: string, reason: string, note: string) => api<{ ok: true }>(`/profiles/${encodeURIComponent(h)}/report`, { method: 'POST', json: { reason, note } }),
  settleReport: (id: string, action: 'hide' | 'dismiss') => api<Report>(`/admin/reports/${id}`, { method: 'POST', json: { action } }),
  addCategory: (b: { parentId: string | null; name: string; group?: string }) => api<Category>('/admin/categories', { method: 'POST', json: b }),
  editCategory: (id: string, b: { name?: string; active?: boolean }) => api<Category>(`/admin/categories/${id}`, { method: 'PATCH', json: b }),
  invite: (frontend: Frontend, label: string) => api<Invite>('/admin/invites', { method: 'POST', json: { frontend, label } }),
  readNotifications: (ids?: string[]) => api<{ unread: number }>('/notifications/read', { method: 'POST', json: ids ? { ids } : {} }),
  comment: (itemId: string, body: string) => api<PortfolioComment>(`/portfolio/${itemId}/comments`, { method: 'POST', json: { body } }),
  uncomment: (id: string) => api<{ ok: true }>(`/comments/${id}`, { method: 'DELETE' }),
  reply: (postId: string, body: string) => api<Reply>(`/feed/${postId}/replies`, { method: 'POST', json: { body } }),
  applicationStatus: (id: string, status: 'sent' | 'shortlisted' | 'declined') => api<GigApplication>(`/applications/${id}/status`, { method: 'POST', json: { status } }),
};

// ---------- funnel ----------
// One session per tab visit, per front end. The deciding number: talent sign-ups per 100 visits.
let sessionId = '';
export function track(frontend: Frontend, name: FunnelEvent, props?: Record<string, unknown>) {
  if (!sessionId) {
    try { sessionId = sessionStorage.getItem('tt.session') ?? ''; } catch { /* */ }
    if (!sessionId) {
      sessionId = crypto.randomUUID();
      try { sessionStorage.setItem('tt.session', sessionId); } catch { /* */ }
    }
  }
  let invite = new URLSearchParams(location.search).get('invite') ?? undefined;
  try { if (invite) sessionStorage.setItem('tt.invite', invite); else invite = sessionStorage.getItem('tt.invite') ?? undefined; } catch { /* */ }
  api('/events', { method: 'POST', json: { frontend, sessionId, name, invite, props } }).catch(() => { /* never block the person */ });
}

type UsageDay = { day: string; requests: number; starts: number; rowsRead: number; rowsWritten: number };
export interface EmailPrefs { email: string | null; messages: boolean; activity: boolean }

export interface Health {
  limits: { requests: number; rowsRead: number; rowsWritten: number };
  today: UsageDay & { percent: { requests: number; rowsRead: number; rowsWritten: number } };
  days: UsageDay[];
  lastSave: { kinds: number; written: number; rows: number; bytes: number; ms: number };
  bytes: number | null;
  resetsAt: string;
}
