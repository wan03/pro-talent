// Backup first: before a database takes migrations it hasn't had, mark the moment so it can be put back.
//
// Cloudflare keeps 30 days of every Durable Object's SQLite history (point-in-time recovery), always on. A bookmark
// names one moment in it. We note a bookmark (and the time, which works too) in `_backup_point` before migrating; if a
// migration turns out wrong, the team restores to that point from Team → Health. Restoring returns an undo bookmark.
import type { Migration, Sql } from './sql.ts';

/** What a Durable Object can do with its own history. Tests pass a fake. */
export interface Recovery {
  /** A bookmark for now. */
  current(): Promise<string>;
  /** A bookmark for a moment in the last 30 days. */
  forTime(ms: number): Promise<string>;
  /** Make the next start restore to this bookmark; returns a bookmark that undoes it. */
  restore(bookmark: string): Promise<string>;
  /** Restart now, so the restore happens. */
  restart(): void;
}
/** This object's own history (point-in-time recovery). */
export const recoveryOf = (ctx: DurableObjectState): Recovery => ({
  current: () => ctx.storage.getCurrentBookmark(),
  forTime: (ms) => ctx.storage.getBookmarkForTime(ms),
  restore: (b) => ctx.storage.onNextSessionRestoreBookmark(b),
  restart: () => ctx.abort('restoring a backup point'),
});

/** Local development hands out an all-zero bookmark: there is no history to go back to. */
export const isRealBookmark = (b: string | null | undefined): b is string => !!b && !/^[0-]+$/.test(b);

export interface BackupPoint { n: number; at: string; reason: string; bookmark: string | null }

const TABLE = 'CREATE TABLE IF NOT EXISTS _backup_point (n INTEGER PRIMARY KEY, at TEXT NOT NULL, reason TEXT NOT NULL, bookmark TEXT)';

/** The migrations this database hasn't had. A new database (never migrated) has none pending: nothing to protect. */
export function pendingMigrations(sql: Sql, list: Migration[]): Migration[] {
  const known = sql.exec<{ n: number }>("SELECT count(*) AS n FROM sqlite_master WHERE type = 'table' AND name = '_migrations'").toArray()[0]!.n;
  if (!known) return [];
  const done = new Set(sql.exec<{ id: number }>('SELECT id FROM _migrations').toArray().map((r) => r.id));
  return list.filter((m) => !done.has(m.id));
}

/** Mark a point to come back to, if migrations are about to run on a database that has data. */
export async function backupBeforeMigrating(sql: Sql, list: Migration[], recovery: Recovery | null): Promise<BackupPoint | null> {
  const pending = pendingMigrations(sql, list);
  if (!pending.length) return null;
  let bookmark: string | null = null;
  try { const b = recovery ? await recovery.current() : null; bookmark = isRealBookmark(b) ? b : null; } catch (e) {
    // The time is still enough to restore by: history is kept whether or not we have a bookmark.
    console.error('backup point: no bookmark', String((e as Error)?.message ?? e));
  }
  return note(sql, `before migrations ${pending.map((m) => m.id).join(', ')}`, bookmark);
}

export function note(sql: Sql, reason: string, bookmark: string | null): BackupPoint {
  sql.exec(TABLE);
  const at = new Date().toISOString();
  sql.exec('INSERT INTO _backup_point (at, reason, bookmark) VALUES (?, ?, ?)', at, reason, bookmark);
  const n = sql.exec<{ n: number }>('SELECT max(n) AS n FROM _backup_point').toArray()[0]!.n;
  console.log('backup point', JSON.stringify({ n, at, reason, bookmark }));
  return { n, at, reason, bookmark };
}

/** Newest first. */
export function backupPoints(sql: Sql, limit = 20): BackupPoint[] {
  sql.exec(TABLE);
  return sql.exec<BackupPoint & Record<string, string | number | null>>('SELECT n, at, reason, bookmark FROM _backup_point ORDER BY n DESC LIMIT ?', limit).toArray();
}

/** Put the database back to a point (by bookmark, or by time), then restart. Returns the bookmark that undoes it. */
export async function restoreTo(sql: Sql, recovery: Recovery, to: { bookmark?: string; at?: string }): Promise<{ undo: string }> {
  const bookmark = to.bookmark ?? await recovery.forTime(Date.parse(to.at!));
  const undo = await recovery.restore(bookmark);
  // Written now, so it's lost by the restore itself: the log line is what remains (and the undo is returned).
  note(sql, `restore requested to ${to.bookmark ? 'a bookmark' : to.at}; undo with ${undo}`, bookmark);
  // Let the answer go out first.
  setTimeout(() => recovery.restart(), 250);
  return { undo };
}
