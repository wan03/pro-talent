// Node's built-in SQLite behind the same interface as a Durable Object's, for tests.
import { DatabaseSync } from 'node:sqlite';
import type { Row, Sql, SqlValue } from '../src/db/sql.ts';

export function nodeSql(): Sql & { db: DatabaseSync } {
  const db = new DatabaseSync(':memory:');
  return {
    db,
    exec<T extends Row = Row>(query: string, ...params: SqlValue[]) {
      const st = db.prepare(query);
      // rowsRead / rowsWritten stand in for Cloudflare's counters: rows handed back, rows changed.
      let rowsWritten = 0;
      const rows = /^\s*(select|with|pragma)\b|\breturning\b/i.test(query) ? (st.all(...params as never[]) as T[]) : (rowsWritten = Number((st.run(...params as never[]) as { changes: number | bigint }).changes), [] as T[]);
      return { toArray: () => rows, rowsRead: rows.length, rowsWritten };
    },
  };
}
