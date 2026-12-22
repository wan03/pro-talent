// Migration safety (DATA-4): shipped migrations never change, they only go forward, each upgrade keeps every row from
// every earlier version, a failed migration leaves nothing behind, and a backup point is marked before migrating.
//
// After adding a migration: UPDATE_MIGRATIONS=1 npx vitest run packages/api/test/migrations.test.ts
// records its fingerprint and rewrites docs/schema.sql. It never rewrites the fingerprint of one already recorded.
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app.ts';
import { backupBeforeMigrating, backupPoints, pendingMigrations, type Recovery } from '../src/db/backup.ts';
import { migrate, type Migration, type Sql } from '../src/db/sql.ts';
import { TABLE_MIGRATIONS } from '../src/db/tables.ts';
import { FEEDBACK_MIGRATIONS } from '../src/feedback-sql.ts';
import { buildSeed } from '../src/seed/people.ts';
import { nodeSql } from './sqlite-node.ts';

const LOCK = fileURLToPath(new URL('./migrations.lock.json', import.meta.url));
const SCHEMA = fileURLToPath(new URL('../../../docs/schema.sql', import.meta.url));
const UPDATE = process.env.UPDATE_MIGRATIONS === '1';
const SETS: Record<string, Migration[]> = { app: TABLE_MIGRATIONS, feedback: FEEDBACK_MIGRATIONS };
const fingerprint = (m: Migration) => createHash('sha256').update(JSON.stringify(m.up)).digest('hex').slice(0, 16);
const tx = (sql: Sql & { db: { exec(q: string): void } }) => <T,>(fn: () => T): T => {
  sql.db.exec('BEGIN'); try { const r = fn(); sql.db.exec('COMMIT'); return r; } catch (e) { sql.db.exec('ROLLBACK'); throw e; }
};
const tablesOf = (sql: Sql) => sql.exec<{ name: string; sql: string }>("SELECT name, sql FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name <> '_migrations' ORDER BY name").toArray();
const schemaOf = (sql: Sql) => sql.exec<{ sql: string }>("SELECT sql FROM sqlite_master WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite_%' AND name NOT IN ('_migrations', '_backup_point') ORDER BY type DESC, name").toArray()
  .map((r) => `${r.sql.replace(/\s+/g, ' ').trim()};`).join('\n');

/** Three rows in every table, parents first, with values its columns, CHECK lists and foreign keys accept. */
function fill(sql: Sql) {
  const tables = new Map(tablesOf(sql).map((t) => [t.name, t]));
  const cols = (t: string) => sql.exec<{ name: string; type: string }>(`PRAGMA table_info("${t}")`).toArray();
  const fks = (t: string) => sql.exec<{ table: string; from: string; to: string | null }>(`PRAGMA foreign_key_list("${t}")`).toArray();
  const allowed = (t: string) => {
    const m = new Map<string, string>();
    for (const x of tables.get(t)!.sql.matchAll(/CHECK \((\w+) IN \(([^)]*)\)\)/g)) m.set(x[1]!, x[2]!.split(',')[0]!.trim().replace(/^'|'$/g, ''));
    return m;
  };
  const value = (t: string, col: string, i: number): string | number | Uint8Array => {
    const fk = fks(t).find((f) => f.from === col);
    if (fk) return value(fk.table, fk.to ?? 'id', i);
    const c = cols(t).find((x) => x.name === col)!;
    return allowed(t).get(col) ?? (/INT/i.test(c.type) ? i : /REAL/i.test(c.type) ? i + 0.5 : /BLOB/i.test(c.type) ? new Uint8Array([i])
      : col === 'body' ? JSON.stringify({ id: `${t}-${i}` }) : `${col}-${i}`);
  };
  const done = new Set<string>();
  const add = (t: string) => {
    if (done.has(t)) return; done.add(t);
    for (const f of fks(t)) if (f.table !== t) add(f.table);
    const cs = cols(t);
    for (let i = 1; i <= 3; i++) sql.exec(`INSERT INTO "${t}" (${cs.map((c) => `"${c.name}"`).join(', ')}) VALUES (${cs.map(() => '?').join(', ')})`, ...cs.map((c) => value(t, c.name, i)));
  };
  for (const t of tables.keys()) add(t);
}
const counts = (sql: Sql) => Object.fromEntries(tablesOf(sql).map((t) => [t.name, sql.exec<{ n: number }>(`SELECT count(*) AS n FROM "${t.name}"`).toArray()[0]!.n]));

describe('migrations only go forward', () => {
  const lock = existsSync(LOCK) ? JSON.parse(readFileSync(LOCK, 'utf8')) as Record<string, Record<string, string>> : {};
  for (const [set, list] of Object.entries(SETS)) {
    it(`${set}: numbered 1, 2, 3… with nothing skipped or repeated`, () => {
      expect(list.map((m) => m.id)).toEqual(list.map((_, i) => i + 1));
    });
    it(`${set}: a migration already shipped is never changed`, () => {
      const was = lock[set] ?? {};
      const changed = list.filter((m) => was[m.id] && was[m.id] !== fingerprint(m)).map((m) => `${m.id} ${m.name}`);
      expect(changed, 'these shipped migrations were edited: add a new migration instead').toEqual([]);
      const unrecorded = list.filter((m) => !was[m.id]);
      if (UPDATE && unrecorded.length) {
        lock[set] = { ...was, ...Object.fromEntries(unrecorded.map((m) => [m.id, fingerprint(m)])) };
        writeFileSync(LOCK, `${JSON.stringify(lock, null, 2)}\n`);
      } else expect(unrecorded.map((m) => m.id), 'new migrations: record them with UPDATE_MIGRATIONS=1 (see the top of this file)').toEqual([]);
    });
  }
});

describe('upgrading keeps every row', () => {
  for (const [set, list] of Object.entries(SETS)) {
    it(`${set}: from every earlier version, with rows in every table`, () => {
      for (let level = 1; level < list.length; level++) {
        const sql = nodeSql();
        migrate(sql, list.slice(0, level));
        fill(sql);
        const before = counts(sql);
        tx(sql)(() => migrate(sql, list));
        const after = counts(sql);
        for (const [t, n] of Object.entries(before)) expect(after[t], `${set} from ${level}: table ${t}`).toBeGreaterThanOrEqual(n);
      }
    });
  }
  it('the schema in docs/schema.sql is what the migrations make', () => {
    const parts = Object.entries(SETS).map(([set, list]) => { const sql = nodeSql(); migrate(sql, list); return `-- ${set} database (${list.length} migrations)\n${schemaOf(sql)}\n`; });
    const text = `-- Generated from the migrations by packages/api/test/migrations.test.ts. Do not edit: add a migration.\n\n${parts.join('\n')}`;
    if (UPDATE) writeFileSync(SCHEMA, text);
    expect(readFileSync(SCHEMA, 'utf8'), 'the schema changed: regenerate docs/schema.sql with UPDATE_MIGRATIONS=1').toBe(text);
  });
});

describe('a migration that fails', () => {
  it('leaves nothing behind: not its first statements, not its record', () => {
    const sql = nodeSql();
    migrate(sql, TABLE_MIGRATIONS);
    const bad: Migration = { id: TABLE_MIGRATIONS.length + 1, name: 'broken', up: ['CREATE TABLE half_done (x TEXT)', 'ALTER TABLE no_such_table ADD COLUMN y TEXT'] };
    expect(() => tx(sql)(() => migrate(sql, [...TABLE_MIGRATIONS, bad]))).toThrow();
    expect(tablesOf(sql).some((t) => t.name === 'half_done')).toBe(false);
    expect(sql.exec<{ n: number }>('SELECT max(id) AS n FROM _migrations').toArray()[0]!.n).toBe(TABLE_MIGRATIONS.length);
  });
});

describe('backup first', () => {
  const fake = (fail = false) => {
    const calls: string[] = [];
    const r: Recovery = {
      current: async () => { calls.push('current'); if (fail) throw new Error('not here'); return 'bm-now'; },
      forTime: async (ms) => { calls.push(`time ${new Date(ms).toISOString()}`); return 'bm-then'; },
      restore: async (b) => { calls.push(`restore ${b}`); return 'bm-undo'; },
      restart: () => { calls.push('restart'); },
    };
    return { r, calls };
  };
  it('a new database has nothing to protect; one about to migrate gets a point first', async () => {
    const sql = nodeSql();
    const { r, calls } = fake();
    expect(await backupBeforeMigrating(sql, TABLE_MIGRATIONS, r)).toBeNull();
    expect(calls).toEqual([]);
    migrate(sql, TABLE_MIGRATIONS.slice(0, -2));
    expect(pendingMigrations(sql, TABLE_MIGRATIONS).map((m) => m.id)).toEqual([TABLE_MIGRATIONS.length - 1, TABLE_MIGRATIONS.length]);
    const p = await backupBeforeMigrating(sql, TABLE_MIGRATIONS, r);
    expect(p).toMatchObject({ bookmark: 'bm-now', reason: `before migrations ${TABLE_MIGRATIONS.length - 1}, ${TABLE_MIGRATIONS.length}` });
    migrate(sql, TABLE_MIGRATIONS);
    expect(await backupBeforeMigrating(sql, TABLE_MIGRATIONS, r)).toBeNull(); // up to date: no new point
    expect(backupPoints(sql)).toHaveLength(1);
  });
  it('a local server\'s all-zero bookmark counts as none', async () => {
    const { isRealBookmark } = await import('../src/db/backup.ts');
    expect(isRealBookmark('00000000-00000000-00000000-00000000000000000000000000000000')).toBe(false);
    expect(isRealBookmark('0000003a-00b1c2d3-00000000-0123456789abcdef0123456789abcdef')).toBe(true);
    const sql = nodeSql();
    migrate(sql, TABLE_MIGRATIONS.slice(0, 1));
    const r: Recovery = { current: async () => '00000000-00000000', forTime: async () => '', restore: async () => '', restart: () => {} };
    expect(await backupBeforeMigrating(sql, TABLE_MIGRATIONS, r)).toMatchObject({ bookmark: null });
  });
  it('a restore Cloudflare refuses comes back as a plain error, not a crash', async () => {
    const store = buildSeed();
    const app = createApp(store, { backups: { list: () => [], canRestore: () => true, restore: async () => { throw new Error('not implemented here'); } } });
    const admin = [...store.accounts.values()].find((a) => a.isAdmin)!.id;
    const r = await app.request('/api/admin/backups/restore', { method: 'POST', headers: { 'x-demo-account': admin, 'content-type': 'application/json' }, body: JSON.stringify({ bookmark: 'b', confirm: 'RESTORE' }) }, {});
    expect(r.status).toBe(502);
    expect(((await r.json()) as { message: string }).message).toContain('Nothing changed');
  });
  it('without a bookmark it still marks the time (history is kept anyway) and migrating goes on', async () => {
    const sql = nodeSql();
    migrate(sql, TABLE_MIGRATIONS.slice(0, 1));
    const { r } = fake(true);
    expect(await backupBeforeMigrating(sql, TABLE_MIGRATIONS, r)).toMatchObject({ bookmark: null });
  });
  it('the team restores to a point, typed out; the answer undoes it; nobody else can', async () => {
    const { r, calls } = fake();
    const store = buildSeed();
    const points = [{ n: 1, at: '2026-12-20T10:00:00.000Z', reason: 'before migrations 10', bookmark: 'bm-1' }];
    let restored: unknown = null;
    const app = createApp(store, { backups: { list: () => points, canRestore: () => true, restore: async (to) => { restored = to; await r.restore(to.bookmark ?? 'x'); return { undo: 'bm-undo' }; } } });
    const admin = [...store.accounts.values()].find((a) => a.isAdmin)!.id;
    const other = [...store.accounts.values()].find((a) => !a.isAdmin)!.id;
    const call = (path: string, as: string, body?: unknown) => app.request(path, { method: body ? 'POST' : 'GET', headers: { 'x-demo-account': as, 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }, {});
    expect((await call('/api/admin/backups', other)).status).toBe(403);
    expect(await (await call('/api/admin/backups', admin)).json()).toEqual({ points, canRestore: true });
    expect((await call('/api/admin/backups/restore', other, { bookmark: 'bm-1', confirm: 'RESTORE' })).status).toBe(403);
    expect((await call('/api/admin/backups/restore', admin, { bookmark: 'bm-1' })).status).toBe(400);
    expect((await call('/api/admin/backups/restore', admin, { bookmark: 'bm-1', at: '2026-12-20T10:00:00.000Z', confirm: 'RESTORE' })).status).toBe(400);
    expect((await call('/api/admin/backups/restore', admin, { at: '2026-10-01T00:00:00.000Z', confirm: 'RESTORE' })).status).toBe(400); // over 30 days
    expect(restored).toBeNull();
    const ok = await call('/api/admin/backups/restore', admin, { bookmark: 'bm-1', confirm: 'RESTORE' });
    expect(await ok.json()).toEqual({ undo: 'bm-undo' });
    expect(calls).toEqual(['restore bm-1']);
    // Where restoring isn't possible (a local server, tests), it says so and does nothing.
    const plainStore = buildSeed();
    const plain = createApp(plainStore);
    const adm = [...plainStore.accounts.values()].find((x) => x.isAdmin)!.id;
    const ask = (path: string, body?: unknown) => plain.request(path, { method: body ? 'POST' : 'GET', headers: { 'x-demo-account': adm, 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }, {});
    expect(await (await ask('/api/admin/backups')).json()).toEqual({ points: [], canRestore: false });
    expect((await ask('/api/admin/backups/restore', { bookmark: 'bm-1', confirm: 'RESTORE' })).status).toBe(409);
  });
  it('restoreTo: by time, notes the undo, then restarts', async () => {
    const { restoreTo } = await import('../src/db/backup.ts');
    const sql = nodeSql();
    const { r, calls } = fake();
    const at = new Date(Date.now() - 3600e3).toISOString();
    expect(await restoreTo(sql, r, { at })).toEqual({ undo: 'bm-undo' });
    expect(backupPoints(sql)[0]!.reason).toContain('undo with bm-undo');
    await new Promise((ok) => setTimeout(ok, 300));
    expect(calls).toEqual([`time ${at}`, 'restore bm-then', 'restart']);
  });
});
