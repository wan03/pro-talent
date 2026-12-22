// Runs the API over a SQLite database: load the records at start, save what changed after each request, reset the
// demo on request. The Durable Object (app-do.ts) uses it on Cloudflare; tests use it on Node's SQLite.
import { createApp, type Env } from '../app.ts';
import type { FeedbackStore } from '../feedback.ts';
import { buildSeed } from '../seed/people.ts';
import type { Store } from '../store.ts';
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
  /** What the database costs today against the free plan's limits. */
  readonly meter: Meter;
  private readonly sql: Sql;
  /** The database's size in bytes, when the host knows it (Cloudflare does). */
  sizeOf: () => number | null = () => null;

  constructor(
    raw: Sql,
    private readonly tx: <T>(fn: () => T) => T,
    private readonly feedback: FeedbackStore | ((env: Env) => FeedbackStore),
  ) {
    this.meter = new Meter(raw);
    this.sql = this.meter.sql;
    this.tx(() => {
      this.meter.start();
      this.tables = SqlTables.open(this.sql);
      this.money = new SqlMoneyStore(this.sql);
      // The seed's shape tells load() which field is a Map, a Set, a list or a value.
      this.start(buildSeed());
      const have = tables(this.sql);
      let got = load(this.sql, have);
      if (!got && have.has('_scalars')) {
        // A database from the first layout: read it once, write it in the current one, drop the old tables.
        const old = loadLegacy(this.sql, this.roots());
        if (old) {
          got = { roots: old.roots, saved: new Map() };
          for (const t of legacyTables(this.sql, this.roots())) this.sql.exec(`DROP TABLE "${t}"`);
          this.moved = true;
        }
      }
      if (!got) { this.tables.takeFrom(this.store); this.saved = save(this.sql, this.roots(), null).saved; return; }
      Object.assign(this.store, got.roots.app);
      // Money an older start kept in the saved store moves to its tables, once.
      const oldMoney = got.roots.money as Record<string, unknown> | undefined;
      let moneyMoved = false;
      if (oldMoney && Object.keys(oldMoney).length && this.money.empty()) { this.money.takeFrom(oldMoney); moneyMoved = true; }
      if (got.roots.fake) this.store.fake!.restore(got.roots.fake);
      this.saved = this.moved ? save(this.sql, this.roots(), null).saved : got.saved;
      // The old money.* values leave the saved store (save drops kinds that are gone).
      if (moneyMoved) this.saved = save(this.sql, this.roots(), this.saved).saved;
      // Events and uploads an older start kept in the store move to their tables, once.
      if (this.tables.takeFrom(this.store)) this.saved = save(this.sql, this.roots(), this.saved).saved;
      this.loaded = true;
    });
  }

  private roots(): Roots { return { app: this.store as unknown as Record<string, unknown>, money: this.store.money?.parts(), fake: this.store.fake?.parts() }; }

  private start(store: Store) {
    this.store = store;
    this.app = createApp(store, { feedback: this.feedback, onReset: () => this.reset(), tables: this.tables, health: () => this.health(), moneyStore: this.money });
  }

  /** Start the demo over: fresh fictional records and money, test clock back to now. */
  reset() {
    this.tx(() => {
      wipe(this.sql);
      this.tables.wipe();
      this.money.wipe();
      const fresh = buildSeed();
      const { money, fake } = this.store;
      // The running app holds this store object: refill it rather than replace it.
      for (const k of Object.keys(this.store)) delete (this.store as unknown as Record<string, unknown>)[k];
      Object.assign(this.store, fresh, { money, fake, clockMs: 0 });
      money!.restore({}); fake!.restore({});
      this.tables.takeFrom(this.store);
      this.saved = save(this.sql, this.roots(), null).saved;
    });
  }

  /** Save what the last request changed. */
  persist() {
    try {
      this.tx(() => { this.money.flush(); const r = save(this.sql, this.roots(), this.saved); this.saved = r.saved; this.lastSave = r.stats; });
    } catch (e) { this.money.forget(); throw e; }
  }

  async handle(req: Request, env: Env): Promise<Response> {
    const res = await this.app.fetch(req, env);
    this.persist();
    this.tx(() => this.meter.request());
    return res;
  }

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
