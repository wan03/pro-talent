// Runtime checks for request bodies. Both the fake server and the real backend validate with these.
import { z } from 'zod';
import { FEEDBACK_KINDS, FEEDBACK_STATUSES, FRONTENDS, FUNNEL, LANGUAGE_CODES, LESSON_AGES, LESSON_AGES_OPEN, LESSON_LEVELS, MAX_ADDONS, MAX_ADDON_QTY, MAX_HOURS, LESSON_WHERE, REPORT_REASONS, type FeedbackKind, type FeedbackStatus } from './types.ts';

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const point = z.object({ lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180) });

export const BookingRequestSchema = z.object({
  providerHandle: z.string().min(1),
  serviceId: z.string().min(1),
  packageId: z.string().optional(),
  quantity: z.number().int().min(1).max(50).optional(),
  eventDate: date,
  startTime: z.string().regex(/^\d{2}:\d{2}$/).optional(),
  hours: z.number().positive().max(48).optional(),
  venueId: z.string().optional(),
  address: z.string().max(300).optional(),
  notes: z.string().max(2000).optional(),
  eventPoint: point.optional(),
  travelChoice: z.enum(['client_covers', 'self_covered', 'none']).optional(),
  rentalItemIds: z.array(z.string()).max(20).optional(),
  rentalDays: z.number().int().min(1).max(30).optional(),
  dealId: z.string().optional(),
  bookTrip: z.boolean().optional(),
  classId: z.string().optional(),
  addOns: z.array(z.object({ id: z.string().min(1), qty: z.number().int().min(1).max(MAX_ADDON_QTY).default(1) })).max(MAX_ADDONS).optional(),
});

export const QuoteSchema = z.object({ amountCents: z.number().int().positive(), message: z.string().max(2000).optional() });
export const MessageSchema = z.object({ body: z.string().min(1).max(4000) });
export const ReviewSchema = z.object({ stars: z.number().int().min(1).max(5), body: z.string().min(1).max(4000) });
export const RecommendationSchema = z.object({ body: z.string().min(1).max(2000), venueId: z.string().optional() });
export const PostSchema = z.object({
  categoryId: z.string(), kind: z.enum(['gig_call', 'post', 'question']),
  title: z.string().min(1).max(200), body: z.string().max(4000),
  gigDate: date.optional(), budgetCents: z.number().int().positive().optional(),
});
export const ApplicationSchema = z.object({ profileId: z.string(), message: z.string().max(2000) });
/** How to pay: a test card number (test mode only) or a processor's token from its own card form. */
const method = { card: z.string().regex(/^\d{16}$/).optional(), token: z.string().min(1).max(200).optional() };
const oneMethod = (x: { card?: string; token?: string }) => !!x.card !== !!x.token;
/** agreeTerms: the client ticked the cancellation terms (required; checked by the route so it can say why). */
export const PaySchema = z.object({ ...method, agreeTerms: z.boolean().optional() }).refine(oneMethod, 'Give a card or a token');
export const CancelRequestSchema = z.object({ refundCents: z.number().int().min(0), reason: z.string().trim().min(1).max(500) });
export const SubscribeSchema = z.object({ plan: z.enum(['passport', 'business']), ...method }).refine(oneMethod, 'Give a card or a token');
export const TrackSchema = z.object({
  frontend: z.enum(FRONTENDS), sessionId: z.string().min(8).max(64), name: z.enum(FUNNEL),
  invite: z.string().max(40).optional(), props: z.record(z.string(), z.unknown()).optional(),
});
export const AiSearchSchema = z.object({ query: z.string().min(1).max(500), near: point.optional() });

/** Sign up. One account can both hire and offer; `offer` also creates its first profile. */
/** One to all of the listed languages, each once. */
export const LanguagesSchema = z.array(z.enum(LANGUAGE_CODES as [string, ...string[]])).min(1, 'Pick at least one language').max(LANGUAGE_CODES.length)
  .transform((x) => [...new Set(x)] as (typeof LANGUAGE_CODES)[number][]);
export const ProfileDraftSchema = z.object({
  kind: z.enum(['person', 'business']).default('person'),
  name: z.string().min(2).max(80),
  categorySlug: z.string().min(1),
  headline: z.string().min(2).max(120),
  areaSlug: z.string().optional(),
  fromCents: z.number().int().positive().max(10_000_000).optional(),
  languages: LanguagesSchema.optional(),
});
export const SignupSchema = z.object({
  displayName: z.string().min(2).max(80),
  email: z.string().email().max(200),
  frontend: z.enum(FRONTENDS),
  offer: ProfileDraftSchema.optional(),
});

// ---------- sign-in with an emailed code ----------
const email = z.string().trim().toLowerCase().pipe(z.email().max(200));
export const CodeRequestSchema = z.object({ email });
export const CodeVerifySchema = z.object({
  email,
  code: z.string().regex(/^\d{6}$/),
  /** New here: who they are. Sign-up needs the 18+ confirmation. */
  signup: z.object({
    displayName: z.string().trim().min(2).max(80),
    frontend: z.enum(FRONTENDS),
    adult: z.literal(true),
    offer: ProfileDraftSchema.optional(),
  }).optional(),
});

export const AccountDeleteSchema = z.object({ confirm: z.literal('DELETE') });
/** A new email for the account: a code goes to it, and the change happens when the code comes back. */
export const EmailChangeSchema = z.object({ email: CodeRequestSchema.shape.email });
export const EmailChangeVerifySchema = z.object({ email: CodeRequestSchema.shape.email, code: z.string().regex(/^\d{6}$/) });
export const EmailPrefsSchema = z.object({ messages: z.boolean(), activity: z.boolean() });
/** The languages the app is written in (the UI's i18n and the server's emails). */
export const APP_LANGS = ['en', 'es'] as const;
export type AppLang = (typeof APP_LANGS)[number];
export const LangPrefSchema = z.object({ lang: z.enum(APP_LANGS) });
/** The app's language from a request's x-lang header; English when missing or unknown. */
export const appLangOf = (h: string | null | undefined): AppLang => ((APP_LANGS as readonly string[]).includes(h ?? '') ? h as AppLang : 'en');
export const EmailOffSchema = z.object({ a: z.string().max(100), t: z.string().regex(/^[0-9a-f]{32}$/), topic: z.enum(['messages', 'activity']) });

// ---------- editing your own profile ----------
const money = z.number().int().min(0).max(10_000_000);
export const TravelEditSchema = z.object({
  freeRadiusMi: z.number().int().min(0).max(300),
  feePerMiCents: z.number().int().min(0).max(2000),
  flatFeeCents: money,
  travelMode: z.enum(['client_covers', 'self_covered']),
  selfCoveredUpliftPct: z.number().int().min(0).max(100),
  /** Cities where the profile counts as local. Saved for anyone; counts only with Passport. */
  willTravelCityIds: z.array(z.string()).max(20),
}).partial();
export const ProfileEditSchema = z.object({
  name: z.string().trim().min(2).max(80),
  headline: z.string().trim().min(2).max(120),
  about: z.string().max(3000),
  areaSlug: z.string().nullable(),
  /** From POST /api/uploads, or null to go back to initials. */
  avatarUrl: z.string().max(300).nullable(),
  travel: TravelEditSchema,
  cancelPolicy: z.enum(['flexible', 'moderate', 'strict']),
  languages: LanguagesSchema,
}).partial();
export const PackageEditSchema = z.object({
  name: z.string().trim().min(1).max(80),
  priceCents: z.number().int().positive().max(10_000_000),
  durationMin: z.number().int().positive().max(60 * 24 * 7).nullable(),
  includes: z.array(z.string().trim().min(1).max(160)).max(10),
  lesson: z.object({
    type: z.enum(['single', 'pack', 'group']),
    count: z.number().int().min(1).max(20),
    seats: z.number().int().min(2).max(100).optional(),
  }).refine((x) => (x.type === 'pack' ? x.count >= 2 : x.count === 1), { message: 'A pack has 2 or more lessons; a single lesson or a class has 1', path: ['count'] })
    .refine((x) => x.type !== 'group' || !!x.seats, { message: 'How many seats', path: ['seats'] })
    .nullable().optional(),
  hourly: z.object({ minHours: z.number().int().min(1).max(MAX_HOURS) }).nullable().optional(),
});
export const LessonInfoSchema = z.object({
  level: z.enum(LESSON_LEVELS),
  ages: z.enum(LESSON_AGES).refine((a) => LESSON_AGES_OPEN.includes(a), { message: 'Lessons are for adults 18 and older for now' }),
  where: z.array(z.enum(Object.keys(LESSON_WHERE) as [keyof typeof LESSON_WHERE])).min(1).max(3),
});
export const ServiceEditSchema = z.object({
  categorySlug: z.string().min(1),
  title: z.string().trim().min(2).max(80),
  description: z.string().max(2000),
  pricingMode: z.enum(['packages', 'quote', 'both']),
  fromCents: money,
  attributes: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])),
  /** In order: basic, standard, premium. */
  packages: z.array(PackageEditSchema).max(3),
  kind: z.enum(['gig', 'lesson']).default('gig'),
  lesson: LessonInfoSchema.nullable().optional(),
  instantBook: z.boolean().default(false),
  /** An add-on that was there before keeps its id, so a booking's line still points at it. */
  addOns: z.array(z.object({ id: z.string().optional(), name: z.string().trim().min(1).max(60), priceCents: z.number().int().positive().max(1_000_000), multi: z.boolean().default(false) })).max(MAX_ADDONS).default([]),
}).refine((x) => x.pricingMode === 'quote' || x.packages.length > 0, { message: 'Packages need at least one package', path: ['packages'] })
  .refine((x) => x.kind !== 'lesson' || (!!x.lesson && x.pricingMode === 'packages' && x.packages.every((p) => !!p.lesson)), { message: 'Lessons need the level, who, where, and each option set', path: ['lesson'] })
  .refine((x) => x.kind === 'lesson' || x.packages.every((p) => !p.lesson), { message: 'Lesson options belong to a lesson service', path: ['packages'] })
  .refine((x) => x.kind !== 'lesson' || x.packages.every((p) => !p.hourly), { message: 'Lessons are priced per lesson, not per hour', path: ['packages'] })
  .refine((x) => x.kind !== 'lesson' || x.addOns.length === 0, { message: 'Lessons have no add-ons', path: ['addOns'] })
  .refine((x) => !x.instantBook || x.pricingMode !== 'quote', { message: 'Instant book needs packages with a price', path: ['instantBook'] });
export const ClassNewSchema = z.object({
  serviceId: z.string().min(1), packageId: z.string().min(1),
  date, startTime: z.string().regex(/^\d{2}:\d{2}$/),
  place: z.string().trim().min(2).max(160),
});
export const NextLessonSchema = z.object({ date, startTime: z.string().regex(/^\d{2}:\d{2}$/).optional() });
export const PortfolioAddSchema = z.object({
  mediaUrl: z.string().min(1).max(300),
  mediaKind: z.enum(['photo', 'video', 'audio']).default('photo'),
  caption: z.string().trim().min(1).max(140),
  venueId: z.string().nullable().optional(),
  takenOn: date.nullable().optional(),
});
export const PortfolioEditSchema = z.object({
  caption: z.string().trim().min(1).max(140),
  venueId: z.string().nullable(),
  /** New position in the list, 0 = first. */
  position: z.number().int().min(0),
}).partial();
/** Prototype upload: a data URL (the browser shrinks the picture first). The real backend takes the file to R2. */
export const UploadSchema = z.object({
  dataUrl: z.string().regex(/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/).max(1_500_000),
});

// ---------- business tier ----------
export const ShortlistNoteSchema = z.object({ note: z.string().max(1000) });
export const ApplicationStatusSchema = z.object({ status: z.enum(['sent', 'shortlisted', 'declined']) });

// ---------- talent-side money features ----------
export const DealEditSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('bundle'), serviceId: z.string().min(1), buy: z.number().int().min(2).max(10), pay: z.number().int().min(1).max(9), endsOn: date.nullable().optional() }),
  z.object({ kind: z.literal('percent_off'), serviceId: z.string().nullable().optional(), pct: z.number().int().min(5).max(50), endsOn: date.nullable().optional() }),
  z.object({ kind: z.literal('member_only'), serviceId: z.string().nullable().optional(), pct: z.number().int().min(5).max(50), endsOn: date.nullable().optional() }),
]).refine((d) => d.kind !== 'bundle' || d.pay < d.buy, { message: 'Pay for fewer than you get.', path: ['pay'] });
export const RentalEditSchema = z.object({
  categoryId: z.string().min(1),
  name: z.string().trim().min(2).max(80),
  description: z.string().max(600).default(''),
  dayPriceCents: z.number().int().min(100).max(1_000_000),
  depositCents: z.number().int().min(0).max(5_000_000).default(0),
  quantity: z.number().int().min(1).max(100).default(1),
});
export const FeatureBuySchema = z.object({ categoryId: z.string().min(1), weeks: z.number().int().min(1).max(8), ...method }).refine(oneMethod, 'Give a card or a token');
export const BankCheckSchema = z.object({ approve: z.boolean() });
export const BankSchema = z.object({ routing: z.string().regex(/^\d{9}$/), account: z.string().regex(/^\d{4,17}$/) });
export const ProblemSchema = z.object({ note: z.string().min(1).max(2000) });
export const ClockSchema = z.object({ hours: z.number().int().min(1).max(24 * 90) });
/** refundCents: give back only this much (the rest of the hold is then released or kept); left out, all that's left. */
export const PayoutActionSchema = z.object({ action: z.enum(['release', 'keep', 'refund']), refundCents: z.number().int().positive().max(100_000_000).optional() });
export const DisputeDecisionSchema = z.object({ outcome: z.enum(['won', 'lost']) });
export const NotificationsReadSchema = z.object({ ids: z.array(z.string()).max(200).optional() });
export const InviteSchema = z.object({ frontend: z.enum(FRONTENDS), label: z.string().trim().min(2).max(60) });
export const AvailabilitySchema = z.object({ busy: z.array(date).max(400) });
export const ReportSchema = z.object({ reason: z.enum(Object.keys(REPORT_REASONS) as [keyof typeof REPORT_REASONS]), note: z.string().max(1000).default('') });
export const ContentReportSchema = ReportSchema.extend({ kind: z.enum(['message', 'review', 'photo']), id: z.string().min(1).max(64) });
/** Block the other person in a conversation, or a profile's owner. */
export const BlockSchema = z.union([z.object({ threadId: z.string().min(1).max(64) }), z.object({ handle: z.string().min(1).max(80) })]);
/** Restoring the database: to a bookmark or a time, and typed out so it can't happen by a slip. */
export const RestoreSchema = z.object({
  bookmark: z.string().min(1).max(200).optional(), at: z.iso.datetime().optional(), confirm: z.literal('RESTORE'),
}).refine((x) => !!x.bookmark !== !!x.at, { message: 'Give a backup point or a time, not both.' });
export const AccountPauseSchema = z.object({ paused: z.boolean(), note: z.string().trim().max(300).default('') });
/** The team sets an account's email (giving a hacked account back to its owner): typed out, since it moves sign-in. */
export const AdminEmailSchema = z.object({ email: z.email().max(254).transform((x) => x.toLowerCase()), confirm: z.literal('CHANGE') });
export const ProfileHideSchema = z.object({ note: z.string().trim().min(3).max(300) });
export const ReportActionSchema = z.object({ action: z.enum(['hide', 'dismiss']) });
export const CategoryNewSchema = z.object({ parentId: z.string().nullable(), name: z.string().trim().min(2).max(60), group: z.enum(['creative', 'nightlife', 'vendor']).optional() });
export const CategoryEditSchema = z.object({ name: z.string().trim().min(2).max(60).optional(), active: z.boolean().optional(), sort: z.number().int().min(0).max(999).optional() });
export const PhoneSchema = z.object({ phone: z.string().regex(/^\+?1?[\s.-]?\(?\d{3}\)?[\s.-]?\d{3}[\s.-]?\d{4}$/, 'A US phone number') });
export const PhoneCodeSchema = z.object({ code: z.string().regex(/^\d{6}$/) });
export const SunbizSchema = z.object({ number: z.string().trim().regex(/^[A-Z]\d{11}$|^[A-Z]\d{5,11}$/i, 'A Sunbiz document number, like L21000123456') });
export const VerifyDecisionSchema = z.object({ action: z.enum(['approve', 'reject', 'phone']), note: z.string().max(500).optional() });

// ---------- tester feedback ----------
const short = (n: number) => z.string().max(n);
const scalar = z.union([z.string().max(300), z.number(), z.boolean(), z.null()]);
export const FeedbackInSchema = z.object({
  testerId: z.string().min(6).max(64), testerName: z.string().trim().max(60),
  kind: z.enum(Object.keys(FEEDBACK_KINDS) as [FeedbackKind, ...FeedbackKind[]]).nullable(),
  face: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4), z.literal(5)]).nullable(),
  text: z.string().max(5000),
  moment: short(60).nullable(),
  where: z.object({ screen: short(40), label: short(300), route: short(600), ids: z.record(short(40), short(120)), state: z.record(short(40), scalar) }),
  trail: z.object({
    steps: z.array(z.object({ at: z.number(), kind: z.enum(['page', 'press', 'choose', 'send', 'persona', 'moment']), text: short(200) })).max(60),
    calls: z.array(z.object({ at: z.number(), method: short(8), path: short(300), status: z.number().int(), code: short(60).nullable(), ms: z.number() })).max(60),
    errors: z.array(z.object({ at: z.number(), kind: z.enum(['shown', 'page']), text: short(400) })).max(30),
  }),
  device: z.object({ userAgent: short(400), width: z.number(), height: z.number(), pixelRatio: z.number(), touch: z.boolean(), theme: z.enum(['light', 'dark']), language: short(20), timeZone: short(60) }),
  frontend: z.enum(FRONTENDS), build: short(80), near: short(60).nullable(),
  onScreenMs: z.number().min(0), visitMs: z.number().min(0),
  pointed: z.object({ selector: short(400), text: short(200), rect: z.object({ x: z.number(), y: z.number(), w: z.number(), h: z.number() }) }).nullable(),
  // About 1.5 MB of JPEG and about 2 minutes of compressed voice.
  // Only the formats the app makes: no SVG or HTML, which a browser could run.
  screenshot: z.string().regex(/^data:image\/(png|jpeg|webp)[;,]/).max(2_000_000).nullable(),
  voice: z.object({ dataUrl: z.string().regex(/^data:audio\/(webm|mp4|ogg)[;,]/).max(3_000_000), seconds: z.number().min(0).max(180) }).nullable(),
}).refine((x) => x.text.trim() || x.face || x.voice, { message: 'Say something, pick a face, or record a note' });
export const FeedbackUpdateSchema = z.object({ status: z.enum(Object.keys(FEEDBACK_STATUSES) as [FeedbackStatus, ...FeedbackStatus[]]).optional(), teamNote: z.string().max(2000).optional() });
