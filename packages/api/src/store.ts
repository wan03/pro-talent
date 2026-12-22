// In-memory store. Internal records carry what the API hides (exact points, Passport, owner).
import type {
  Area, Booking, CancelPolicyCode, NotificationKind, Category, City, Deal, Id, Package, Plan, Point, PortfolioItem, Post, ProfileKind,
  ProfileStatus, Recommendation, RentalItem, Review, Service, TravelOffer, TravelPolicy, Venue,
} from '@tt/contract';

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
  bookings: Map<Id, BookingRec>;
  reviews: Review[];
  /** Who wrote it is kept here and never sent out; it lets deleting an account anonymise what they wrote. */
  recommendations: (Recommendation & { authorAccountId?: Id })[];
  posts: PostRec[];
  replies: Reply[];
  comments: CommentRec[];
  notifications: NoteRec[];
  applications: Application[];
  threads: Map<Id, Thread>;
  messages: Message[];
  featured: FeaturedSlot[];
  shortlists: Shortlist[];
  uploads: Map<Id, Upload>;
  events: EventRow[];
  invites: import('@tt/contract').Invite[];
  /** Days talent marked unavailable by hand. Accepted and confirmed bookings block their day on top of these. */
  busy: { profileId: Id; date: string }[];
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
