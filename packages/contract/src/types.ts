// The API contract: shapes the fake server returns today and the real backend returns later.
// Money is integer cents (USD). Dates are ISO strings. Points are { lat, lng }.

import type { CancelPolicy, CancelPolicyCode, CancelTerms } from './cancel.ts';

export type Id = string;
export type Cents = number;

export interface Point { lat: number; lng: number }

export const FRONTENDS = ['artist', 'nightlife', 'local', 'pro', 'linked'] as const;
export type Frontend = (typeof FRONTENDS)[number];

// ---------- places ----------

export interface City { id: Id; slug: string; name: string; state: string; center: Point; launched: boolean }
export interface Area { id: Id; cityId: Id; slug: string; name: string; center: Point }
/** A real place. Facts only: never invented reviews or claims about it. */
export interface Venue { id: Id; name: string; cityId: Id; areaId: Id | null; kind: string; claimedProfileId: Id | null }

// ---------- categories ----------

export type CategoryGroup = 'creative' | 'nightlife' | 'vendor';
export interface CategoryAttribute {
  key: string; label: string;
  type: 'enum' | 'bool' | 'number';
  options?: string[];
}
export interface Category {
  id: Id; parentId: Id | null; slug: string; name: string;
  group: CategoryGroup; sort: number; attributes: CategoryAttribute[];
  /** false: kept for existing services, hidden from pickers and browsing. */
  active?: boolean;
}

// ---------- profiles ----------

export type ProfileKind = 'person' | 'business';
export type ProfileStatus = 'seed' | 'claimed' | 'active' | 'hidden';
export type TravelMode = 'client_covers' | 'self_covered';

export interface TravelPolicy {
  freeRadiusMi: number;
  feePerMiCents: Cents;
  flatFeeCents: Cents;
  /** Extra cities where this profile counts as local. Needs Passport. */
  willTravelCityIds: Id[];
  travelMode: TravelMode;
  /** When the talent covers their own trip, their prices go up by this much. */
  selfCoveredUpliftPct: number;
}

export interface Package {
  id: Id; serviceId: Id; tier: 'basic' | 'standard' | 'premium';
  name: string; priceCents: Cents; durationMin: number | null; includes: string[];
  /** Lessons only: what this option is. The price is for the whole option (a pack of 4 costs priceCents). */
  lesson?: LessonOption | null;
  /** Priced per hour (gigs only): priceCents is the rate, and the client books at least minHours, up to MAX_HOURS. */
  hourly?: { minHours: number } | null;
}
/** The most hours one booking of an hourly package can be. */
export const MAX_HOURS = 24;

// ---------- lessons ----------
// A lesson service is taught by the same talent (a DJ teaching DJing). It books and pays like any booking; a pack pays
// the teacher one lesson at a time as each is marked done, and a group class is a dated session with seats.

export type LessonType = 'single' | 'pack' | 'group';
export interface LessonOption {
  type: LessonType;
  /** Lessons in it: 1 for a single lesson or a group class, 2-20 for a pack. */
  count: number;
  /** Group class: the most students in one class. */
  seats?: number;
}
/** Languages a profile can list, with each one's own name. Search filters on them (PRD-4). */
export const LANGUAGES = {
  en: { name: 'English', own: 'English' }, es: { name: 'Spanish', own: 'Español' }, pt: { name: 'Portuguese', own: 'Português' },
  fr: { name: 'French', own: 'Français' }, ht: { name: 'Haitian Creole', own: 'Kreyòl ayisyen' }, it: { name: 'Italian', own: 'Italiano' },
  ar: { name: 'Arabic', own: 'العربية' }, zh: { name: 'Chinese', own: '中文' }, vi: { name: 'Vietnamese', own: 'Tiếng Việt' },
  ru: { name: 'Russian', own: 'Русский' }, tl: { name: 'Tagalog', own: 'Tagalog' }, de: { name: 'German', own: 'Deutsch' },
} as const;
export type LanguageCode = keyof typeof LANGUAGES;
export const LANGUAGE_CODES = Object.keys(LANGUAGES) as LanguageCode[];
/** What a profile speaks when nobody said: English. */
export const DEFAULT_LANGUAGES: LanguageCode[] = ['en'];
export const isLanguage = (x: unknown): x is LanguageCode => typeof x === 'string' && x in LANGUAGES;

export const LESSON_LEVELS = ['Beginner', 'Intermediate', 'Advanced', 'All levels'] as const;
export const LESSON_AGES = ['Kids', 'Teens', 'Adults', 'All ages'] as const;
export type LessonAge = (typeof LESSON_AGES)[number];
/** Who a lesson can be for now: adults only at launch; lessons for children come later with a parent's consent step. */
export const LESSON_AGES_OPEN: readonly LessonAge[] = ['Adults'];
export const LESSON_WHERE = { studio: 'At their place', student: 'At yours', online: 'Online' } as const;
export type LessonWhere = keyof typeof LESSON_WHERE;
export interface LessonInfo { level: (typeof LESSON_LEVELS)[number]; ages: LessonAge; where: LessonWhere[] }

/** One group class on one day. Students book a seat; it pays like a booking, with no accept step. */
export interface LessonClass {
  id: Id; profileId: Id; serviceId: Id; packageId: Id;
  date: string; startTime: string; durationMin: number | null;
  /** Where it happens, in words ("My studio in Seminole Heights", "Online, link in messages"). */
  place: string;
  seats: number; seatsTaken: number; priceCents: Cents;
  status: 'open' | 'done' | 'cancelled';
  title: string;
}
/** The teacher's own view: who holds a seat. */
export interface LessonClassMine extends LessonClass { students: { bookingId: Id; name: string; paid: boolean }[] }
/** Progress of a lesson booking. A pack has several; the teacher marks each one done. */
export interface LessonProgress { total: number; done: number; next: { date: string; startTime: string | null } | null }

export type PricingMode = 'packages' | 'quote' | 'both';
export type ServiceKind = 'gig' | 'lesson';
export interface Service {
  id: Id; profileId: Id; categoryId: Id; title: string; description: string;
  pricingMode: PricingMode; fromCents: Cents;
  attributes: Record<string, string | number | boolean>;
  packages: Package[];
  /** Missing means 'gig' (everything made before lessons). */
  kind?: ServiceKind;
  lesson?: LessonInfo | null;
  /** The talent's choice: a free date books at once and goes straight to paying, with no accept step. Packages only. */
  instantBook?: boolean;
  /** Priced extras a client can add to any package (gigs only): an extra hour, editing, a second shooter. */
  addOns?: AddOn[];
}

/** One extra on a service. `multi`: the client can take more than one (extra hours), up to MAX_ADDON_QTY. */
export interface AddOn { id: Id; name: string; priceCents: Cents; multi?: boolean }
export const MAX_ADDONS = 6;
export const MAX_ADDON_QTY = 10;

/** An instant booking holds the day this long for the client to pay; unpaid, it lets the day go. */
export const INSTANT_HOLD_HOURS = 2;

export type MediaKind = 'photo' | 'video' | 'audio';
export interface PortfolioItem {
  id: Id; profileId: Id; serviceId: Id | null; mediaKind: MediaKind;
  /** Taken down by the team after a report: never sent out. */
  hidden?: boolean;
  /** null until real media exists; front ends draw a placeholder. */
  mediaUrl: string | null; caption: string; venueId: Id | null; takenOn: string | null;
  commentCount: number;
}

/** A comment on a work piece. Anyone signed in can comment; the work's owner sees them all. */
export interface PortfolioComment {
  id: Id; itemId: Id; body: string; at: string;
  authorName: string; authorHandle: string | null; mine: boolean;
}

export interface Deal {
  id: Id; profileId: Id; serviceId: Id | null;
  kind: 'bundle' | 'percent_off' | 'member_only';
  title: string;
  /** bundle: buy `buy`, pay for `pay`. percent_off: `pct`. member_only: `pct` for Passport/Business members. */
  terms: { buy?: number; pay?: number; pct?: number };
  startsOn: string; endsOn: string | null;
}

export interface RentalItem {
  id: Id; profileId: Id; categoryId: Id; name: string; description: string;
  dayPriceCents: Cents; depositCents: Cents; quantity: number;
}

/** What the viewer may do with a profile, decided by distance and Passport. */
export type Access = 'local' | 'preview';

export interface ProfileCard {
  id: Id; handle: string; kind: ProfileKind; name: string; headline: string;
  cityId: Id; areaId: Id | null; categoryIds: Id[];
  fromCents: Cents | null; rating: number | null; reviewCount: number; recommendationCount: number;
  distanceMi: number; access: Access; featured: boolean; hasDeal: boolean; verified: boolean;
  avatarUrl: string | null; seed: boolean;
  /** Offers lessons. */
  teaches?: boolean;
  /** Languages they work in, English first when listed. */
  languages: LanguageCode[];
}

/** What a new profile needs before people can book it (launch plan PRD-1), in the order the owner is asked. */
export const BOOKABLE_STEPS = ['price', 'area', 'photo', 'payouts'] as const;
export type BookableStep = (typeof BOOKABLE_STEPS)[number];
/** Only its owner sees this. */
export interface ProfileSetup { missing: BookableStep[]; bookableAt: string | null }

export interface ProfileFull extends ProfileCard {
  about: string;
  /** Owner only: what's left before people can book it. */
  setup?: ProfileSetup;
  services: Service[];
  travel: TravelPolicy;
  portfolio: PortfolioItem[];
  deals: Deal[];
  rentals: RentalItem[];
  /** Paid gigs this pro cancelled in the last PRO_CANCEL_WINDOW_DAYS days. */
  proCancels?: number;
  hasPassport: boolean;
  /** Gigs: the cancellation preset the pro picked. */
  cancelPolicy: CancelPolicyCode;
  /** Group classes still to come. */
  classes: LessonClass[];
}

/** Outside the radius without Passport: enough to want it, not enough to contact. */
export interface ProfilePreview extends ProfileCard {
  access: 'preview';
  portfolio: PortfolioItem[]; // first 3 only
  lockedReason: 'outside_radius';
}

// ---------- trust ----------

export interface Review {
  id: Id; bookingId: Id; profileId: Id; authorName: string;
  stars: 1 | 2 | 3 | 4 | 5; body: string; createdAt: string; serviceTitle: string;
}
export interface Recommendation {
  id: Id; profileId: Id; authorName: string; authorHandle: string | null;
  body: string; venueId: Id | null; createdAt: string;
}

// ---------- community ----------

export type PostKind = 'gig_call' | 'post' | 'question';
export interface Post {
  id: Id; categoryId: Id; cityId: Id; kind: PostKind;
  authorName: string; authorHandle: string | null;
  title: string; body: string; gigDate: string | null; budgetCents: Cents | null;
  replyCount: number; applicationCount: number; createdAt: string;
  /** True when the viewer wrote it (they can see who applied, with Business). */
  mine?: boolean;
}

// ---------- booking and pricing ----------

export type BookingStatus =
  | 'requested' | 'quoted' | 'accepted' | 'confirmed' | 'completed'
  | 'declined' | 'cancelled' | 'expired';

export type LineKind =
  | 'package' | 'quote' | 'addon' | 'travel_fee' | 'flight' | 'hotel' | 'rental'
  | 'deal_discount' | 'platform_fee';

export interface BookingLine {
  kind: LineKind;
  /** In English, as it was priced. Screens and emails build theirs from `of` in the reader's language (lineLabel). */
  label: string;
  amountCents: Cents; refId?: Id;
  /** What the label says, in parts: a count (quantity, miles, days, nights or percent) and the name it counts. Lines
   * priced before 2026-12-23 have none and show `label`. */
  of?: { n?: number; name?: string; hourly?: boolean; travelIncluded?: boolean; trip?: boolean };
}

export interface PriceBreakdown {
  lines: BookingLine[];
  /** What the talent receives (service + travel fee + rentals they own - deal discount). */
  providerCents: Cents;
  /** Our service fee, paid by the requester on top (Fiverr-style). */
  platformFeeCents: Cents;
  /** Flight + hotel booked through us. */
  tripCents: Cents;
  totalCents: Cents;
}

export interface TravelOffer {
  originCityId: Id; destCityId: Id; flightCents: Cents; hotelCents: Cents; nights: number;
  provider: 'concourse'; cutCents: Cents;
}

export interface BookingRequest {
  providerHandle: string;
  serviceId: Id;
  packageId?: Id;
  /** For bundles: how many (e.g. 3 edits). */
  quantity?: number;
  eventDate: string;          // YYYY-MM-DD
  startTime?: string;         // HH:MM
  hours?: number;
  /** Extras from the service's add-ons, with how many of each (1 unless the add-on allows more). */
  addOns?: { id: Id; qty: number }[];
  venueId?: Id;
  address?: string;
  notes?: string;
  /** Where the event is; defaults to the venue's city. */
  eventPoint?: Point;
  travelChoice?: 'client_covers' | 'self_covered' | 'none';
  rentalItemIds?: Id[];
  rentalDays?: number;
  dealId?: Id;
  bookTrip?: boolean;
  /** A seat in this group class (the date and time come from the class). */
  classId?: Id;
}

export interface Booking {
  id: Id; status: BookingStatus; requesterName: string;
  providerProfileId: Id; serviceId: Id; packageId: Id | null;
  requestKind: 'package' | 'quote';
  eventDate: string; startTime: string | null; hours: number | null;
  venueId: Id | null; address: string | null; notes: string | null;
  price: PriceBreakdown | null; // null for a quote request until quoted
  threadId: Id; createdAt: string;
  providerName: string; providerHandle: string; serviceTitle: string; packageName: string | null;
  /** The money side, shown to the two people on the booking. Null before anything is paid. */
  money?: BookingMoney | null;
  /** Lessons only. */
  lessons?: LessonProgress | null;
  classId?: Id | null;
  kind?: ServiceKind;
  /** Gigs: the cancellation terms — those it was paid under, or the pro's current preset before paying. */
  cancelTerms?: CancelTerms | null;
  /** When the client ticked the cancellation terms before paying, and which version of them. */
  termsAgreed?: { at: string; version: string } | null;
  /** An open request to cancel on other terms (paid gigs). */
  cancelRequest?: CancelRequest | null;
  /** Who ended a paid booking, and whether the other side agreed to the terms. */
  cancelledBy?: 'client' | 'talent' | null;
  cancelAgreed?: boolean;
  cancelledAt?: string | null;
  /** The talent cancelled a paid gig close to the date: the flat fee they owe, and whether the team waived it. */
  lateCancelFee?: { cents: Cents; at: string; waived?: boolean } | null;
  /** Booked with instant book: no accept step, and the day is held until `payBy` for the client to pay. */
  instant?: boolean;
  payBy?: string | null;
}

export interface CancelRequest {
  by: 'client' | 'talent';
  /** How much of the pro's price goes back to the client. The trip fee always goes back; our fee follows the usual rule. */
  refundCents: Cents;
  reason: string; at: string;
  /** No answer by then counts as yes. */
  answerBy: string;
}

// ---------- business tier ----------

export interface ShortlistItem { profileId: Id; note: string; addedAt: string; profile: ProfileCard }
export interface Shortlist { id: Id; name: string; items: ShortlistItem[] }
export type ApplicationStatus = 'sent' | 'shortlisted' | 'declined' | 'booked';
export interface GigApplication { id: Id; postId: Id; profileId: Id; message: string; status: ApplicationStatus; at: string; profile: ProfileCard }

// ---------- money features ----------

export interface Plan { code: 'passport' | 'business'; name: string; priceCents: Cents; period: 'month'; perks: string[] }

// ---------- search ----------

export interface SearchQuery {
  q?: string;
  category?: string;      // slug, includes subcategories
  near?: Point;
  maxPriceCents?: Cents;
  attrs?: Record<string, string>;
  sort?: 'best' | 'nearest' | 'price' | 'rating';
  includePreview?: boolean; // also return beyond-radius results as previews
  limit?: number;
  /** Only people who teach. */
  lessons?: boolean;
}
export interface SearchResult {
  results: ProfileCard[];
  featured: ProfileCard[];
  viewer: { point: Point; source: ViewerSource; radiusMi: number; hasPassport: boolean };
  /** AI search: how the plain-English query was read. */
  interpreted?: { category?: string; maxPriceCents?: Cents; attrs?: Record<string, string>; lang?: LanguageCode; area?: string; date?: string; sort?: string; verified?: boolean; hasDeal?: boolean; cityId?: string; lessons?: boolean; text: string };
}
export type ViewerSource = 'override' | 'device' | 'ip' | 'home' | 'default';

// ---------- measurement ----------

export const FUNNEL = ['visit', 'search', 'profile_view', 'signup', 'booking_request'] as const;
export type FunnelEvent = (typeof FUNNEL)[number];
export interface TrackEvent { frontend: Frontend; sessionId: string; name: FunnelEvent; invite?: string; props?: Record<string, unknown> }

// ---------- meta ----------

export interface Meta { radiusMi: number; platformFeePct: number; plans: Plan[]; frontends: readonly Frontend[] }

/** Featured placement: a few paid spots at the top of a subcategory in one city. Price is an idea, nothing is charged yet. */
export const FEATURED_SLOTS_PER_CATEGORY = 3;
export const FEATURED_WEEK_CENTS = 2500;
export interface FeaturedOption {
  categoryId: Id; categoryName: string; cityId: Id;
  taken: number; slots: number; weekCents: Cents;
  /** Set when this profile holds a spot here. */
  mine: { endsOn: string; position: number } | null;
}

/** Something that happened to you: a request, a reply, a comment. `link` is a front-end route. */
export type NotificationKind = 'booking' | 'message' | 'application' | 'reply' | 'comment' | 'recommendation' | 'review' | 'alert';
export interface Notification { id: Id; kind: NotificationKind; text: string; link: string; at: string; read: boolean }

/** One link per front end (or per group of people): visits that arrive with ?invite=code are counted under it. */
export interface Invite { code: string; frontend: Frontend; label: string; createdAt: string }
/** The funnel for one front end or one invite, counted in sessions (one visit to one front end). */
export interface FunnelRow {
  visits: number; searches: number; profileViews: number; signups: number; talentSignups: number; bookingRequests: number;
  /** The deciding number: talent sign-ups per 100 visits. */
  talentPer100: number;
}
/** New profiles since launch: how long from starting one to bookable, and where the rest stopped. */
export interface Onboarding {
  started: number; bookable: number;
  /** Became bookable within 10 minutes of being started. */
  under10: number;
  medianMinutes: number | null;
  /** Not bookable yet, by the first step still missing. */
  stuckAt: Record<BookableStep, number>;
}

export interface Results {
  since: string;
  onboarding: Onboarding;
  frontends: (FunnelRow & { frontend: Frontend })[];
  invites: (FunnelRow & Invite)[];
}

/** Days someone can't take work. The public sees only `busy`; the owner also sees which days they marked and which are booked. */
export interface Availability { busy: string[]; manual?: string[]; booked?: string[] }

/** Profile guidelines: what a report can be about. */
export const REPORT_REASONS = {
  fake: 'Fake, or not who they say they are',
  not_professional: 'Not professional (dating, personal, off-topic)',
  inappropriate: 'Inappropriate photos or words',
  spam: 'Spam or selling something else',
  safety: 'Safety concern or scam',
} as const;
export type ReportReason = keyof typeof REPORT_REASONS;
/** What can be reported. */
export const REPORT_KINDS = ['profile', 'message', 'review', 'photo'] as const;
export type ReportKind = (typeof REPORT_KINDS)[number];
/** The reasons that make sense for each kind, in the order the form lists them. */
export const REPORT_REASONS_FOR: Record<ReportKind, readonly ReportReason[]> = {
  profile: ['fake', 'not_professional', 'inappropriate', 'spam', 'safety'],
  message: ['inappropriate', 'spam', 'safety'],
  review: ['fake', 'inappropriate', 'spam'],
  photo: ['inappropriate', 'not_professional', 'spam'],
};
export interface Report {
  id: Id; kind: ReportKind;
  /** Plain words for the reported thing: "Message from Ana", "Review of DJ Mango". */
  what: string;
  /** The words or caption reported, for the team to judge without opening it. */
  excerpt: string | null;
  /** The photo itself, when a photo was reported. */
  mediaUrl: string | null;
  /** Where to look: the profile page, for every kind but messages (which only the two people see). */
  profileHandle: string | null;
  reason: ReportReason; note: string;
  reporterName: string; at: string; status: 'open' | 'hidden' | 'dismissed';
  /** Open reports on the same thing from different people. */
  openOnTarget: number; targetHidden: boolean;
}
/** Team → People: one account, for helping its owner (a hacked account, a wrong email, a refund). */
export interface AdminAccount {
  id: Id; displayName: string; email: string | null; isAdmin: boolean;
  /** Set while the team has stopped sign-in to it. */
  pausedAt: string | null; pausedNote: string | null; deletedAt: string | null;
  profiles: { handle: string; name: string; status: string }[];
  /** Devices signed in right now. */
  sessions: number;
  bookings: { asClient: number; asTalent: number };
}
/** A moment the database can be put back to (Team → Health). */
export interface BackupPointView { n: number; at: string; reason: string; bookmark: string | null }
/** Someone you blocked. */
export interface Blocked { id: Id; name: string; at: string }

/**
 * How a profile earns the Verified badge: phone confirmed, then identity (ID + selfie through Stripe Identity, ~$1.50
 * a check, paid by us) for a person, or the Florida business registry (Sunbiz) for a business; then the team approves.
 */
export interface Verification {
  status: 'none' | 'pending' | 'verified' | 'rejected';
  phoneConfirmed: boolean; idChecked: boolean; businessChecked: boolean;
  /** Last 4 digits only; the number itself never leaves the server. */
  phoneLast4: string | null; sunbizNumber: string | null;
  note: string | null; submittedAt: string | null;
  /** How the phone is confirmed: a texted code, or (until an SMS service is connected) the team calls the number. */
  phoneCheck: 'code' | 'team';
  /** The ID and selfie check: simulated in the demo, off on the live site until Stripe Identity is connected. */
  idCheck: 'demo' | 'off';
}
export interface VerificationQueueItem extends Verification {
  profile: { handle: string; name: string; kind: ProfileKind; headline: string };
  /** The whole number, for the team to call. Only the team's queue has it. */
  phone: string | null;
}

// ---------- payments ----------
// The site takes the money, holds it until the job is done, then pays the talent. All of it runs on the fake
// processor until real payments are switched on; `livemode` says which, and the site shows a TEST banner when false.

export interface TestCard { number: string; label: string; brand: string }
export interface PaymentsMode {
  livemode: boolean; provider: string;
  /** Only in test mode: the cards testers pick from. */
  testCards: TestCard[];
  testBank: { routing: string; account: string } | null;
  releaseHours: number;
  cancelPolicies: CancelPolicy[];
  refundFeeOnClientCancel: boolean;
  /** Lessons: a student cancelling within this many hours of the next lesson pays for that lesson. */
  lessonCancelHours?: number;
}
export type PaymentStatus = 'needs_bank_check' | 'paid' | 'failed' | 'refunded' | 'partly_refunded';
export interface PaymentView {
  id: Id; purpose: 'booking' | 'subscription' | 'featured'; description: string;
  status: PaymentStatus; amountCents: Cents; refundedCents: Cents;
  card: { brand: string; last4: string } | null; failure: string | null; createdAt: string; livemode: boolean;
}
export type PayoutStatus = 'waiting_for_job' | 'scheduled' | 'on_hold' | 'paid' | 'cancelled';
export interface PayoutView {
  id: Id; bookingId: Id; amountCents: Cents; status: PayoutStatus;
  /** For a lesson pack paid one lesson at a time: "Lesson 2 of 4". */
  label?: string | null;
  releaseAt: string | null; paidAt: string | null; holdReason: 'problem' | 'dispute' | null; reversedCents: Cents;
  /** Taken out of it for a late-cancel fee they owed. */
  deductedCents?: Cents;
}
export interface BookingMoney {
  payment: PaymentView | null;
  /** The talent's side; the client sees when the talent gets paid too. */
  payout: PayoutView | null;
  /** Every part of the talent's pay: one for a gig, one per lesson for a pack. */
  payouts?: PayoutView[];
  /** The client can still say something went wrong (until the talent is paid). */
  canReportProblem: boolean;
}
export interface PayResult { payment: PaymentView; booking?: Booking }
export interface PayoutsPage {
  payee: { ready: boolean; bankLast4: string | null } | null;
  payouts: (PayoutView & { serviceTitle: string; eventDate: string; clientName: string })[];
  totals: { waiting: Cents; scheduled: Cents; onHold: Cents; paid: Cents };
}
export interface SubscriptionView { plan: Plan['code']; status: 'incomplete' | 'active' | 'past_due' | 'ended'; periodEnd: string; cancelAtPeriodEnd: boolean; priceCents: Cents; card: { brand: string; last4: string } | null }
export interface MoneyPage { payments: PaymentView[]; subscriptions: SubscriptionView[] }
export interface AdminMoney {
  livemode: boolean; provider: string;
  /** The fake clock (test mode can move it forward). */
  clock: string; clockAheadHours: number;
  reconcile: { ledgerCents: Cents; processorCents: Cents; matches: boolean };
  balances: Record<string, Cents>;
  payments: (PaymentView & { payerName: string; bookingId: Id | null })[];
  payouts: (PayoutView & { talentName: string; handle: string })[];
  disputes: { id: Id; reason: string; amountCents: Cents; status: 'open' | 'won' | 'lost'; openedAt: string; bookingId: Id | null; payerName: string }[];
  entries: { id: Id; at: string; memo: string; lines: { account: string; amountCents: Cents }[] }[];
  /** Late-cancel fees talent still owe, newest first, for the team to waive if they see a reason. */
  lateFees: { bookingId: Id; talentName: string; handle: string; eventDate: string; cents: Cents; owedNowCents: Cents; at: string }[];
}

// ---------- tester feedback (docs/feedback.md) ----------
export const FEEDBACK_KINDS = { bug: 'Bug', confusing: 'Confusing', idea: 'Idea', like: 'Like it' } as const;
export type FeedbackKind = keyof typeof FEEDBACK_KINDS;
/** 1 = very unhappy … 5 = very happy. */
export type FeedbackFace = 1 | 2 | 3 | 4 | 5;
export const FEEDBACK_STATUSES = { new: 'New', seen: 'Seen', fixed: 'Fixed', wont_fix: "Won't fix", talk: 'Need to talk' } as const;
export type FeedbackStatus = keyof typeof FEEDBACK_STATUSES;

/** Where the tester is, as the screen describes itself. */
export interface FeedbackWhere {
  /** A stable screen key: 'booking', 'profile', 'search'… */
  screen: string;
  /** The sentence a person reads: "Booking page · DJ Mango · Pack of 5 · Paid and confirmed". */
  label: string;
  /** The address after #, with its query. */
  route: string;
  /** Things on screen, by id: bookingId, profileHandle, classId… */
  ids: Record<string, string>;
  /** What matters on this screen right now: status, step, tab, filters. */
  state: Record<string, string | number | boolean | null>;
}
export interface FeedbackStep { at: number; kind: 'page' | 'press' | 'choose' | 'send' | 'persona' | 'moment'; text: string }
export interface FeedbackCall { at: number; method: string; path: string; status: number; code: string | null; ms: number }
export interface FeedbackError { at: number; kind: 'shown' | 'page'; text: string }
export interface FeedbackDevice {
  userAgent: string; width: number; height: number; pixelRatio: number; touch: boolean; theme: 'light' | 'dark';
  language: string; timeZone: string;
}
export interface FeedbackPointed { selector: string; text: string; rect: { x: number; y: number; w: number; h: number } }

/** What the browser sends. The server adds who is signed in, a copy of the things on screen, and the version. */
export interface FeedbackIn {
  testerId: string; testerName: string;
  kind: FeedbackKind | null; face: FeedbackFace | null; text: string;
  /** Set when the note answers a "How was that?" after a key moment. */
  moment: string | null;
  where: FeedbackWhere;
  /** Times are ms before the note was sent (0 = now), newest last. */
  trail: { steps: FeedbackStep[]; calls: FeedbackCall[]; errors: FeedbackError[] };
  device: FeedbackDevice;
  frontend: Frontend; build: string;
  near: string | null;
  onScreenMs: number; visitMs: number;
  pointed: FeedbackPointed | null;
  /** JPEG data URL of what they saw, private fields blurred. */
  screenshot: string | null;
  voice: { dataUrl: string; seconds: number } | null;
}
export interface FeedbackNote extends Omit<FeedbackIn, 'screenshot' | 'voice'> {
  id: Id; at: string; status: FeedbackStatus; teamNote: string;
  /** Who they were viewing as, and on which side, when they sent it. */
  viewingAs: { accountId: Id; name: string; plans: string[]; profiles: string[]; isAdmin: boolean } | null;
  /** The things on screen as the server had them then: the demo data resets, this copy doesn't. */
  snapshot: Record<string, unknown>;
  testClockMs: number;
  hasScreenshot: boolean; hasVoice: boolean; voiceSeconds: number | null;
}
