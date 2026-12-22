// THE FIRST LAYOUT (2026-12-21), kept only to move a database that still has it to the new one (persist.ts).
// It stored one row per record, so starting the server read every row: ~12,400 reads per start, and a Durable
// Object starts again after a minute idle, which spent the free plan's 5 million reads a day in a few hours.
//
// Saving the app's records in SQLite. The server keeps working on its records in memory (inside one Durable
// Object, so there is one copy); after each request the records that changed are written, one table per kind of
// record ("booking", "message", "money_payout"…), one row per record. Restarts and deploys load them back.
//
// Rows are JSON, so a record can gain a field without a migration (code must give new fields a default when an
// older row lacks them). Tables appear on their own the first time a kind of record is saved.
import type { Sql } from './sql.ts';
import { encode, decode, type Roots } from './persist.ts';

type Saved = Map<string, Map<string, { pos: number; body: string }>>;
const SKIP = new Set(['money', 'fake']);

/** Table names: letters, digits and _ only. */
const table = (root: string, field: string) => `${root === 'app' ? '' : `${root}_`}${field}`.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`).replace(/[^a-z0-9_]/g, '');

/** Every collection as rows: key → (position, JSON). Maps by key, Sets by value, arrays by id (or position). */
function rowsOf(roots: Roots): Saved {
  const out: Saved = new Map();
  const scalars = new Map<string, { pos: number; body: string }>();
  for (const [root, obj] of Object.entries(roots) as [string, Record<string, unknown> | undefined][]) {
    if (!obj) continue;
    for (const [field, v] of Object.entries(obj)) {
      if (root === 'app' && SKIP.has(field)) continue;
      const t = table(root, field);
      if (v instanceof Map) out.set(t, new Map([...v.entries()].map(([k, x], i) => [String(k), { pos: i, body: encode(x) }])));
      else if (v instanceof Set) out.set(t, new Map([...v].map((x, i) => [String(x), { pos: i, body: encode(x) }])));
      else if (Array.isArray(v)) {
        const ids = v.map((x) => (x && typeof x === 'object' && 'id' in x ? String((x as { id: unknown }).id) : null));
        const unique = ids.every((x) => x !== null) && new Set(ids).size === ids.length;
        out.set(t, new Map(v.map((x, i) => [unique ? ids[i]! : `#${i}`, { pos: i, body: encode(x) }])));
      } else if (typeof v !== 'function') scalars.set(`${root}.${field}`, { pos: 0, body: encode(v ?? null) });
    }
  }
  out.set('_scalars', scalars);
  return out;
}


/** Write what changed since `before` (null = everything). Call inside a transaction. Returns what is saved now. */
export function saveLegacy(sql: Sql, roots: Roots, before: Saved | null): { saved: Saved } {
  const t0 = Date.now();
  const now = rowsOf(roots);
  let written = 0, deleted = 0;
  for (const [t, rows] of now) {
    const prev = before?.get(t);
    if (!prev) sql.exec(`CREATE TABLE IF NOT EXISTS "${t}" (k TEXT PRIMARY KEY, pos INTEGER NOT NULL, body TEXT NOT NULL)`);
    for (const [k, r] of rows) {
      const p = prev?.get(k);
      if (p && p.body === r.body && p.pos === r.pos) continue;
      sql.exec(`INSERT INTO "${t}" (k, pos, body) VALUES (?, ?, ?) ON CONFLICT(k) DO UPDATE SET pos = excluded.pos, body = excluded.body`, k, r.pos, r.body);
      written++;
    }
    if (prev) for (const k of prev.keys()) if (!rows.has(k)) { sql.exec(`DELETE FROM "${t}" WHERE k = ?`, k); deleted++; }
  }
  void t0; void written; void deleted;
  return { saved: now };
}

/** Read everything back: { app: {...}, money: {...}, fake: {...} } with Maps, Sets and arrays as they were saved. */
export function loadLegacy(sql: Sql, shape: Roots): { roots: Record<string, Record<string, unknown>>; saved: Saved } | null {
  const has = (t: string) => sql.exec<{ n: number }>("SELECT count(*) AS n FROM sqlite_master WHERE type = 'table' AND name = ?", t).toArray()[0]!.n > 0;
  if (!has('_scalars')) return null;
  const out: Record<string, Record<string, unknown>> = {};
  const saved: Saved = new Map();
  const read = (t: string) => {
    if (!has(t)) return [];
    const rows = sql.exec<{ k: string; pos: number; body: string }>(`SELECT k, pos, body FROM "${t}" ORDER BY pos`).toArray();
    saved.set(t, new Map(rows.map((r) => [r.k, { pos: r.pos, body: r.body }])));
    return rows;
  };
  // The shape (a fresh, empty-or-seeded set of roots) says which field is a Map, a Set, an array or a value.
  for (const [root, obj] of Object.entries(shape) as [string, Record<string, unknown> | undefined][]) {
    if (!obj) continue;
    const o: Record<string, unknown> = (out[root] = {});
    for (const [field, v] of Object.entries(obj)) {
      if (root === 'app' && SKIP.has(field)) continue;
      const t = table(root, field);
      if (v instanceof Map) o[field] = new Map(read(t).map((r) => [r.k, decode(r.body)]));
      else if (v instanceof Set) o[field] = new Set(read(t).map((r) => decode(r.body)));
      else if (Array.isArray(v)) o[field] = read(t).map((r) => decode(r.body));
    }
  }
  for (const r of read('_scalars')) {
    const [root, field] = r.k.split('.', 2) as [string, string];
    (out[root] ??= {})[field] = decode(r.body);
  }
  return { roots: out, saved };
}

/** The first layout's tables (named after the store's fields), to drop once moved. Real tables are left alone. */
export function legacyTables(sql: Sql, shape: Roots): string[] {
  const names = new Set(rowsOf(shape).keys());
  return sql.exec<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table'").toArray().map((r) => r.name).filter((n) => names.has(n));
}
