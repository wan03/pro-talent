// Saving the app's records in SQLite. The server works on its records in memory (inside one Durable Object, so
// there is one copy). Each kind of record ("bookings", "messages", "money.payouts"…) is stored as one JSON value in
// the `_snap` table, split into parts of at most 500 KB. After each request only the kinds that changed are written.
//
// Why whole kinds, not one row per record: Cloudflare counts every row read, a Durable Object starts again after a
// minute or so idle, and each start reads everything back. One row per kind keeps a start at ~60 rows read
// (one row per record was ~12,400, which spent the free plan's 5 million reads a day in a few hours).
//
// Records are JSON, so a record can gain a field without a migration (code gives new fields a default when an older
// value lacks one). Map, Set and bytes keep their type.
import type { Sql } from './sql.ts';

/** What was last written: kind → its JSON. */
export type Saved = Map<string, string>;
export interface Roots {
  /** The app's records (the Store), minus live services. */
  app: Record<string, unknown>;
  /** The money service's and the fake processor's own records. */
  money?: Record<string, unknown>;
  fake?: Record<string, unknown>;
}
const SKIP = new Set(['money', 'fake']);
const PART = 500_000;

// ---------- JSON that keeps Map, Set and bytes ----------
const toB64 = (u: Uint8Array) => { let s = ''; for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000)); return btoa(s); };
export const encode = (v: unknown) => JSON.stringify(v, function (this: unknown, _k, x: unknown) {
  if (x instanceof Map) return { $map: [...x.entries()] };
  if (x instanceof Set) return { $set: [...x] };
  if (x instanceof Uint8Array) return { $u8: toB64(x) };
  return x;
});
export const decode = (s: string): unknown => JSON.parse(s, (_k, x: unknown) => {
  if (x && typeof x === 'object' && !Array.isArray(x)) {
    const o = x as Record<string, unknown>;
    if ('$map' in o) return new Map(o.$map as [unknown, unknown][]);
    if ('$set' in o) return new Set(o.$set as unknown[]);
    if ('$u8' in o) return Uint8Array.from(atob(o.$u8 as string), (c) => c.charCodeAt(0));
  }
  return x;
});

/** Every kind of record as JSON, keyed "root.field". */
function kinds(roots: Roots): Saved {
  const out: Saved = new Map();
  for (const [root, obj] of Object.entries(roots) as [string, Record<string, unknown> | undefined][]) {
    if (!obj) continue;
    for (const [field, v] of Object.entries(obj)) {
      if ((root === 'app' && SKIP.has(field)) || typeof v === 'function') continue;
      out.set(`${root}.${field}`, encode(v ?? null));
    }
  }
  return out;
}

export interface SaveStats { kinds: number; written: number; rows: number; bytes: number; ms: number }

/** Write the kinds that changed since `before` (null = everything). Call inside a transaction. */
export function save(sql: Sql, roots: Roots, before: Saved | null): { saved: Saved; stats: SaveStats } {
  const t0 = Date.now();
  if (!before) sql.exec('CREATE TABLE IF NOT EXISTS _snap (k TEXT NOT NULL, part INTEGER NOT NULL, body TEXT NOT NULL, PRIMARY KEY (k, part)) WITHOUT ROWID');
  const now = kinds(roots);
  let written = 0, rows = 0, bytes = 0;
  for (const [k, body] of now) {
    const prev = before?.get(k);
    if (prev === body) continue;
    const n = Math.max(1, Math.ceil(body.length / PART));
    for (let i = 0; i < n; i++) {
      const piece = body.slice(i * PART, (i + 1) * PART);
      if (prev !== undefined && prev.slice(i * PART, (i + 1) * PART) === piece) continue;
      sql.exec('INSERT INTO _snap (k, part, body) VALUES (?, ?, ?) ON CONFLICT(k, part) DO UPDATE SET body = excluded.body', k, i, piece);
      rows++; bytes += piece.length;
    }
    if (prev !== undefined && prev.length > n * PART) sql.exec('DELETE FROM _snap WHERE k = ? AND part >= ?', k, n);
    written++;
  }
  if (before) for (const k of before.keys()) if (!now.has(k)) { sql.exec('DELETE FROM _snap WHERE k = ?', k); written++; }
  return { saved: now, stats: { kinds: now.size, written, rows, bytes, ms: Date.now() - t0 } };
}

/** The tables this database has (one read of the catalog). */
export const tables = (sql: Sql) => new Set(sql.exec<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table'").toArray().map((r) => r.name));

/** Read everything back: { app: {...}, money: {...}, fake: {...} }. Null when nothing is saved in this layout. */
export function load(sql: Sql, have = tables(sql)): { roots: Record<string, Record<string, unknown>>; saved: Saved } | null {
  if (!have.has('_snap')) return null;
  const joined = new Map<string, string>();
  for (const r of sql.exec<{ k: string; part: number; body: string }>('SELECT k, part, body FROM _snap ORDER BY k, part').toArray()) joined.set(r.k, (joined.get(r.k) ?? '') + r.body);
  if (!joined.size) return null;
  const roots: Record<string, Record<string, unknown>> = {};
  for (const [k, body] of joined) {
    const dot = k.indexOf('.');
    (roots[k.slice(0, dot)] ??= {})[k.slice(dot + 1)] = decode(body);
  }
  return { roots, saved: joined };
}

/** Empty the app's records (demo reset). Feedback lives in another database and isn't touched. */
export function wipe(sql: Sql) { sql.exec('DROP TABLE IF EXISTS _snap'); }
