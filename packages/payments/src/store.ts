// Where the money service keeps its records. Reads are by the lookups the app makes (never "every record"), so a
// database version can answer each from an index and read a few rows. Records come back as live objects: the money
// service changes them in place, and a database version writes back what changed when the request ends (flush).
import type { Account, Cents, Entry } from './ledger.ts';
import type { DisputeRec, PayeeRec, PaymentRec, PayoutRec, Purpose, SubscriptionRec } from './money.ts';

export interface MoneyStore {
  payment(id: string): PaymentRec | undefined;
  /** Oldest first. */
  paymentsFor(purpose: Purpose, refId: string): PaymentRec[];
  paymentByProviderRef(ref: string): PaymentRec | undefined;
  paymentsByPayer(accountId: string): PaymentRec[];
  paymentsToProfile(profileId: string): PaymentRec[];
  /** Newest first. */
  recentPayments(limit: number): PaymentRec[];
  addPayment(p: PaymentRec): void;

  /** Oldest first. */
  payoutsForBooking(bookingId: string): PayoutRec[];
  payoutsForPayment(paymentId: string): PayoutRec[];
  payoutsForProfile(profileId: string): PayoutRec[];
  /** Scheduled, with their release time at or before `iso`. */
  duePayouts(iso: string): PayoutRec[];
  recentPayouts(limit: number): PayoutRec[];
  addPayout(p: PayoutRec): void;

  dispute(id: string): DisputeRec | undefined;
  disputeByProviderRef(ref: string): DisputeRec | undefined;
  disputesForPayment(paymentId: string): DisputeRec[];
  recentDisputes(limit: number): DisputeRec[];
  addDispute(d: DisputeRec): void;

  payee(profileId: string): PayeeRec | undefined;
  addPayee(p: PayeeRec): void;

  subscription(id: string): SubscriptionRec | undefined;
  subscriptionsFor(accountId: string): SubscriptionRec[];
  /** Active, with the period ending at or before `iso`. */
  dueSubscriptions(iso: string): SubscriptionRec[];
  addSubscription(s: SubscriptionRec): void;
  removeSubscription(id: string): void;

  /** Append an entry (already checked to balance) and move the running totals. */
  postEntry(e: Entry): void;
  entriesFor(kind: Entry['ref']['kind'], id: string): Entry[];
  /** Newest first. */
  recentEntries(limit: number): Entry[];
  entryCount(): number;
  balance(account: Account): Cents;
  balances(prefix?: string): Record<Account, Cents>;

  /** Processor events already handled (each once). */
  seen(eventId: string): boolean;
  markSeen(eventId: string): void;
  /** For ids: a counter that only goes up. */
  nextSeq(): number;
}

/** Everything in memory: tests, and the saved-store layout before real tables. */
export class MemoryMoneyStore implements MoneyStore {
  readonly payments = new Map<string, PaymentRec>();
  readonly payouts = new Map<string, PayoutRec>();
  readonly disputes = new Map<string, DisputeRec>();
  readonly payees = new Map<string, PayeeRec>();
  readonly subscriptions = new Map<string, SubscriptionRec>();
  readonly entries: Entry[] = [];
  private readonly events = new Set<string>();
  private seq = 0;

  private static newest<T>(m: Map<string, T>, limit: number) { return [...m.values()].reverse().slice(0, limit); }

  payment(id: string) { return this.payments.get(id); }
  paymentsFor(purpose: Purpose, refId: string) { return [...this.payments.values()].filter((p) => p.purpose === purpose && p.refId === refId); }
  paymentByProviderRef(ref: string) { return [...this.payments.values()].find((p) => p.providerRef === ref); }
  paymentsByPayer(accountId: string) { return [...this.payments.values()].filter((p) => p.payerId === accountId); }
  paymentsToProfile(profileId: string) { return [...this.payments.values()].filter((p) => p.payeeProfileId === profileId); }
  recentPayments(limit: number) { return MemoryMoneyStore.newest(this.payments, limit); }
  addPayment(p: PaymentRec) { this.payments.set(p.id, p); }

  payoutsForBooking(bookingId: string) { return [...this.payouts.values()].filter((p) => p.bookingId === bookingId); }
  payoutsForPayment(paymentId: string) { return [...this.payouts.values()].filter((p) => p.paymentId === paymentId); }
  payoutsForProfile(profileId: string) { return [...this.payouts.values()].filter((p) => p.profileId === profileId); }
  duePayouts(iso: string) { return [...this.payouts.values()].filter((p) => p.status === 'scheduled' && !!p.releaseAt && p.releaseAt <= iso); }
  recentPayouts(limit: number) { return MemoryMoneyStore.newest(this.payouts, limit); }
  addPayout(p: PayoutRec) { this.payouts.set(p.id, p); }

  dispute(id: string) { return this.disputes.get(id); }
  disputeByProviderRef(ref: string) { return [...this.disputes.values()].find((d) => d.providerRef === ref); }
  disputesForPayment(paymentId: string) { return [...this.disputes.values()].filter((d) => d.paymentId === paymentId); }
  recentDisputes(limit: number) { return MemoryMoneyStore.newest(this.disputes, limit); }
  addDispute(d: DisputeRec) { this.disputes.set(d.id, d); }

  payee(profileId: string) { return this.payees.get(profileId); }
  addPayee(p: PayeeRec) { this.payees.set(p.profileId, p); }

  subscription(id: string) { return this.subscriptions.get(id); }
  subscriptionsFor(accountId: string) { return [...this.subscriptions.values()].filter((x) => x.accountId === accountId); }
  dueSubscriptions(iso: string) { return [...this.subscriptions.values()].filter((x) => x.status === 'active' && x.periodEnd <= iso); }
  addSubscription(s: SubscriptionRec) { this.subscriptions.set(s.id, s); }
  removeSubscription(id: string) { this.subscriptions.delete(id); }

  postEntry(e: Entry) { this.entries.push(e); }
  entriesFor(kind: Entry['ref']['kind'], id: string) { return this.entries.filter((e) => e.ref.kind === kind && e.ref.id === id); }
  recentEntries(limit: number) { return this.entries.slice(-limit).reverse(); }
  entryCount() { return this.entries.length; }
  balance(account: Account) { let b = 0; for (const e of this.entries) for (const l of e.lines) if (l.account === account) b += l.amountCents; return b; }
  balances(prefix = '') {
    const out: Record<string, Cents> = {};
    for (const e of this.entries) for (const l of e.lines) if (l.account.startsWith(prefix)) out[l.account] = (out[l.account] ?? 0) + l.amountCents;
    return out;
  }

  seen(eventId: string) { return this.events.has(eventId); }
  markSeen(eventId: string) { this.events.add(eventId); }
  nextSeq() { return ++this.seq; }

  /** Everything, for the saved store. */
  parts(): Record<string, unknown> {
    return { payments: this.payments, payouts: this.payouts, disputes: this.disputes, payees: this.payees, subscriptions: this.subscriptions, entries: this.entries, seen: this.events, seq: this.seq };
  }
  restore(p: Record<string, unknown>) {
    const fill = <K, V>(m: Map<K, V>, from: unknown) => { m.clear(); for (const [k, v] of (from as Map<K, V>) ?? []) m.set(k, v); };
    fill(this.payments, p.payments); fill(this.payouts, p.payouts); fill(this.disputes, p.disputes); fill(this.payees, p.payees); fill(this.subscriptions, p.subscriptions);
    this.entries.length = 0; this.entries.push(...((p.entries as Entry[]) ?? []));
    this.events.clear(); for (const x of (p.seen as Set<string>) ?? []) this.events.add(x);
    this.seq = Number(p.seq ?? 0);
  }
}
