// Counts what the database costs on Cloudflare's free plan, per UTC day: requests, starts, rows read and rows
// written (Cloudflare's own per-query counters). The team sees it in Team → Health, with warnings before a limit
// (the live API stopped on 2026-12-22 when the day's 5 million reads ran out, and nobody knew until someone opened the site).
import type { Sql, SqlValue } from './sql.ts';

/** Cloudflare Workers Free, per day (docs read 2026-12-22). Reset at 00:00 UTC. */
export const FREE_LIMITS = { requests: 100_000, rowsRead: 5_000_000, rowsWritten: 100_000 } as const;

export interface Usage { day: string; requests: number; starts: number; rowsRead: number; rowsWritten: number }
const today = () => new Date().toISOString().slice(0, 10);
const FLUSH_EVERY = 25;

type Cursor = { toArray(): unknown[]; rowsRead?: number; rowsWritten?: number };

export class Meter {
  usage: Usage = { day: today(), requests: 0, starts: 0, rowsRead: 0, rowsWritten: 0 };
  private sinceFlush = 0;
  constructor(private readonly raw: Sql) {}

  /** The database, counted. */
  readonly sql: Sql = {
    exec: (q: string, ...p: SqlValue[]) => {
      const c = this.raw.exec(q, ...p) as unknown as Cursor;
      const rows = c.toArray();
      this.roll();
      this.usage.rowsRead += c.rowsRead ?? 0;
      this.usage.rowsWritten += c.rowsWritten ?? 0;
      return { toArray: () => rows as never };
    },
  };

  private roll() { const d = today(); if (d !== this.usage.day) this.usage = { day: d, requests: 0, starts: 0, rowsRead: 0, rowsWritten: 0 }; }

  /** At start: pick up today's count from earlier starts, and count this one. */
  start() {
    this.raw.exec('CREATE TABLE IF NOT EXISTS _usage (day TEXT PRIMARY KEY, requests INTEGER NOT NULL, starts INTEGER NOT NULL, rows_read INTEGER NOT NULL, rows_written INTEGER NOT NULL)');
    const r = this.raw.exec<{ requests: number; starts: number; rows_read: number; rows_written: number }>('SELECT requests, starts, rows_read, rows_written FROM _usage WHERE day = ?', today()).toArray()[0];
    if (r) { this.usage.requests += r.requests; this.usage.starts += r.starts; this.usage.rowsRead += r.rows_read; this.usage.rowsWritten += r.rows_written; }
    this.usage.starts++;
    this.flush();
  }

  /** After each request. Written down every few requests (each write is itself a row written). */
  request() {
    this.roll();
    this.usage.requests++;
    if (++this.sinceFlush >= FLUSH_EVERY) this.flush();
  }

  flush() {
    this.sinceFlush = 0;
    const u = this.usage;
    this.raw.exec('INSERT INTO _usage (day, requests, starts, rows_read, rows_written) VALUES (?, ?, ?, ?, ?) ON CONFLICT(day) DO UPDATE SET requests = excluded.requests, starts = excluded.starts, rows_read = excluded.rows_read, rows_written = excluded.rows_written',
      u.day, u.requests, u.starts, u.rowsRead, u.rowsWritten);
    this.raw.exec("DELETE FROM _usage WHERE day < date('now', '-30 day')");
  }

  /** The last 30 days, newest first (today's live numbers on top). */
  history(): Usage[] {
    const rows = this.raw.exec<{ day: string; requests: number; starts: number; rows_read: number; rows_written: number }>('SELECT day, requests, starts, rows_read, rows_written FROM _usage ORDER BY day DESC LIMIT 30').toArray()
      .map((r) => ({ day: r.day, requests: r.requests, starts: r.starts, rowsRead: r.rows_read, rowsWritten: r.rows_written }));
    return [this.usage, ...rows.filter((r) => r.day !== this.usage.day)];
  }
}
