// The money service's records in real SQLite tables (data-model draft 3). Nothing is read at start: each lookup reads
// the rows it needs through an index. Records come back as live objects the money service changes in place; at the
// end of each request `flush` writes back the ones that changed, the new ledger entries and the running balances, in
// the host's transaction. The ledger is append-only, enforced by triggers, and every entry must sum to zero.
import type { Account, Cents, DisputeRec, Entry, MoneyStore, PayeeRec, PaymentRec, PayoutRec, Purpose, SubscriptionRec } from '@tt/payments';
import type { Migration, Sql, SqlValue } from './sql.ts';

const LEDGER_TRIGGERS = [
  "CREATE TRIGGER ledger_entry_frozen BEFORE UPDATE ON ledger_entry BEGIN SELECT RAISE(ABORT, 'ledger is append-only'); END",
  "CREATE TRIGGER ledger_entry_kept BEFORE DELETE ON ledger_entry BEGIN SELECT RAISE(ABORT, 'ledger is append-only'); END",
  "CREATE TRIGGER ledger_line_frozen BEFORE UPDATE ON ledger_line BEGIN SELECT RAISE(ABORT, 'ledger is append-only'); END",
  "CREATE TRIGGER ledger_line_kept BEFORE DELETE ON ledger_line BEGIN SELECT RAISE(ABORT, 'ledger is append-only'); END",
];

export const MONEY_MIGRATION: Migration = { id: 7, name: 'money in real tables, with an append-only ledger', up: [
  // seq: the number in the record's id, so lists come back in the order things happened.
  "CREATE TABLE payment (id TEXT PRIMARY KEY, seq INTEGER NOT NULL, purpose TEXT NOT NULL CHECK (purpose IN ('booking','subscription','featured')), ref_id TEXT NOT NULL, payer_account_id TEXT NOT NULL, payee_profile_id TEXT, provider_ref TEXT, amount_cents INTEGER NOT NULL CHECK (amount_cents > 0), status TEXT NOT NULL CHECK (status IN ('needs_bank_check','paid','failed','refunded','partly_refunded')), created_at TEXT NOT NULL, body TEXT NOT NULL)",
  'CREATE INDEX payment_ref ON payment (purpose, ref_id)',
  'CREATE INDEX payment_payer ON payment (payer_account_id)',
  'CREATE INDEX payment_payee ON payment (payee_profile_id)',
  'CREATE INDEX payment_provider ON payment (provider_ref)',
  'CREATE INDEX payment_seq ON payment (seq)',
  "CREATE TABLE payout (id TEXT PRIMARY KEY, seq INTEGER NOT NULL, payment_id TEXT NOT NULL REFERENCES payment, booking_id TEXT NOT NULL, profile_id TEXT NOT NULL, amount_cents INTEGER NOT NULL CHECK (amount_cents >= 0), status TEXT NOT NULL CHECK (status IN ('waiting_for_job','scheduled','on_hold','paid','cancelled')), release_at TEXT, body TEXT NOT NULL)",
  "CREATE INDEX payout_due ON payout (release_at) WHERE status = 'scheduled'",
  'CREATE INDEX payout_booking ON payout (booking_id)',
  'CREATE INDEX payout_payment ON payout (payment_id)',
  'CREATE INDEX payout_profile ON payout (profile_id)',
  'CREATE INDEX payout_seq ON payout (seq)',
  "CREATE TABLE dispute (id TEXT PRIMARY KEY, seq INTEGER NOT NULL, payment_id TEXT NOT NULL REFERENCES payment, provider_ref TEXT, status TEXT NOT NULL CHECK (status IN ('open','won','lost')), body TEXT NOT NULL)",
  'CREATE INDEX dispute_payment ON dispute (payment_id)',
  'CREATE INDEX dispute_provider ON dispute (provider_ref)',
  'CREATE INDEX dispute_seq ON dispute (seq)',
  'CREATE TABLE payee (profile_id TEXT PRIMARY KEY, body TEXT NOT NULL) WITHOUT ROWID',
  "CREATE TABLE subscription (id TEXT PRIMARY KEY, seq INTEGER NOT NULL, account_id TEXT NOT NULL, status TEXT NOT NULL CHECK (status IN ('incomplete','active','past_due','ended')), period_end TEXT NOT NULL, body TEXT NOT NULL)",
  'CREATE INDEX subscription_account ON subscription (account_id)',
  "CREATE INDEX subscription_due ON subscription (period_end) WHERE status = 'active'",
  'CREATE TABLE ledger_entry (id TEXT PRIMARY KEY, seq INTEGER NOT NULL, at TEXT NOT NULL, memo TEXT NOT NULL, ref_kind TEXT NOT NULL, ref_id TEXT NOT NULL, provider TEXT NOT NULL, provider_ref TEXT, livemode INTEGER NOT NULL)',
  'CREATE INDEX ledger_entry_ref ON ledger_entry (ref_kind, ref_id)',
  'CREATE INDEX ledger_entry_seq ON ledger_entry (seq)',
  'CREATE TABLE ledger_line (entry_id TEXT NOT NULL REFERENCES ledger_entry, n INTEGER NOT NULL, account TEXT NOT NULL, amount_cents INTEGER NOT NULL, PRIMARY KEY (entry_id, n)) WITHOUT ROWID',
  // Running totals per ledger account, moved in the same transaction: the team's money screen reads a few dozen rows.
  'CREATE TABLE ledger_balance (account TEXT PRIMARY KEY, cents INTEGER NOT NULL) WITHOUT ROWID',
  ...LEDGER_TRIGGERS,
  // Each processor event (a Stripe webhook) is handled once.
  'CREATE TABLE processor_event (id TEXT PRIMARY KEY, at TEXT NOT NULL) WITHOUT ROWID',
  'CREATE TABLE money_meta (k TEXT PRIMARY KEY, v INTEGER NOT NULL) WITHOUT ROWID',
] };

const seqOf = (id: string) => parseInt(id.slice(id.lastIndexOf('-') + 1), 36) || 0;
type Kind = 'payment' | 'payout' | 'dispute' | 'subscription' | 'payee';
type Rec = PaymentRec | PayoutRec | DisputeRec | SubscriptionRec | PayeeRec;
const keyOf = (kind: Kind, r: Rec) => (kind === 'payee' ? (r as PayeeRec).profileId : (r as { id: string }).id);

/** A record loaded (or added) this request, and its JSON when loaded (null: new). */
interface Held { kind: Kind; rec: Rec; was: string | null }

export class SqlMoneyStore implements MoneyStore {
  private held = new Map<string, Held>();
  private newEntries: Entry[] = [];
  private newEvents = new Set<string>();
  private seq: number | null = null;
  private seqChanged = false;

  constructor(private readonly sql: Sql) {}

  // ---------- loading through the request's cache ----------
  private hold<T extends Rec>(kind: Kind, body: string): T {
    const rec = JSON.parse(body) as T;
    const k = `${kind}:${keyOf(kind, rec)}`;
    const have = this.held.get(k);
    if (have) return have.rec as T;
    this.held.set(k, { kind, rec, was: body });
    return rec;
  }
  /** Rows matching `where` in the table, plus records of that kind already held (whose fields may have changed
   *  since they were read), filtered again in code by `keep`, oldest first. */
  private find<T extends Rec>(kind: Exclude<Kind, 'payee'>, where: string, params: SqlValue[], keep: (r: T) => boolean): T[] {
    const rows = this.sql.exec<{ body: string }>(`SELECT body FROM ${kind} WHERE ${where}`, ...params).toArray();
    const out = new Map<string, T>();
    for (const r of rows) { const rec = this.hold<T>(kind, r.body); out.set((rec as { id: string }).id, rec); }
    for (const h of this.held.values()) if (h.kind === kind) out.set((h.rec as { id: string }).id, h.rec as T);
    return [...out.values()].filter(keep).sort((a, b) => seqOf((a as { id: string }).id) - seqOf((b as { id: string }).id));
  }
  private byId<T extends Rec>(kind: Exclude<Kind, 'payee'>, id: string): T | undefined {
    const h = this.held.get(`${kind}:${id}`); if (h) return h.rec as T;
    const r = this.sql.exec<{ body: string }>(`SELECT body FROM ${kind} WHERE id = ?`, id).toArray()[0];
    return r ? this.hold<T>(kind, r.body) : undefined;
  }
  private recent<T extends Rec>(kind: Exclude<Kind, 'payee'>, limit: number): T[] {
    const rows = this.sql.exec<{ body: string }>(`SELECT body FROM ${kind} ORDER BY seq DESC LIMIT ?`, limit).toArray();
    const out = new Map<string, T>();
    for (const r of rows) { const rec = this.hold<T>(kind, r.body); out.set((rec as { id: string }).id, rec); }
    for (const h of this.held.values()) if (h.kind === kind) out.set((h.rec as { id: string }).id, h.rec as T);
    return [...out.values()].sort((a, b) => seqOf((b as { id: string }).id) - seqOf((a as { id: string }).id)).slice(0, limit);
  }
  private add(kind: Kind, rec: Rec) { this.held.set(`${kind}:${keyOf(kind, rec)}`, { kind, rec, was: null }); }

  // ---------- payments ----------
  payment(id: string) { return this.byId<PaymentRec>('payment', id); }
  paymentsFor(purpose: Purpose, refId: string) { return this.find<PaymentRec>('payment', 'purpose = ? AND ref_id = ?', [purpose, refId], (p) => p.purpose === purpose && p.refId === refId); }
  paymentByProviderRef(ref: string) { return this.find<PaymentRec>('payment', 'provider_ref = ?', [ref], (p) => p.providerRef === ref)[0]; }
  paymentsByPayer(accountId: string) { return this.find<PaymentRec>('payment', 'payer_account_id = ?', [accountId], (p) => p.payerId === accountId); }
  paymentsToProfile(profileId: string) { return this.find<PaymentRec>('payment', 'payee_profile_id = ?', [profileId], (p) => p.payeeProfileId === profileId); }
  recentPayments(limit: number) { return this.recent<PaymentRec>('payment', limit); }
  addPayment(p: PaymentRec) { this.add('payment', p); }

  // ---------- payouts ----------
  payoutsForBooking(bookingId: string) { return this.find<PayoutRec>('payout', 'booking_id = ?', [bookingId], (p) => p.bookingId === bookingId); }
  payoutsForPayment(paymentId: string) { return this.find<PayoutRec>('payout', 'payment_id = ?', [paymentId], (p) => p.paymentId === paymentId); }
  payoutsForProfile(profileId: string) { return this.find<PayoutRec>('payout', 'profile_id = ?', [profileId], (p) => p.profileId === profileId); }
  duePayouts(iso: string) { return this.find<PayoutRec>('payout', "status = 'scheduled' AND release_at <= ?", [iso], (p) => p.status === 'scheduled' && !!p.releaseAt && p.releaseAt <= iso); }
  recentPayouts(limit: number) { return this.recent<PayoutRec>('payout', limit); }
  addPayout(p: PayoutRec) { this.add('payout', p); }

  // ---------- disputes ----------
  dispute(id: string) { return this.byId<DisputeRec>('dispute', id); }
  disputeByProviderRef(ref: string) { return this.find<DisputeRec>('dispute', 'provider_ref = ?', [ref], (d) => d.providerRef === ref)[0]; }
  disputesForPayment(paymentId: string) { return this.find<DisputeRec>('dispute', 'payment_id = ?', [paymentId], (d) => d.paymentId === paymentId); }
  recentDisputes(limit: number) { return this.recent<DisputeRec>('dispute', limit); }
  addDispute(d: DisputeRec) { this.add('dispute', d); }

  // ---------- payees ----------
  payee(profileId: string) {
    const h = this.held.get(`payee:${profileId}`); if (h) return h.rec as PayeeRec;
    const r = this.sql.exec<{ body: string }>('SELECT body FROM payee WHERE profile_id = ?', profileId).toArray()[0];
    return r ? this.hold<PayeeRec>('payee', r.body) : undefined;
  }
  addPayee(p: PayeeRec) { this.add('payee', p); }

  // ---------- subscriptions ----------
  subscription(id: string) { return this.byId<SubscriptionRec>('subscription', id); }
  subscriptionsFor(accountId: string) { return this.find<SubscriptionRec>('subscription', 'account_id = ?', [accountId], (x) => x.accountId === accountId); }
  dueSubscriptions(iso: string) { return this.find<SubscriptionRec>('subscription', "status = 'active' AND period_end <= ?", [iso], (x) => x.status === 'active' && x.periodEnd <= iso); }
  addSubscription(s: SubscriptionRec) { this.add('subscription', s); }
  removeSubscription(id: string) {
    // Only an incomplete subscription whose first payment failed is removed; it may not be saved yet.
    this.held.delete(`subscription:${id}`);
    this.sql.exec('DELETE FROM subscription WHERE id = ?', id);
  }

  // ---------- the ledger ----------
  postEntry(e: Entry) { this.newEntries.push(e); }
  private entriesWhere(where: string, params: SqlValue[], order: string, limit?: number): Entry[] {
    const heads = this.sql.exec<{ id: string; at: string; memo: string; ref_kind: Entry['ref']['kind']; ref_id: string; provider: string; provider_ref: string | null; livemode: number }>(
      `SELECT id, at, memo, ref_kind, ref_id, provider, provider_ref, livemode FROM ledger_entry ${where} ORDER BY seq ${order}${limit ? ' LIMIT ?' : ''}`, ...params, ...(limit ? [limit] : [])).toArray();
    return heads.map((h) => ({
      id: h.id, at: h.at, memo: h.memo, ref: { kind: h.ref_kind, id: h.ref_id }, provider: h.provider, providerRef: h.provider_ref, livemode: !!h.livemode,
      lines: this.sql.exec<{ account: string; amount_cents: number }>('SELECT account, amount_cents FROM ledger_line WHERE entry_id = ? ORDER BY n', h.id).toArray().map((l) => ({ account: l.account, amountCents: l.amount_cents })),
    }));
  }
  entriesFor(kind: Entry['ref']['kind'], id: string) {
    return [...this.entriesWhere('WHERE ref_kind = ? AND ref_id = ?', [kind, id], 'ASC'), ...this.newEntries.filter((e) => e.ref.kind === kind && e.ref.id === id)];
  }
  recentEntries(limit: number) { return [...[...this.newEntries].reverse(), ...this.entriesWhere('', [], 'DESC', limit)].slice(0, limit); }
  entryCount() { return (this.sql.exec<{ n: number }>('SELECT count(*) AS n FROM ledger_entry').toArray()[0]?.n ?? 0) + this.newEntries.length; }
  private pending(account?: string, prefix = '') {
    const out: Record<string, Cents> = {};
    for (const e of this.newEntries) for (const l of e.lines) if (account ? l.account === account : l.account.startsWith(prefix)) out[l.account] = (out[l.account] ?? 0) + l.amountCents;
    return out;
  }
  balance(account: Account) {
    const saved = this.sql.exec<{ cents: number }>('SELECT cents FROM ledger_balance WHERE account = ?', account).toArray()[0]?.cents ?? 0;
    return saved + (this.pending(account)[account] ?? 0);
  }
  balances(prefix = '') {
    const out: Record<string, Cents> = {};
    for (const r of this.sql.exec<{ account: string; cents: number }>("SELECT account, cents FROM ledger_balance WHERE account >= ? AND account < ? || char(1114111)", prefix, prefix).toArray()) out[r.account] = r.cents;
    for (const [a, c] of Object.entries(this.pending(undefined, prefix))) out[a] = (out[a] ?? 0) + c;
    return out;
  }

  // ---------- events and ids ----------
  seen(eventId: string) { return this.newEvents.has(eventId) || this.sql.exec('SELECT 1 FROM processor_event WHERE id = ?', eventId).toArray().length > 0; }
  markSeen(eventId: string) { this.newEvents.add(eventId); }
  nextSeq() {
    if (this.seq === null) this.seq = this.sql.exec<{ v: number }>("SELECT v FROM money_meta WHERE k = 'seq'").toArray()[0]?.v ?? 0;
    this.seqChanged = true;
    return ++this.seq;
  }

  // ---------- writing back ----------
  /** Write what this request changed. Call inside the host's transaction, after the request. */
  flush(now = new Date().toISOString()): { records: number; entries: number } {
    let records = 0;
    for (const h of this.held.values()) {
      const body = JSON.stringify(h.rec);
      if (body === h.was) continue;
      this.upsert(h.kind, h.rec, body); records++;
    }
    const moved = new Map<string, Cents>();
    for (const e of this.newEntries) {
      this.sql.exec('INSERT INTO ledger_entry (id, seq, at, memo, ref_kind, ref_id, provider, provider_ref, livemode) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
        e.id, seqOf(e.id), e.at, e.memo, e.ref.kind, e.ref.id, e.provider, e.providerRef, e.livemode ? 1 : 0);
      let sum = 0;
      e.lines.forEach((l, n) => { this.sql.exec('INSERT INTO ledger_line (entry_id, n, account, amount_cents) VALUES (?, ?, ?, ?)', e.id, n, l.account, l.amountCents); sum += l.amountCents; moved.set(l.account, (moved.get(l.account) ?? 0) + l.amountCents); });
      if (sum !== 0) throw new Error(`ledger entry ${e.id} does not balance`);
    }
    for (const [account, cents] of moved) this.sql.exec('INSERT INTO ledger_balance (account, cents) VALUES (?, ?) ON CONFLICT(account) DO UPDATE SET cents = cents + excluded.cents', account, cents);
    for (const id of this.newEvents) this.sql.exec('INSERT OR IGNORE INTO processor_event (id, at) VALUES (?, ?)', id, now);
    if (this.seqChanged) this.sql.exec("INSERT INTO money_meta (k, v) VALUES ('seq', ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v", this.seq!);
    const entries = this.newEntries.length;
    this.forget();
    return { records, entries };
  }
  /** Drop what this request held without writing it (after a failed transaction, the database is the truth). */
  forget() { this.held.clear(); this.newEntries = []; this.newEvents.clear(); this.seq = null; this.seqChanged = false; }

  private upsert(kind: Kind, rec: Rec, body: string) {
    switch (kind) {
      case 'payment': { const p = rec as PaymentRec; this.sql.exec(
        'INSERT INTO payment (id, seq, purpose, ref_id, payer_account_id, payee_profile_id, provider_ref, amount_cents, status, created_at, body) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET status = excluded.status, provider_ref = excluded.provider_ref, body = excluded.body',
        p.id, seqOf(p.id), p.purpose, p.refId, p.payerId, p.payeeProfileId, p.providerRef, p.amountCents, p.status, p.createdAt, body); break; }
      case 'payout': { const p = rec as PayoutRec; this.sql.exec(
        'INSERT INTO payout (id, seq, payment_id, booking_id, profile_id, amount_cents, status, release_at, body) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET amount_cents = excluded.amount_cents, status = excluded.status, release_at = excluded.release_at, body = excluded.body',
        p.id, seqOf(p.id), p.paymentId, p.bookingId, p.profileId, p.amountCents, p.status, p.releaseAt, body); break; }
      case 'dispute': { const d = rec as DisputeRec; this.sql.exec(
        'INSERT INTO dispute (id, seq, payment_id, provider_ref, status, body) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET status = excluded.status, body = excluded.body',
        d.id, seqOf(d.id), d.paymentId, d.providerRef, d.status, body); break; }
      case 'subscription': { const x = rec as SubscriptionRec; this.sql.exec(
        'INSERT INTO subscription (id, seq, account_id, status, period_end, body) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET status = excluded.status, period_end = excluded.period_end, body = excluded.body',
        x.id, seqOf(x.id), x.accountId, x.status, x.periodEnd, body); break; }
      case 'payee': { const x = rec as PayeeRec; this.sql.exec('INSERT INTO payee (profile_id, body) VALUES (?, ?) ON CONFLICT(profile_id) DO UPDATE SET body = excluded.body', x.profileId, body); break; }
    }
  }

  // ---------- moving over and starting over ----------
  /** True when no money record has been written yet. */
  empty() { return this.sql.exec('SELECT 1 FROM payment LIMIT 1').toArray().length === 0 && this.sql.exec('SELECT 1 FROM ledger_entry LIMIT 1').toArray().length === 0; }
  /** Bring in the records an older start kept in the saved store (MemoryMoneyStore.parts()). Call inside a transaction. */
  takeFrom(p: Record<string, unknown>): number {
    const each = <T,>(m: unknown): T[] => [...((m as Map<string, T>) ?? new Map()).values()];
    let n = 0;
    for (const x of each<PaymentRec>(p.payments)) { this.addPayment(x); n++; }
    for (const x of each<PayoutRec>(p.payouts)) { this.addPayout(x); n++; }
    for (const x of each<DisputeRec>(p.disputes)) { this.addDispute(x); n++; }
    for (const x of each<PayeeRec>(p.payees)) { this.addPayee(x); n++; }
    for (const x of each<SubscriptionRec>(p.subscriptions)) { this.addSubscription(x); n++; }
    for (const e of (p.entries as Entry[]) ?? []) { this.postEntry(e); n++; }
    for (const id of (p.seen as Set<string>) ?? []) this.markSeen(id);
    this.seq = Number(p.seq ?? 0); this.seqChanged = true;
    this.flush();
    return n;
  }
  /** The demo starts over: empty every money table, the ledger too (its triggers are lifted for this only). */
  wipe() {
    for (const t of ['ledger_entry_frozen', 'ledger_entry_kept', 'ledger_line_frozen', 'ledger_line_kept']) this.sql.exec(`DROP TRIGGER IF EXISTS ${t}`);
    for (const t of ['ledger_line', 'ledger_entry', 'ledger_balance', 'payout', 'dispute', 'payment', 'payee', 'subscription', 'processor_event', 'money_meta']) this.sql.exec(`DELETE FROM ${t}`);
    for (const q of LEDGER_TRIGGERS) this.sql.exec(q);
    this.forget();
  }
}
