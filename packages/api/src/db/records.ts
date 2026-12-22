// A kind of record that grows (bookings, conversations…), looked up by indexed columns instead of loaded whole.
// The memory version serves tests and the seed; the SQLite version reads only the rows a lookup needs, hands back live
// objects the app changes in place, and writes back what changed when the request ends (`flush`, in the host's
// transaction), like the money tables.
import type { Sql, SqlValue } from './sql.ts';

/** How a kind is stored: its table, its id, and the columns it is looked up by (each indexed). */
export interface RecordSpec<T> {
  table: string;
  id: (r: T) => string;
  cols: Record<string, (r: T) => SqlValue>;
  /** A new record is a plain insert: one whose id already exists makes the database refuse the whole save. */
  strict?: boolean;
}

export interface Records<T> {
  get(id: string): T | undefined;
  has(id: string): boolean;
  /** Add, or replace the record with this id. */
  set(id: string, rec: T): void;
  delete(id: string): void;
  /** Records whose column equals `value`, in the order they were added. */
  where(col: string, value: SqlValue): T[];
  /** Records whose column is set and at most `value` (a time, a date). */
  upTo(col: string, value: string): T[];
  /** Every record: for the seed, moving data over, and tests. Never on a request path. */
  all(): T[];
}

export class MemoryRecords<T> implements Records<T> {
  private readonly m = new Map<string, T>();
  constructor(readonly spec: RecordSpec<T>) {}
  get(id: string) { return this.m.get(id); }
  has(id: string) { return this.m.has(id); }
  set(id: string, rec: T) { this.m.set(id, rec); }
  delete(id: string) { this.m.delete(id); }
  where(col: string, value: SqlValue) { const f = this.col(col); return [...this.m.values()].filter((r) => f(r) === value); }
  upTo(col: string, value: string) { const f = this.col(col); return [...this.m.values()].filter((r) => { const v = f(r); return v !== null && v !== undefined && String(v) <= value; }); }
  all() { return [...this.m.values()]; }
  private col(c: string) { const f = this.spec.cols[c]; if (!f) throw new Error(`${this.spec.table}: no column ${c}`); return f; }
  /** Saved with the store as a plain list. */
  toJSON() { return { $records: this.spec.table, items: this.all() }; }
}

interface Held<T> { rec: T; was: string | null }

export class SqlRecords<T> implements Records<T> {
  /** The host saves this kind itself; the saved store leaves it out. */
  readonly selfSaving = true;
  private held = new Map<string, Held<T>>();
  private gone = new Set<string>();
  constructor(private readonly sql: Sql, readonly spec: RecordSpec<T>) {}

  /** The table and its indexes, for a migration. */
  static ddl<T>(spec: RecordSpec<T>): string[] {
    const cols = Object.keys(spec.cols);
    return [
      `CREATE TABLE ${spec.table} (id TEXT PRIMARY KEY, ${cols.map((c) => `${c}`).join(', ')}${cols.length ? ', ' : ''}body TEXT NOT NULL)`,
      ...cols.map((c) => `CREATE INDEX ${spec.table}_${c} ON ${spec.table} (${c})`),
    ];
  }

  private hold(body: string): T {
    const rec = JSON.parse(body) as T;
    const id = this.spec.id(rec);
    const have = this.held.get(id);
    if (have) return have.rec;
    this.held.set(id, { rec, was: body });
    return rec;
  }
  get(id: string) {
    if (this.gone.has(id)) return undefined;
    const h = this.held.get(id); if (h) return h.rec;
    const r = this.sql.exec<{ body: string }>(`SELECT body FROM ${this.spec.table} WHERE id = ?`, id).toArray()[0];
    return r ? this.hold(r.body) : undefined;
  }
  has(id: string) { return this.get(id) !== undefined; }
  set(id: string, rec: T) {
    // Deleted then added again in one request: the row may still be there, so it is replaced, not inserted.
    const was = this.gone.delete(id) ? '' : (this.held.get(id)?.was ?? null);
    this.held.set(id, { rec, was });
  }
  delete(id: string) { this.held.delete(id); this.gone.add(id); }
  /** Rows the database finds, plus records held this request (their fields may have changed since), checked again. */
  private find(where: string, params: SqlValue[], keep: (r: T) => boolean): T[] {
    const rows = this.sql.exec<{ body: string }>(`SELECT body FROM ${this.spec.table} WHERE ${where} ORDER BY rowid`, ...params).toArray();
    const out = new Map<string, T>();
    for (const r of rows) { const rec = this.hold(r.body); out.set(this.spec.id(rec), rec); }
    for (const [id, h] of this.held) if (!out.has(id)) out.set(id, h.rec);
    return [...out.entries()].filter(([id, r]) => !this.gone.has(id) && keep(r)).map(([, r]) => r);
  }
  where(col: string, value: SqlValue) {
    const f = this.col(col);
    return this.find(value === null ? `${col} IS NULL` : `${col} = ?`, value === null ? [] : [value], (r) => (f(r) ?? null) === value);
  }
  upTo(col: string, value: string) {
    const f = this.col(col);
    return this.find(`${col} IS NOT NULL AND ${col} <= ?`, [value], (r) => { const v = f(r); return v !== null && v !== undefined && String(v) <= value; });
  }
  all() { return this.find('1', [], () => true); }
  private col(c: string) { const f = this.spec.cols[c]; if (!f) throw new Error(`${this.spec.table}: no column ${c}`); return f; }

  /** Write what this request changed. Call inside the host's transaction. */
  flush(): number {
    let n = 0;
    const cols = Object.keys(this.spec.cols);
    for (const id of this.gone) { this.sql.exec(`DELETE FROM ${this.spec.table} WHERE id = ?`, id); n++; }
    for (const [id, h] of this.held) {
      const body = JSON.stringify(h.rec);
      if (body === h.was) continue;
      const vals = cols.map((c) => this.spec.cols[c]!(h.rec) ?? null);
      const upsert = this.spec.strict && h.was === null ? '' : ` ON CONFLICT(id) DO UPDATE SET ${[...cols, 'body'].map((c) => `${c} = excluded.${c}`).join(', ')}`;
      this.sql.exec(`INSERT INTO ${this.spec.table} (id, ${cols.join(', ')}${cols.length ? ', ' : ''}body) VALUES (?, ${cols.map(() => '?').join(', ')}${cols.length ? ', ' : ''}?)${upsert}`,
        id, ...vals, body);
      n++;
    }
    this.forget();
    return n;
  }
  forget() { this.held.clear(); this.gone.clear(); }
  empty() { return this.sql.exec(`SELECT 1 FROM ${this.spec.table} LIMIT 1`).toArray().length === 0; }
  /** Bring records in (a fresh seed, or what an older start kept in the saved store). Call inside a transaction. */
  takeFrom(recs: Iterable<T>) { for (const r of recs) this.set(this.spec.id(r), r); return this.flush(); }
  wipe() { this.sql.exec(`DELETE FROM ${this.spec.table}`); this.forget(); }
  /** For comparing two servers in tests. */
  toJSON() { return { $records: this.spec.table, items: this.all() }; }
}
