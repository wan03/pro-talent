// Records that grow without end live in real tables, read only when needed, instead of in the in-memory store
// that is saved whole (db/persist.ts). Each kind gets an async interface, so the API doesn't care whether it's
// a Durable Object's SQLite, Node's SQLite in tests, or the store's arrays (MemoryTables, for the plain fake server).
// New kinds move here one at a time, each with a numbered migration.
import type { EventRow, Message, NoteRec, Store, Upload } from '../store.ts';
import { bytesOf, migrate, type Migration, type Sql } from './sql.ts';
import { MONEY_MIGRATION } from './money-tables.ts';
import { SqlRecords } from './records.ts';
import { FIRST_RECORD_KINDS, SPECS } from '../store.ts';

export interface CodeRow {
  email: string; codeHash: string; expiresAt: string; tries: number;
  /** When the last code went out, and how many went out since windowStart (an hour's limit). */
  sentAt: string; sentCount: number; windowStart: string;
}
export interface OutboxRow { at: string; to: string; kind: string; subject: string; body: string }

export interface Tables {
  events: {
    add(e: EventRow): Promise<void>;
    /** Every event (the team's results screen). Reads one row per event: team-only. */
    all(): Promise<EventRow[]>;
    /** Drop the account id from its events (account deleted): the counts stay, the person doesn't. */
    forget(accountId: string): Promise<void>;
  };
  uploads: {
    put(u: Upload): Promise<void>;
    get(id: string): Promise<Upload | null>;
    countFor(accountId: string): Promise<number>;
    /** What an account uploaded, without the bytes. */
    listFor(accountId: string): Promise<{ id: string; mime: string; size: number; at: string }[]>;
    removeFor(accountId: string): Promise<number>;
  };
  /** Writes run straight away (callers may not wait); reads are awaited. */
  messages: {
    add(m: Message): Promise<void>;
    /** A conversation, oldest first. */
    forThread(threadId: string): Promise<Message[]>;
    /** The newest message of each of these conversations. */
    lastOf(threadIds: string[]): Promise<Map<string, Message>>;
    get(id: string): Promise<Message | null>;
    /** The team removes a message after a report, or puts it back. */
    setHidden(id: string, hidden: boolean): Promise<void>;
  };
  notes: {
    add(n: NoteRec): Promise<void>;
    /** An account's newest notes and how many are unread. */
    forAccount(accountId: string, limit: number): Promise<{ unread: number; items: NoteRec[] }>;
    /** Mark read (these ids, or all); returns what's still unread. */
    markRead(accountId: string, ids: string[] | null): Promise<number>;
    /** The unread note for this link, if any (one unread note per conversation). */
    openFor(accountId: string, kind: NoteRec['kind'], link: string): Promise<NoteRec | null>;
    /** Bring a note back to the top. */
    touch(id: string, at: string): Promise<void>;
    removeFor(accountId: string): Promise<number>;
  };
  /** Signed-in sessions. Only a hash of each token is kept, so a copy of the database can't be used to sign in. */
  sessions: {
    create(tokenHash: string, accountId: string, expiresAt: string): Promise<void>;
    /** The account, if the session exists and hasn't expired. */
    find(tokenHash: string, now: string): Promise<string | null>;
    remove(tokenHash: string): Promise<void>;
    /** Sign out everywhere: every session of this account. Returns how many ended. */
    removeAllFor(accountId: string): Promise<number>;
    /** Devices signed in to this account now. */
    countFor(accountId: string, now: string): Promise<number>;
  };
  /** Sign-in codes waiting to be used, one per email. Only a hash of the code is kept. */
  codes: {
    get(email: string): Promise<CodeRow | null>;
    put(row: CodeRow): Promise<void>;
    remove(email: string): Promise<void>;
  };
  /** Emails written but not sent anywhere: the stand-in until an email service is connected. Never used in production. */
  /** How many emails each service sent on a day (UTC), against its free daily limit. */
  /** Counters per key and time window (e.g. sign-in codes per network address per hour). */
  limits: {
    /** Count one more for `key` in `window`; false (and not counted) once `max` is reached. */
    hit(key: string, window: string, max: number): Promise<boolean>;
  };
  mailCounts: {
    bump(day: string, provider: string): Promise<void>;
    forDay(day: string): Promise<Record<string, number>>;
  };
  outbox: {
    add(m: OutboxRow): Promise<void>;
    /** Newest first. */
    recent(limit: number): Promise<OutboxRow[]>;
  };
  /** What the team changed: who, what, on which thing, when. Append-only; kept through demo resets. */
  audit: {
    add(a: AuditRow): Promise<void>;
    /** Newest first. */
    recent(limit: number): Promise<AuditRow[]>;
  };
}
export interface AuditRow { at: string; accountId: string; action: string; target: string; status: number; details: string | null }

/** The store's own arrays: the fake server without a database, and tests. */
export class MemoryTables implements Tables {
  constructor(private readonly s: Store) {}
  events = {
    add: async (e: EventRow) => { this.s.events.push(e); },
    all: async () => this.s.events,
    forget: async (accountId: string) => { for (const e of this.s.events) if (e.accountId === accountId) delete e.accountId; },
  };
  uploads = {
    put: async (u: Upload) => { this.s.uploads.set(u.id, u); },
    get: async (id: string) => this.s.uploads.get(id) ?? null,
    countFor: async (accountId: string) => [...this.s.uploads.values()].filter((x) => x.accountId === accountId).length,
    listFor: async (accountId: string) => [...this.s.uploads.values()].filter((x) => x.accountId === accountId).map((u) => ({ id: u.id, mime: u.mime, size: u.bytes.byteLength, at: u.at })),
    removeFor: async (accountId: string) => { let n = 0; for (const [k, u] of this.s.uploads) if (u.accountId === accountId) { this.s.uploads.delete(k); n++; } return n; },
  };
  messages = {
    add: async (m: Message) => { this.s.messages.push(m); },
    forThread: async (threadId: string) => this.s.messages.filter((m) => m.threadId === threadId),
    lastOf: async (threadIds: string[]) => {
      const want = new Set(threadIds); const out = new Map<string, Message>();
      for (const m of this.s.messages) if (want.has(m.threadId)) out.set(m.threadId, m);
      return out;
    },
    get: async (id: string) => this.s.messages.find((m) => m.id === id) ?? null,
    setHidden: async (id: string, hidden: boolean) => { const m = this.s.messages.find((x) => x.id === id); if (!m) return; if (hidden) m.hidden = true; else delete m.hidden; },
  };
  notes = {
    add: async (n: NoteRec) => { this.s.notifications.push(n); },
    forAccount: async (accountId: string, limit: number) => {
      const mine = this.s.notifications.filter((n) => n.accountId === accountId).sort((x, y) => y.at.localeCompare(x.at));
      return { unread: mine.filter((n) => !n.read).length, items: mine.slice(0, limit) };
    },
    markRead: async (accountId: string, ids: string[] | null) => {
      const only = ids ? new Set(ids) : null;
      for (const n of this.s.notifications) if (n.accountId === accountId && (!only || only.has(n.id))) n.read = true;
      return this.s.notifications.filter((n) => n.accountId === accountId && !n.read).length;
    },
    openFor: async (accountId: string, kind: NoteRec['kind'], link: string) => this.s.notifications.find((n) => n.accountId === accountId && n.kind === kind && n.link === link && !n.read) ?? null,
    touch: async (id: string, at: string) => { const n = this.s.notifications.find((x) => x.id === id); if (n) n.at = at; },
    removeFor: async (accountId: string) => { const before = this.s.notifications.length; this.s.notifications = this.s.notifications.filter((n) => n.accountId !== accountId); return before - this.s.notifications.length; },
  };
  private readonly live = new Map<string, { accountId: string; expiresAt: string }>();
  sessions = {
    create: async (tokenHash: string, accountId: string, expiresAt: string) => { this.live.set(tokenHash, { accountId, expiresAt }); },
    find: async (tokenHash: string, now: string) => { const x = this.live.get(tokenHash); return x && x.expiresAt > now ? x.accountId : null; },
    remove: async (tokenHash: string) => { this.live.delete(tokenHash); },
    removeAllFor: async (accountId: string) => {
      let n = 0; for (const [k, v] of this.live) if (v.accountId === accountId) { this.live.delete(k); n++; }
      return n;
    },
    countFor: async (accountId: string, now: string) => [...this.live.values()].filter((v) => v.accountId === accountId && v.expiresAt > now).length,
  };
  private readonly pendingCodes = new Map<string, CodeRow>();
  codes = {
    get: async (email: string) => this.pendingCodes.get(email) ?? null,
    put: async (row: CodeRow) => { this.pendingCodes.set(row.email, { ...row }); },
    remove: async (email: string) => { this.pendingCodes.delete(email); },
  };
  private readonly counts = new Map<string, number>();
  private readonly hits = new Map<string, number>();
  limits = {
    hit: async (key: string, window: string, max: number) => {
      const k = `${window}|${key}`; const n = this.hits.get(k) ?? 0;
      if (n >= max) return false;
      this.hits.set(k, n + 1); return true;
    },
  };
  mailCounts = {
    bump: async (day: string, provider: string) => { const k = `${day}|${provider}`; this.counts.set(k, (this.counts.get(k) ?? 0) + 1); },
    forDay: async (day: string) => Object.fromEntries([...this.counts].filter(([k]) => k.startsWith(`${day}|`)).map(([k, n]) => [k.split('|')[1]!, n])),
  };
  private readonly mails: OutboxRow[] = [];
  outbox = {
    add: async (m: OutboxRow) => { this.mails.push(m); },
    recent: async (limit: number) => this.mails.slice(-limit).reverse(),
  };
  private readonly log: AuditRow[] = [];
  audit = {
    add: async (a: AuditRow) => { this.log.push(a); },
    recent: async (limit: number) => this.log.slice(-limit).reverse(),
  };
}

export const TABLE_MIGRATIONS: Migration[] = [
  { id: 1, name: 'events and uploads in their own tables', up: [
    'CREATE TABLE event (id INTEGER PRIMARY KEY, at TEXT NOT NULL, frontend TEXT NOT NULL, session_id TEXT NOT NULL, name TEXT NOT NULL, invite TEXT, account_id TEXT, props TEXT)',
    'CREATE TABLE upload (id TEXT PRIMARY KEY, account_id TEXT NOT NULL, mime TEXT NOT NULL, bytes BLOB NOT NULL, at TEXT NOT NULL)',
    'CREATE INDEX upload_account ON upload (account_id)',
  ] },
  { id: 2, name: 'messages and notifications in their own tables', up: [
    // n keeps the order things happened in; id is the app's own id.
    "CREATE TABLE message (n INTEGER PRIMARY KEY, id TEXT NOT NULL UNIQUE, thread_id TEXT NOT NULL, author_account_id TEXT, body TEXT NOT NULL, kind TEXT NOT NULL CHECK (kind IN ('text', 'system')), at TEXT NOT NULL)",
    'CREATE INDEX message_thread ON message (thread_id, n)',
    'CREATE TABLE notification (n INTEGER PRIMARY KEY, id TEXT NOT NULL UNIQUE, account_id TEXT NOT NULL, kind TEXT NOT NULL, text TEXT NOT NULL, link TEXT NOT NULL, at TEXT NOT NULL, read INTEGER NOT NULL DEFAULT 0)',
    'CREATE INDEX notification_account ON notification (account_id, at)',
    'CREATE INDEX notification_unread ON notification (account_id, link) WHERE read = 0',
  ] },
  { id: 3, name: 'sessions (team sign-in with a key, then everyone with email codes)', up: [
    'CREATE TABLE session (token_hash TEXT PRIMARY KEY, account_id TEXT NOT NULL, expires_at TEXT NOT NULL, created_at TEXT NOT NULL) WITHOUT ROWID',
  ] },
  { id: 4, name: 'audit log of team actions', up: [
    'CREATE TABLE audit (n INTEGER PRIMARY KEY, at TEXT NOT NULL, account_id TEXT NOT NULL, action TEXT NOT NULL, target TEXT NOT NULL, status INTEGER NOT NULL, details TEXT)',
    // Append-only: the database refuses changes and deletes, so not even a bug in the app can rewrite history.
    "CREATE TRIGGER audit_no_update BEFORE UPDATE ON audit BEGIN SELECT RAISE(ABORT, 'audit is append-only'); END",
    "CREATE TRIGGER audit_no_delete BEFORE DELETE ON audit BEGIN SELECT RAISE(ABORT, 'audit is append-only'); END",
  ] },
  { id: 5, name: 'sign-in codes, the email outbox, and signing out everywhere', up: [
    'CREATE TABLE sign_in_code (email TEXT PRIMARY KEY, code_hash TEXT NOT NULL, expires_at TEXT NOT NULL, tries INTEGER NOT NULL, sent_at TEXT NOT NULL, sent_count INTEGER NOT NULL, window_start TEXT NOT NULL) WITHOUT ROWID',
    'CREATE TABLE outbox (n INTEGER PRIMARY KEY, at TEXT NOT NULL, to_addr TEXT NOT NULL, kind TEXT NOT NULL, subject TEXT NOT NULL, body TEXT NOT NULL)',
    'CREATE INDEX session_account ON session (account_id)',
  ] },
  { id: 6, name: 'emails sent per service per day', up: [
    'CREATE TABLE mail_count (day TEXT NOT NULL, provider TEXT NOT NULL, n INTEGER NOT NULL, PRIMARY KEY (day, provider)) WITHOUT ROWID',
  ] },  MONEY_MIGRATION,
  { id: 8, name: 'bookings, conversations, reviews and busy days in their own tables', up: FIRST_RECORD_KINDS.flatMap((k) => SqlRecords.ddl(SPECS[k] as never)) },
  { id: 9, name: 'counters for limits per network address', up: [
    'CREATE TABLE rate_limit (key TEXT NOT NULL, window TEXT NOT NULL, n INTEGER NOT NULL, PRIMARY KEY (key, window)) WITHOUT ROWID',
  ] },
  { id: 10, name: 'reports on anything, blocks, and messages the team removed', up: [
    ...SqlRecords.ddl(SPECS.reports), ...SqlRecords.ddl(SPECS.blocks),
    'ALTER TABLE message ADD COLUMN hidden INTEGER NOT NULL DEFAULT 0',
  ] },
  { id: 11, name: 'system messages and notifications also kept in Spanish', up: [
    'ALTER TABLE message ADD COLUMN body_es TEXT',
    'ALTER TABLE notification ADD COLUMN text_es TEXT',
  ] },
];

type MsgRow = { id: string; thread_id: string; author_account_id: string | null; body: string; kind: Message['kind']; at: string; hidden: number; body_es: string | null };
const msgOf = (r: MsgRow): Message => ({ id: r.id, threadId: r.thread_id, authorAccountId: r.author_account_id, body: r.body, kind: r.kind, at: r.at, ...(r.hidden ? { hidden: true } : {}), ...(r.body_es !== null ? { bodyEs: r.body_es } : {}) });
const MSG_COLS = 'id, thread_id, author_account_id, body, kind, at, hidden, body_es';
type NoteRow = { id: string; account_id: string; kind: NoteRec['kind']; text: string; link: string; at: string; read: number; text_es: string | null };
const noteOf = (r: NoteRow): NoteRec => ({ id: r.id, accountId: r.account_id, kind: r.kind, text: r.text, link: r.link, at: r.at, read: !!r.read, ...(r.text_es !== null ? { textEs: r.text_es } : {}) });
const NOTE_COLS = 'id, account_id, kind, text, link, at, read, text_es';
/** Bound parameters are capped at 100 a query on Cloudflare. */
const chunks = <T,>(xs: T[], n = 90) => Array.from({ length: Math.ceil(xs.length / n) }, (_, i) => xs.slice(i * n, (i + 1) * n));

/** SQLite tables. Call `open` inside a transaction at start; it applies any migrations not yet run. */
export class SqlTables implements Tables {
  private constructor(private readonly sql: Sql) {}
  static open(sql: Sql) { migrate(sql, TABLE_MIGRATIONS); return new SqlTables(sql); }

  events = {
    add: async (e: EventRow) => {
      this.sql.exec('INSERT INTO event (at, frontend, session_id, name, invite, account_id, props) VALUES (?, ?, ?, ?, ?, ?, ?)',
        e.at, e.frontend, e.sessionId, e.name, e.invite ?? null, e.accountId ?? null, e.props ? JSON.stringify(e.props) : null);
    },
    all: async () => this.sql.exec<{ at: string; frontend: string; session_id: string; name: string; invite: string | null; account_id: string | null; props: string | null }>('SELECT at, frontend, session_id, name, invite, account_id, props FROM event ORDER BY id').toArray()
      .map((r) => ({ at: r.at, frontend: r.frontend, sessionId: r.session_id, name: r.name, ...(r.invite ? { invite: r.invite } : {}), ...(r.account_id ? { accountId: r.account_id } : {}), ...(r.props ? { props: JSON.parse(r.props) as Record<string, unknown> } : {}) })),
    forget: async (accountId: string) => { this.sql.exec('UPDATE event SET account_id = NULL WHERE account_id = ?', accountId); },
  };
  uploads = {
    put: async (u: Upload) => { this.sql.exec('INSERT INTO upload (id, account_id, mime, bytes, at) VALUES (?, ?, ?, ?, ?)', u.id, u.accountId, u.mime, u.bytes, u.at); },
    get: async (id: string) => {
      const r = this.sql.exec<{ id: string; account_id: string; mime: string; bytes: ArrayBuffer; at: string }>('SELECT id, account_id, mime, bytes, at FROM upload WHERE id = ?', id).toArray()[0];
      return r ? { id: r.id, accountId: r.account_id, mime: r.mime, bytes: bytesOf(r.bytes), at: r.at } : null;
    },
    countFor: async (accountId: string) => this.sql.exec<{ n: number }>('SELECT count(*) AS n FROM upload WHERE account_id = ?', accountId).toArray()[0]!.n,
    listFor: async (accountId: string) => this.sql.exec<{ id: string; mime: string; size: number; at: string }>('SELECT id, mime, length(bytes) AS size, at FROM upload WHERE account_id = ? ORDER BY at', accountId).toArray().map((r) => ({ ...r })),
    removeFor: async (accountId: string) => {
      const n = this.sql.exec<{ n: number }>('SELECT count(*) AS n FROM upload WHERE account_id = ?', accountId).toArray()[0]!.n;
      this.sql.exec('DELETE FROM upload WHERE account_id = ?', accountId);
      return n;
    },
  };

  messages = {
    add: async (m: Message) => {
      this.sql.exec('INSERT INTO message (id, thread_id, author_account_id, body, kind, at, body_es) VALUES (?, ?, ?, ?, ?, ?, ?)', m.id, m.threadId, m.authorAccountId, m.body, m.kind, m.at, m.bodyEs ?? null);
    },
    forThread: async (threadId: string) => this.sql.exec<MsgRow>(`SELECT ${MSG_COLS} FROM message WHERE thread_id = ? ORDER BY n`, threadId).toArray().map(msgOf),
    lastOf: async (threadIds: string[]) => {
      const out = new Map<string, Message>();
      // One indexed lookup per conversation: reads one row each.
      for (const id of threadIds) {
        const r = this.sql.exec<MsgRow>(`SELECT ${MSG_COLS} FROM message WHERE thread_id = ? ORDER BY n DESC LIMIT 1`, id).toArray()[0];
        if (r) out.set(id, msgOf(r));
      }
      return out;
    },
    get: async (id: string) => { const r = this.sql.exec<MsgRow>(`SELECT ${MSG_COLS} FROM message WHERE id = ?`, id).toArray()[0]; return r ? msgOf(r) : null; },
    setHidden: async (id: string, hidden: boolean) => { this.sql.exec('UPDATE message SET hidden = ? WHERE id = ?', hidden ? 1 : 0, id); },
  };
  notes = {
    add: async (n: NoteRec) => {
      this.sql.exec('INSERT INTO notification (id, account_id, kind, text, link, at, read, text_es) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', n.id, n.accountId, n.kind, n.text, n.link, n.at, n.read ? 1 : 0, n.textEs ?? null);
    },
    forAccount: async (accountId: string, limit: number) => {
      const items = this.sql.exec<NoteRow>(`SELECT ${NOTE_COLS} FROM notification WHERE account_id = ? ORDER BY at DESC, n DESC LIMIT ?`, accountId, limit).toArray().map(noteOf);
      return { unread: this.unread(accountId), items };
    },
    markRead: async (accountId: string, ids: string[] | null) => {
      if (!ids) this.sql.exec('UPDATE notification SET read = 1 WHERE account_id = ? AND read = 0', accountId);
      else for (const part of chunks(ids)) this.sql.exec(`UPDATE notification SET read = 1 WHERE account_id = ? AND read = 0 AND id IN (${part.map(() => '?').join(', ')})`, accountId, ...part);
      return this.unread(accountId);
    },
    openFor: async (accountId: string, kind: NoteRec['kind'], link: string) => {
      const r = this.sql.exec<NoteRow>(`SELECT ${NOTE_COLS} FROM notification WHERE account_id = ? AND link = ? AND read = 0 AND kind = ? LIMIT 1`, accountId, link, kind).toArray()[0];
      return r ? noteOf(r) : null;
    },
    touch: async (id: string, at: string) => { this.sql.exec('UPDATE notification SET at = ? WHERE id = ?', at, id); },
    removeFor: async (accountId: string) => {
      const n = this.sql.exec<{ n: number }>('SELECT count(*) AS n FROM notification WHERE account_id = ?', accountId).toArray()[0]!.n;
      this.sql.exec('DELETE FROM notification WHERE account_id = ?', accountId);
      return n;
    },
  };
  sessions = {
    create: async (tokenHash: string, accountId: string, expiresAt: string) => {
      this.sql.exec('INSERT INTO session (token_hash, account_id, expires_at, created_at) VALUES (?, ?, ?, ?)', tokenHash, accountId, expiresAt, new Date().toISOString());
    },
    find: async (tokenHash: string, now: string) =>
      this.sql.exec<{ account_id: string }>('SELECT account_id FROM session WHERE token_hash = ? AND expires_at > ?', tokenHash, now).toArray()[0]?.account_id ?? null,
    remove: async (tokenHash: string) => { this.sql.exec('DELETE FROM session WHERE token_hash = ?', tokenHash); },
    removeAllFor: async (accountId: string) => {
      const n = this.sql.exec<{ n: number }>('SELECT count(*) AS n FROM session WHERE account_id = ?', accountId).toArray()[0]?.n ?? 0;
      this.sql.exec('DELETE FROM session WHERE account_id = ?', accountId);
      return n;
    },
    countFor: async (accountId: string, now: string) =>
      this.sql.exec<{ n: number }>('SELECT count(*) AS n FROM session WHERE account_id = ? AND expires_at > ?', accountId, now).toArray()[0]?.n ?? 0,
  };
  codes = {
    get: async (email: string) => {
      const r = this.sql.exec<{ email: string; code_hash: string; expires_at: string; tries: number; sent_at: string; sent_count: number; window_start: string }>(
        'SELECT email, code_hash, expires_at, tries, sent_at, sent_count, window_start FROM sign_in_code WHERE email = ?', email).toArray()[0];
      return r ? { email: r.email, codeHash: r.code_hash, expiresAt: r.expires_at, tries: r.tries, sentAt: r.sent_at, sentCount: r.sent_count, windowStart: r.window_start } : null;
    },
    put: async (c: CodeRow) => {
      this.sql.exec('INSERT OR REPLACE INTO sign_in_code (email, code_hash, expires_at, tries, sent_at, sent_count, window_start) VALUES (?, ?, ?, ?, ?, ?, ?)',
        c.email, c.codeHash, c.expiresAt, c.tries, c.sentAt, c.sentCount, c.windowStart);
    },
    remove: async (email: string) => { this.sql.exec('DELETE FROM sign_in_code WHERE email = ?', email); },
  };
  private limitsSweptAt = '';
  limits = {
    hit: async (key: string, window: string, max: number) => {
      // Windows are labelled by their start ('2026-12-22T15' an hour, '2026-12-22' a day): old ones are dropped once an hour.
      const hour = new Date().toISOString().slice(0, 13);
      if (this.limitsSweptAt !== hour) { this.sql.exec('DELETE FROM rate_limit WHERE window < ?', new Date(Date.now() - 2 * 864e5).toISOString().slice(0, 10)); this.limitsSweptAt = hour; }
      const n = this.sql.exec<{ n: number }>('SELECT n FROM rate_limit WHERE key = ? AND window = ?', key, window).toArray()[0]?.n ?? 0;
      if (n >= max) return false;
      this.sql.exec('INSERT INTO rate_limit (key, window, n) VALUES (?, ?, 1) ON CONFLICT (key, window) DO UPDATE SET n = n + 1', key, window);
      return true;
    },
  };
  mailCounts = {
    bump: async (day: string, provider: string) => {
      this.sql.exec('INSERT INTO mail_count (day, provider, n) VALUES (?, ?, 1) ON CONFLICT (day, provider) DO UPDATE SET n = n + 1', day, provider);
    },
    forDay: async (day: string) => Object.fromEntries(this.sql.exec<{ provider: string; n: number }>('SELECT provider, n FROM mail_count WHERE day = ?', day).toArray().map((r) => [r.provider, r.n])),
  };
  outbox = {
    add: async (m: OutboxRow) => { this.sql.exec('INSERT INTO outbox (at, to_addr, kind, subject, body) VALUES (?, ?, ?, ?, ?)', m.at, m.to, m.kind, m.subject, m.body); },
    recent: async (limit: number) => this.sql.exec<{ at: string; to_addr: string; kind: string; subject: string; body: string }>(
      'SELECT at, to_addr, kind, subject, body FROM outbox ORDER BY n DESC LIMIT ?', limit).toArray().map((r) => ({ at: r.at, to: r.to_addr, kind: r.kind, subject: r.subject, body: r.body })),
  };
  audit = {
    add: async (a: AuditRow) => {
      this.sql.exec('INSERT INTO audit (at, account_id, action, target, status, details) VALUES (?, ?, ?, ?, ?, ?)', a.at, a.accountId, a.action, a.target, a.status, a.details);
    },
    recent: async (limit: number) => this.sql.exec<{ at: string; account_id: string; action: string; target: string; status: number; details: string | null }>(
      'SELECT at, account_id, action, target, status, details FROM audit ORDER BY n DESC LIMIT ?', limit).toArray()
      .map((r) => ({ at: r.at, accountId: r.account_id, action: r.action, target: r.target, status: r.status, details: r.details })),
  };
  private unread(accountId: string) { return this.sql.exec<{ n: number }>('SELECT count(*) AS n FROM notification WHERE account_id = ? AND read = 0', accountId).toArray()[0]!.n; }

  /** Move what an older start (or the seed) kept in the store into the tables, and empty the store's copies. */
  takeFrom(s: Store) {
    for (const e of s.events) void this.events.add(e);
    for (const u of s.uploads.values()) void this.uploads.put(u);
    for (const m of s.messages) void this.messages.add(m);
    for (const n of s.notifications) void this.notes.add(n);
    const moved = s.events.length + s.uploads.size + s.messages.length + s.notifications.length;
    s.events = []; s.uploads = new Map(); s.messages = []; s.notifications = [];
    return moved;
  }
  /** Demo reset: empty the tables (feedback lives elsewhere). Sessions stay: the seed keeps the team's account ids. */
  wipe() { for (const t of ['event', 'upload', 'message', 'notification']) this.sql.exec(`DELETE FROM ${t}`); }
}
