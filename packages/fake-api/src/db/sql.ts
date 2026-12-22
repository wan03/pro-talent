// The one way the server talks to SQLite. On Cloudflare it's a Durable Object's own SQLite (`ctx.storage.sql`);
// in tests it's Node's built-in SQLite. Same SQL, same calls, synchronous on both.
export type SqlValue = string | number | null | Uint8Array | ArrayBuffer;
export type Row = Record<string, SqlValue>;
/** BLOBs come back as ArrayBuffer on Cloudflare and Uint8Array on Node. */
export const bytesOf = (v: SqlValue): Uint8Array<ArrayBuffer> => (v instanceof ArrayBuffer ? new Uint8Array(v) : new Uint8Array(v as Uint8Array));

export interface Sql {
  exec<T extends Row = Row>(query: string, ...params: SqlValue[]): { toArray(): T[] };
}

/** A schema change. `up` is a list of single statements (Cloudflare runs one statement per call). */
export interface Migration { id: number; name: string; up: string[] }

/** Apply the migrations this database hasn't had yet, in order. Call inside a transaction. */
export function migrate(sql: Sql, list: Migration[]): number[] {
  sql.exec('CREATE TABLE IF NOT EXISTS _migrations (id INTEGER PRIMARY KEY, name TEXT NOT NULL, at TEXT NOT NULL)');
  const done = new Set(sql.exec<{ id: number }>('SELECT id FROM _migrations').toArray().map((r) => r.id));
  const ran: number[] = [];
  for (const m of [...list].sort((a, b) => a.id - b.id)) {
    if (done.has(m.id)) continue;
    for (const q of m.up) sql.exec(q);
    sql.exec('INSERT INTO _migrations (id, name, at) VALUES (?, ?, ?)', m.id, m.name, new Date().toISOString());
    ran.push(m.id);
  }
  return ran;
}

export const one = <T extends Row>(rows: T[]): T | null => rows[0] ?? null;
