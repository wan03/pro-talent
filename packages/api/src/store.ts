// In-memory store. Internal records carry what the API hides (exact points, Passport, owner).
import type {
  Area, Booking, CancelPolicyCode, NotificationKind, Category, City, Deal, Id, Package, Plan, Point, PortfolioItem, Post, ProfileKind,
  ProfileStatus, Recommendation, RentalItem, Review, Service, TravelOffer, TravelPolicy, Venue,
} from '@tt/contract';
import { MemoryRecords, type Records, type RecordSpec } from './db/records.ts';

export interface Account {
  id: Id; displayName: string; homePoint: Point | null; homeCityId: Id; isAdmin: boolean;
  plans: Set<Plan['code']>; seed: boolean; email?: string;
  /** Optional emails they turned off. Booking, money and sign-in emails always go. */
  emailOff?: EmailTopic[];
  /** Random, for the turn-off link in emails (works without signing in). */
  unsubToken?: string;
  /** Set when the person deleted their account: what's left is a nameless placeholder that money records point at. */
  deletedAt?: string;
}
/** Emails a person can turn off. */
export type EmailTopic = 'messages' | 'activity';

export interface ProfileRec {
  id: Id; handle: string; ownerAccountId: Id; kind: ProfileKind; name: string; headline: string; about: string;
  cityId: Id; areaId: Id | null; point: Point; status: ProfileStatus; verified: boolean;
  travel: TravelPolicy; seed: boolean;
  /** Gigs: the cancellation preset; unset means the default. */
  cancelPolicy?: CancelPolicyCode;
  /** Served by the front end from /photos; null draws initials. */
  avatarUrl: string | null;
  /** Set when its owner deleted their account. */
  deletedAt?: string;
  /** Their reviews' count and star total, kept as reviews arrive so search cards don't read every review. */
  stars?: { n: number; sum: number };
}

export interface Message { id: Id; threadId: Id; authorAccountId: Id | null; body: string; kind: 'text' | 'system'; at: string }
export interface Thread { id: Id; profileId: Id; participantIds: Id[]; bookingId: Id | null }
export interface BookingRec extends Omit<Booking, 'requesterName' | 'providerName' | 'providerHandle' | 'serviceTitle' | 'packageName'> { requesterAccountId: Id; quantity: number; seed: boolean; trip: TravelOffer | null; /** When the day-before reminder went out. */ remindedAt?: string }
export interface Application { id: Id; postId: Id; profileId: Id; message: string; status: 'sent' | 'shortlisted' | 'declined' | 'booked'; at: string }
export interface PostRec extends Omit<Post, 'mine'> { authorAccountId: Id | null }
export interface Upload { id: Id; accountId: Id; mime: string; bytes: Uint8Array<ArrayBuffer>; at: string }
export interface NoteRec { id: Id; accountId: Id; kind: NotificationKind; text: string; link: string; at: string; read: boolean }
export interface CommentRec { id: Id; itemId: Id; authorAccountId: Id; body: string; at: string }
export interface Reply { id: Id; postId: Id; authorAccountId: Id; body: string; at: string }
export interface FeaturedSlot { profileId: Id; categoryId: Id; cityId: Id; position: number; endsOn?: string }
export interface Shortlist { id: Id; accountId: Id; name: string; items: { profileId: Id; note: string; addedAt: string }[] }
/** A group class on one day. Seats taken are counted from paid bookings. */
export interface ClassRec {
  id: Id; profileId: Id; serviceId: Id; packageId: Id; date: string; startTime: string; place: string; seats: number; status: 'open' | 'done' | 'cancelled';
  /** Seed classes: days from today. A Worker's clock reads 1970 while it starts, so the date is set again on the first request. */
  seedInDays?: number;
}
export interface EventRow { frontend: string; sessionId: string; name: string; invite?: string; accountId?: Id; props?: Record<string, unknown>; at: string }

export interface Store {
  cities: City[]; areas: Area[]; venues: Venue[]; categories: Category[];
  accounts: Map<Id, Account>;
  profiles: Map<Id, ProfileRec>;
  services: Service[]; // with packages inline
  portfolio: PortfolioItem[];
  deals: Deal[];
  rentals: RentalItem[];
  bookings: Records<BookingRec>;
  reviews: Records<Review>;
  /** Who wrote it is kept here and never sent out; it lets deleting an account anonymise what they wrote. */
  recommendations: (Recommendation & { authorAccountId?: Id })[];
  posts: PostRec[];
  replies: Reply[];
  comments: CommentRec[];
  notifications: NoteRec[];
  applications: Application[];
  threads: Records<Thread>;
  messages: Message[];
  featured: FeaturedSlot[];
  shortlists: Shortlist[];
  uploads: Map<Id, Upload>;
  events: EventRow[];
  invites: import('@tt/contract').Invite[];
  /** Days talent marked unavailable by hand. Accepted and confirmed bookings block their day on top of these. */
  busy: Records<BusyDay>;
  /** Each email belongs to one account: the database's key guarantees it. */
  emails: Records<EmailRow>;
  /** Group classes talent scheduled. */
  classes: ClassRec[];
  verifications: Map<Id, { profileId: Id; phone: string | null; phoneCode: string | null; phoneConfirmed: boolean; idChecked: boolean; sunbiz: string | null; businessChecked: boolean; status: 'none' | 'pending' | 'verified' | 'rejected'; note: string | null; submittedAt: string | null }>;
  reports: { id: Id; profileId: Id; reporterAccountId: Id; reason: import('@tt/contract').ReportReason; note: string; at: string; status: 'open' | 'hidden' | 'dismissed' }[];
  startedAt: string;
  /** How far test mode's clock is ahead of real time (the team moves it to see payouts and chargebacks happen). */
  clockMs?: number;
  /** Set by createApp: the money service over the fake processor. */
  money?: import('@tt/payments').Money;
  /** Set by createApp: the fake processor behind it (its records are saved too). */
  fake?: import('@tt/payments').FakeProcessor;
  plans: Plan[];
  seq: number;
}

export const nextId = (s: Store, prefix: string): Id => `${prefix}-${(++s.seq).toString(36)}`;

export const packagesOf = (s: Store, serviceId: Id): Package[] => s.services.find((x) => x.id === serviceId)?.packages ?? [];

// ---------- records kept in their own tables (looked up by these columns, each indexed) ----------
export interface BusyDay { profileId: Id; date: string }
export interface EmailRow { email: string; accountId: Id }
export const busyId = (profileId: Id, date: string) => `${profileId}|${date}`;
export const SPECS = {
  bookings: {
    table: 'booking', id: (b) => b.id,
    cols: {
      requester_account_id: (b) => b.requesterAccountId, provider_profile_id: (b) => b.providerProfileId,
      service_id: (b) => b.serviceId ?? null, class_id: (b) => b.classId ?? null, event_date: (b) => b.eventDate,
      // Only an open cancellation request is due an answer.
      cancel_answer_by: (b) => (b.cancelRequest && b.status === 'confirmed' ? b.cancelRequest.answerBy : null),
    },
  } satisfies RecordSpec<BookingRec>,
  threads: {
    table: 'thread', id: (t) => t.id,
    cols: { profile_id: (t) => t.profileId, booking_id: (t) => t.bookingId, party_a: (t) => t.participantIds[0] ?? null, party_b: (t) => t.participantIds[1] ?? null },
  } satisfies RecordSpec<Thread>,
  reviews: {
    table: 'review', id: (r) => r.id,
    cols: { profile_id: (r) => r.profileId, booking_id: (r) => r.bookingId },
  } satisfies RecordSpec<Review>,
  busy: {
    table: 'busy_day', id: (d) => busyId(d.profileId, d.date),
    cols: { profile_id: (d) => d.profileId, date: (d) => d.date },
  } satisfies RecordSpec<BusyDay>,
  emails: {
    table: 'account_email', id: (e) => e.email, strict: true,
    cols: { account_id: (e) => e.accountId },
  } satisfies RecordSpec<EmailRow>,
};
export type RecordKind = keyof typeof SPECS;
export const RECORD_KINDS = Object.keys(SPECS) as RecordKind[];
export const memoryRecords = () => ({
  bookings: new MemoryRecords(SPECS.bookings), threads: new MemoryRecords(SPECS.threads),
  reviews: new MemoryRecords(SPECS.reviews), busy: new MemoryRecords(SPECS.busy), emails: new MemoryRecords(SPECS.emails),
});
/** Give an account an email, or take it away (undefined). */
export const setEmail = (s: Pick<Store, 'emails'>, a: Account, email: string | undefined) => {
  if (a.email) s.emails.delete(a.email.toLowerCase());
  if (email) { a.email = email; s.emails.set(email.toLowerCase(), { email: email.toLowerCase(), accountId: a.id }); } else delete a.email;
};
export const accountByEmail = (s: Pick<Store, 'emails' | 'accounts'>, email: string) => {
  const row = s.emails.get(email.toLowerCase());
  return (row && s.accounts.get(row.accountId)) ?? null;
};
/** Both people in a conversation (there are always two). */
export const threadsOf = (s: Pick<Store, 'threads'>, accountId: Id) => {
  const out = new Map<Id, Thread>();
  for (const t of [...s.threads.where('party_a', accountId), ...s.threads.where('party_b', accountId)]) out.set(t.id, t);
  return [...out.values()];
};
/** Add a review and move its profile's star total. */
export const addReview = (s: Pick<Store, 'reviews' | 'profiles'>, r: Review) => {
  s.reviews.set(r.id, r);
  const p = s.profiles.get(r.profileId);
  if (p) p.stars = { n: (p.stars?.n ?? 0) + 1, sum: (p.stars?.sum ?? 0) + r.stars };
};
