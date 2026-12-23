// Runs the API over a SQLite database: load the records at start, save what changed after each request, reset the
// demo on request. The Durable Object (app-do.ts) uses it on Cloudflare; tests use it on Node's SQLite.
import { createApp, type Env } from '../app.ts';
import type { FeedbackStore } from '../feedback.ts';
import { buildSeed } from '../seed/people.ts';
import { buildBase } from '../seed/base.ts';
import { backupPoints, restoreTo, type Recovery } from './backup.ts';
import { RECORD_KINDS, SPECS, upgradeLanguages, upgradeLessonAges, upgradeReport, type RecordKind, type Store } from '../store.ts';
import { SqlRecords } from './records.ts';
import { load, save, tables, wipe, type Roots, type SaveStats } from './persist.ts';
import { legacyTables, loadLegacy } from './legacy.ts';
import { SqlTables } from './tables.ts';
import { SqlMoneyStore } from './money-tables.ts';
import { FREE_LIMITS, Meter } from './meter.ts';
import type { Sql } from './sql.ts';

export class AppHost {
  app!: ReturnType<typeof createApp>;
  store!: Store;
  private saved: ReturnType<typeof save>['saved'] | null = null;
  lastSave: SaveStats = { kinds: 0, written: 0, rows: 0, bytes: 0, ms: 0 };
  /** True when this start moved a database from the first layout (one row per record) to the current one. */
  moved = false;
  /** True when the records came from the database (not a fresh seed). */
  loaded = false;
  /** Records in real tables (events, uploads…). */
  tables!: SqlTables;
  /** Money records in real tables (payments, payouts, the ledger…). */
  money!: SqlMoneyStore;
  /** Bookings, conversations, reviews and busy days in real tables. */
  records!: Record<RecordKind, SqlRecords<never>>;
  /** What the database costs today against the free plan's limits. */
  readonly meter: Meter;
  private readonly sql: Sql;
  /** The database's size in bytes, when the host knows it (Cloudflare does). */
  sizeOf: () => number | null = () => null;

  constructor(
    raw: Sql,
    private readonly tx: <T>(fn: () => T) => T,
    private readonly feedback: FeedbackStore | ((env: Env) => FeedbackStore),
    /** The demo (fictional people, reset, switcher). Never in the production build. */
    readonly demo = true,
  ) {
    this.demo = __TT_DEMO__ && demo;
    this.meter = new Meter(raw);
    this.sql = this.meter.sql;
    this.tx(() => {
      this.meter.start();
      this.tables = SqlTables.open(this.sql);
      this.money = new SqlMoneyStore(this.sql);
      this.records = Object.fromEntries(RECORD_KINDS.map((k) => [k, new SqlRecords(this.sql, SPECS[k] as never)])) as typeof this.records;
      // The seed's shape tells load() which field is a Map, a Set, a list or a value.
      this.start(this.fresh());
      const have = tables(this.sql);
      let got = load(this.sql, have);
      if (!got && have.has('_scalars')) {
        // A database from the first layout: read it once, write it in the current one, drop the old tables.
        const old = loadLegacy(this.sql, this.shape());
        if (old) {
          got = { roots: old.roots, saved: new Map() };
          for (const t of legacyTables(this.sql, this.shape())) this.sql.exec(`DROP TABLE "${t}"`);
          this.moved = true;
        }
      }
      if (!got) { this.tables.takeFrom(this.store); this.fillRecords(); this.saved = save(this.sql, this.roots(), null).saved; return; }
      // Records an older start kept in the saved store (a Map or a list) move to their tables, once.
      const app = got.roots.app ?? {};
      const oldRecords = new Map<RecordKind, unknown[]>();
      for (const k of RECORD_KINDS) {
        const v = app[k]; delete app[k];
        if (!v) continue;
        // A Map or a list (older starts), or a record set saved as {items} (a store saved whole, as tests do).
        const items = v instanceof Map ? [...v.values()] : Array.isArray(v) ? v : ((v as { items?: unknown[] }).items ?? []);
        oldRecords.set(k, items);
      }
      Object.assign(this.store, app);
      let recordsMoved = false;
      // Reports from before other kinds existed were all about profiles.
      if (oldRecords.has('reports')) oldRecords.set('reports', (oldRecords.get('reports') as never[]).map((r) => upgradeReport(this.store, r)));
      for (const [k, list] of oldRecords) if (this.records[k].empty()) { this.records[k].takeFrom(list as never[]); recordsMoved = true; }
      // Emails got their table later than the accounts: fill it once from them.
      if (this.records.emails.empty()) {
        const rows = [...this.store.accounts.values()].filter((x) => x.email).map((x) => ({ email: x.email!.toLowerCase(), accountId: x.id }));
        if (rows.length) { this.records.emails.takeFrom(rows as never[]); recordsMoved = true; }
      }
      this.useRecords();
      // Profiles from then don't carry their star totals yet.
      if (oldRecords.has('reviews')) recountStars(this.store);
      // Money an older start kept in the saved store moves to its tables, once.
      const oldMoney = got.roots.money as Record<string, unknown> | undefined;
      let moneyMoved = false;
      if (oldMoney && Object.keys(oldMoney).length && this.money.empty()) { this.money.takeFrom(oldMoney); moneyMoved = true; }
      if (got.roots.fake) this.store.fake!.restore(got.roots.fake);
      this.saved = this.moved ? save(this.sql, this.roots(), null).saved : got.saved;
      // The old money.* values leave the saved store (save drops kinds that are gone).
      if (moneyMoved || recordsMoved || oldRecords.size) this.saved = save(this.sql, this.roots(), this.saved).saved;
      // Events and uploads an older start kept in the store move to their tables, once.
      if (this.tables.takeFrom(this.store)) this.saved = save(this.sql, this.roots(), this.saved).saved;
      // Languages moved from a service detail to the profile (2026-12-23), once.
      if (upgradeLanguages(this.store)) this.saved = save(this.sql, this.roots(), this.saved).saved;
      // Lessons are for adults only at launch (2026-12-23), once.
      if (upgradeLessonAges(this.store)) this.saved = save(this.sql, this.roots(), this.saved).saved;
      this.loaded = true;
    });
  }

  private roots(): Roots {
    const app = { ...this.store } as unknown as Record<string, unknown>;
    for (const k of RECORD_KINDS) delete app[k]; // saved in their own tables
    return { app, money: this.store.money?.parts(), fake: this.store.fake?.parts() };
  }
  /** What the first layout looked like, for reading it: the record kinds were Maps and lists then. */
  private shape(): Roots {
    const r = this.roots();
    return { ...r, app: { ...r.app, bookings: new Map(), threads: new Map(), reviews: [], busy: [], reports: [] } };
  }
  /** The store reads and writes these kinds through their tables. */
  private useRecords() { for (const k of RECORD_KINDS) (this.store as unknown as Record<string, unknown>)[k] = this.records[k]; }
  /** A fresh seed's records go into the (empty) tables. */
  private fillRecords() {
    for (const k of RECORD_KINDS) this.records[k].takeFrom(this.store[k].all() as never[]);
    this.useRecords();
  }

  /** What a new database starts with. */
  private fresh(): Store { return __TT_DEMO__ && this.demo ? buildSeed() : buildBase(); }

  private start(store: Store) {
    this.store = store;
    this.app = createApp(store, { feedback: this.feedback, onReset: () => this.reset(), tables: this.tables, health: () => this.health(), moneyStore: this.money, demo: this.demo,
      // The Durable Object sets recovery after this runs: look it up when asked.
      backups: { list: () => backupPoints(this.sql), canRestore: () => !!this.recovery, restore: (to) => restoreTo(this.sql, this.recovery!, to) } });
  }

  /** Start the demo over: fresh fictional records and money, test clock back to now. */
  reset() {
    this.tx(() => {
      wipe(this.sql);
      this.tables.wipe();
      this.money.wipe();
      for (const k of RECORD_KINDS) this.records[k].wipe();
      const fresh = this.fresh();
      const { money, fake } = this.store;
      // The running app holds this store object: refill it rather than replace it.
      for (const k of Object.keys(this.store)) delete (this.store as unknown as Record<string, unknown>)[k];
      Object.assign(this.store, fresh, { money, fake, clockMs: 0 });
      money!.restore({}); fake!.restore({});
      this.tables.takeFrom(this.store);
      this.fillRecords();
      this.saved = save(this.sql, this.roots(), null).saved;
    });
  }

  /** Save what the last request changed. */
  persist() {
    try {
      this.tx(() => { this.money.flush(); for (const k of RECORD_KINDS) this.records[k].flush(); const r = save(this.sql, this.roots(), this.saved); this.saved = r.saved; this.lastSave = r.stats; });
    } catch (e) { this.money.forget(); for (const k of RECORD_KINDS) this.records[k].forget(); throw e; }
  }

  async handle(req: Request, env: Env): Promise<Response> {
    const res = await this.app.fetch(req, env);
    this.persist();
    this.tx(() => this.meter.request());
    return res;
  }

  /** The Durable Object's own history, set by it (none in tests unless given). */
  recovery: Recovery | null = null;

  /** For Team → Health. */
  health() {
    const days = this.meter.history();
    const t = days[0]!;
    const pct = (n: number, of: number) => Math.round((n / of) * 1000) / 10;
    return {
      limits: FREE_LIMITS,
      today: { ...t, percent: { requests: pct(t.requests, FREE_LIMITS.requests), rowsRead: pct(t.rowsRead, FREE_LIMITS.rowsRead), rowsWritten: pct(t.rowsWritten, FREE_LIMITS.rowsWritten) } },
      days,
      lastSave: this.lastSave,
      bytes: this.sizeOf(),
      resetsAt: (() => { const d = new Date(); d.setUTCHours(24, 0, 0, 0); return d.toISOString(); })(),
    };
  }
}

/** Each profile's review count and star total, from its reviews (after moving reviews over). */
function recountStars(s: Store) {
  for (const p of s.profiles.values()) delete p.stars;
  for (const r of s.reviews.all()) { if (r.hidden) continue; const p = s.profiles.get(r.profileId); if (p) p.stars = { n: (p.stars?.n ?? 0) + 1, sum: (p.stars?.sum ?? 0) + r.stars }; }
}
